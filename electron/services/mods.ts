import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  GameEntry,
  InstallProgressEvent,
  ModEntry,
  ModManagerMode,
  ModPreset,
  ModsLockfile,
} from '../../shared/types';
import { extractLocalGameArchive } from './bundles';
import { fetchLatestGitHubRelease, pickRecommendedWindowsAsset } from './github';
import { downloadFileStreaming } from './online';
import { getDefaultPathEnv, measurePath, resolvePathTemplate, type PathEnv } from './paths';

const DISABLED_DIR_NAME = '_mausteam_disabled';
const LOCKFILE_NAME = 'mods.lock.json';
const PRESETS_FILE_NAME = 'mod-presets.json';
const MODS_DB_NAME = 'ModsDB.ini';
const CPKREDIR_NAME = 'cpkredir.ini';

interface StoredModMetadata {
  sourceUrl?: string;
  version?: string;
  notes?: string;
  order?: number;
}

interface ParsedModIni {
  title?: string;
  author?: string;
  version?: string;
  description?: string;
  configSchemaFile?: string;
  updateServer?: string;
}

function copyRecursive(src: string, dest: string): void {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const item of fs.readdirSync(src, { withFileTypes: true })) {
      copyRecursive(path.join(src, item.name), path.join(dest, item.name));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

export function getPrimaryModsDir(game: GameEntry, customEnv?: Partial<PathEnv>): string | null {
  const modMapping = game.paths.find((p) => p.kind === 'mod');
  if (!modMapping) return null;
  const env: PathEnv = { ...getDefaultPathEnv(game.installDir), ...customEnv };
  return resolvePathTemplate(modMapping.template, env);
}

function getLockfilePath(modsDir: string): string {
  return path.join(modsDir, LOCKFILE_NAME);
}

function getDisabledDirPath(modsDir: string): string {
  return path.join(modsDir, DISABLED_DIR_NAME);
}

function readExistingLockfile(modsDir: string): ModsLockfile | null {
  const lockPath = getLockfilePath(modsDir);
  if (!fs.existsSync(lockPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(lockPath, 'utf-8')) as ModsLockfile;
  } catch {
    return null;
  }
}

function unquoteIni(val: string): string {
  const trimmed = val.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseModIni(modIniPath: string): ParsedModIni {
  if (!fs.existsSync(modIniPath)) return {};
  try {
    const raw = fs.readFileSync(modIniPath, 'utf-8');
    const lines = raw.split(/\r?\n/);
    const result: ParsedModIni = {};
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#') || trimmed.startsWith('[')) {
        continue;
      }
      const eq = trimmed.indexOf('=');
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim().toLowerCase();
      const value = unquoteIni(trimmed.slice(eq + 1));
      if (key === 'title' && !result.title) result.title = value;
      else if (key === 'author' && !result.author) result.author = value;
      else if (key === 'version' && !result.version) result.version = value;
      else if (key === 'description' && !result.description) result.description = value.replace(/\\n/g, ' ');
      else if (key === 'configschemafile' && !result.configSchemaFile) result.configSchemaFile = value;
      else if (key === 'updateserver' && !result.updateServer) result.updateServer = value;
    }
    return result;
  } catch {
    return {};
  }
}

function detectModManagerMode(game: GameEntry, modsDir: string): ModManagerMode {
  const exeLower = (game.executable || '').toLowerCase();
  const idLower = (game.id || '').toLowerCase();
  if (
    exeLower.includes('unleashedrecomp') ||
    exeLower.includes('sonicfrontiers') ||
    idLower.includes('unleashed') ||
    idLower.includes('frontiers') ||
    fs.existsSync(path.join(modsDir, MODS_DB_NAME)) ||
    (game.installDir && fs.existsSync(path.join(game.installDir, CPKREDIR_NAME)))
  ) {
    return 'hedgemod';
  }

  if (fs.existsSync(modsDir)) {
    try {
      const entries = fs.readdirSync(modsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory() && fs.existsSync(path.join(modsDir, entry.name, 'mod.ini'))) {
          return 'hedgemod';
        }
      }
    } catch {
      // ignore
    }
  }

  return 'standard';
}

interface ParsedModsDb {
  activeFolders: string[]; // ordered folder names (lowercased for lookup)
  idByFolderLower: Map<string, string>;
}

function parseModsDb(modsDir: string): ParsedModsDb {
  const dbPath = path.join(modsDir, MODS_DB_NAME);
  const idByFolderLower = new Map<string, string>();
  const activeFolders: string[] = [];

  if (!fs.existsSync(dbPath)) {
    return { activeFolders, idByFolderLower };
  }

  try {
    const raw = fs.readFileSync(dbPath, 'utf-8');
    const lines = raw.split(/\r?\n/);
    let section = '';
    const activeIds: Array<{ idx: number; id: string }> = [];
    const folderById = new Map<string, string>();

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(';')) continue;
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        section = trimmed.slice(1, -1).trim().toLowerCase();
        continue;
      }
      const eq = trimmed.indexOf('=');
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = unquoteIni(trimmed.slice(eq + 1));

      if (section === 'main') {
        const match = /^ActiveMod(\d+)$/i.exec(key);
        if (match) {
          activeIds.push({ idx: Number(match[1]), id: val });
        }
      } else if (section === 'mods') {
        // val is like "...\mods\FolderName\mod.ini" or "FolderName\mod.ini"
        const normalized = val.replace(/\\/g, '/');
        const parts = normalized.split('/').filter(Boolean);
        const modIniIdx = parts.findIndex((p) => p.toLowerCase() === 'mod.ini');
        const folderName = modIniIdx > 0 ? parts[modIniIdx - 1] : parts[parts.length - 1];
        if (folderName) {
          folderById.set(key, folderName);
          idByFolderLower.set(folderName.toLowerCase(), key);
        }
      }
    }

    activeIds.sort((a, b) => a.idx - b.idx);
    for (const item of activeIds) {
      const folder = folderById.get(item.id);
      if (folder) activeFolders.push(folder.toLowerCase());
    }
  } catch {
    // ignore malformed ModsDB.ini
  }

  return { activeFolders, idByFolderLower };
}

function stableModKey(folderName: string, existingMap: Map<string, string>): string {
  const prev = existingMap.get(folderName.toLowerCase());
  if (prev) return prev;
  const hash = crypto.createHash('md5').update(folderName.toLowerCase()).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}

/**
 * Generates HedgeModManager-compatible ModsDB.ini inside modsDir AND ensures cpkredir.ini
 * exists in game.installDir pointing to ModsDB.ini so UnleashedRecomp loads mods automatically.
 */
export function syncHedgeModFiles(
  game: GameEntry,
  modsDir: string,
  mods: ModEntry[]
): { modsDbPath: string; cpkRedirPath: string } {
  fs.mkdirSync(modsDir, { recursive: true });
  const existingDb = parseModsDb(modsDir);

  const orderedHedgeMods = [...mods]
    .filter((m) => m.isDirectory && m.hasModIni)
    .sort((a, b) => a.order - b.order);

  const modLines: string[] = [];
  const activeKeys: string[] = [];

  for (const mod of orderedHedgeMods) {
    const modKey = stableModKey(mod.fileName, existingDb.idByFolderLower);
    const modIniAbs = path.join(modsDir, mod.fileName, 'mod.ini');
    modLines.push(`${modKey}="${modIniAbs}"`);
    if (mod.enabled) {
      activeKeys.push(modKey);
    }
  }

  const mainLines = [
    '[Main]',
    'ManifestVersion=1.1',
    'ReverseLoadOrder=0',
    `ActiveModCount=${activeKeys.length}`,
    'FavoriteModCount=0',
    ...activeKeys.map((key, idx) => `ActiveMod${idx}="${key}"`),
    '',
    '[Mods]',
    ...modLines,
    '',
  ];

  const modsDbPath = path.join(modsDir, MODS_DB_NAME);
  fs.writeFileSync(modsDbPath, mainLines.join('\r\n'), 'utf-8');

  // Ensure cpkredir.ini sits beside the game executable (e.g. UnleashedRecomp.exe)
  const cpkRedirPath = path.join(game.installDir, CPKREDIR_NAME);
  const relModsDb = path.relative(game.installDir, modsDbPath);
  const modsDbIniValue =
    !relModsDb.startsWith('..') && !path.isAbsolute(relModsDb) ? relModsDb : modsDbPath;

  const existingEntries = new Map<string, string>();
  if (fs.existsSync(cpkRedirPath)) {
    try {
      const raw = fs.readFileSync(cpkRedirPath, 'utf-8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('[')) continue;
        const eq = trimmed.indexOf('=');
        if (eq > 0) {
          existingEntries.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
        }
      }
    } catch {
      // ignore
    }
  }

  existingEntries.set('Enabled', activeKeys.length > 0 ? '1' : existingEntries.get('Enabled') || '1');
  if (!existingEntries.has('EnableSaveFileRedirection')) {
    existingEntries.set('EnableSaveFileRedirection', '0');
  }
  if (!existingEntries.has('SaveFileFallback')) {
    existingEntries.set('SaveFileFallback', '');
  }
  existingEntries.set('ModsDbIni', modsDbIniValue);

  const cpkLines = ['[CPKREDIR]'];
  for (const [k, v] of existingEntries.entries()) {
    cpkLines.push(`${k}=${v}`);
  }
  cpkLines.push('');

  if (fs.existsSync(game.installDir)) {
    fs.writeFileSync(cpkRedirPath, cpkLines.join('\r\n'), 'utf-8');
  }

  return { modsDbPath, cpkRedirPath };
}

export function listMods(game: GameEntry, customEnv?: Partial<PathEnv>): {
  modsDir: string | null;
  exists: boolean;
  mode: ModManagerMode;
  mods: ModEntry[];
} {
  const modsDir = getPrimaryModsDir(game, customEnv);
  if (!modsDir) {
    return { modsDir: null, exists: false, mode: 'standard', mods: [] };
  }

  const mode = detectModManagerMode(game, modsDir);
  if (!fs.existsSync(modsDir)) {
    return { modsDir, exists: false, mode, mods: [] };
  }

  const existingLock = readExistingLockfile(modsDir);
  const metaByFile = new Map<string, StoredModMetadata>();
  if (existingLock) {
    for (const item of existingLock.mods) {
      metaByFile.set(item.fileName, {
        sourceUrl: item.sourceUrl,
        version: item.version,
        notes: item.notes,
        order: item.order,
      });
    }
  }

  const parsedDb = mode === 'hedgemod' ? parseModsDb(modsDir) : null;
  const hasExistingDbFile = mode === 'hedgemod' && fs.existsSync(path.join(modsDir, MODS_DB_NAME));

  const mods: ModEntry[] = [];
  const ignoredNames = new Set([
    DISABLED_DIR_NAME,
    LOCKFILE_NAME,
    PRESETS_FILE_NAME,
    MODS_DB_NAME,
    'ModsDB.ini.bak',
    'desktop.ini',
    'Thumbs.db',
    '.DS_Store',
  ]);

  const scanDir = (dir: string, isFromActiveFolder: boolean) => {
    if (!fs.existsSync(dir)) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (ignoredNames.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      const stats = measurePath(fullPath);
      const meta = metaByFile.get(entry.name);

      const modIniPath = entry.isDirectory() ? path.join(fullPath, 'mod.ini') : '';
      const hasModIni = Boolean(modIniPath && fs.existsSync(modIniPath));
      const iniData = hasModIni ? parseModIni(modIniPath) : {};

      let enabled = isFromActiveFolder;
      let order = meta?.order ?? 9999;

      if (mode === 'hedgemod' && hasModIni && isFromActiveFolder && hasExistingDbFile && parsedDb) {
        const dbIdx = parsedDb.activeFolders.indexOf(entry.name.toLowerCase());
        enabled = dbIdx >= 0;
        if (dbIdx >= 0) {
          order = dbIdx;
        }
      }

      mods.push({
        id: `${enabled ? 'on' : 'off'}:${entry.name}`,
        name: iniData.title || entry.name.replace(/\.(zip|7z|rar|pak|otr|o2r|dll|lua)$/i, ''),
        fileName: entry.name,
        isDirectory: entry.isDirectory(),
        enabled,
        sizeBytes: stats.totalBytes,
        author: iniData.author,
        description: iniData.description,
        hasModIni,
        configSchemaFile:
          iniData.configSchemaFile &&
          fs.existsSync(path.join(fullPath, iniData.configSchemaFile))
            ? iniData.configSchemaFile
            : undefined,
        updateServer: iniData.updateServer,
        sourceUrl: meta?.sourceUrl,
        version: meta?.version || iniData.version,
        notes: meta?.notes,
        order,
      });
    }
  };

  scanDir(modsDir, true);
  scanDir(getDisabledDirPath(modsDir), false);

  mods.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.name.localeCompare(b.name);
  });

  mods.forEach((m, index) => {
    m.order = index;
  });

  return { modsDir, exists: true, mode, mods };
}

export function writeModsLockfile(
  game: GameEntry,
  mods: ModEntry[],
  customEnv?: Partial<PathEnv>
): ModsLockfile | null {
  const modsDir = getPrimaryModsDir(game, customEnv);
  if (!modsDir) return null;

  fs.mkdirSync(modsDir, { recursive: true });
  const lockfile: ModsLockfile = {
    schemaVersion: 1,
    gameId: game.id,
    gameName: game.name,
    updatedAt: new Date().toISOString(),
    mods: mods.map((m, idx) => ({
      id: m.fileName,
      name: m.name,
      fileName: m.fileName,
      enabled: m.enabled,
      order: idx,
      sourceUrl: m.sourceUrl,
      version: m.version,
      notes: m.notes,
    })),
  };

  fs.writeFileSync(getLockfilePath(modsDir), JSON.stringify(lockfile, null, 2), 'utf-8');
  return lockfile;
}

export function toggleMod(
  game: GameEntry,
  fileName: string,
  enable: boolean,
  customEnv?: Partial<PathEnv>
): ModEntry[] {
  const current = listMods(game, customEnv);
  const modsDir = current.modsDir;
  if (!modsDir) {
    throw new Error('Este jogo não possui pasta de mods configurada.');
  }

  const targetMod = current.mods.find((m) => m.fileName === fileName);

  if (current.mode === 'hedgemod' && targetMod?.hasModIni) {
    // HedgeMod mode: keep folder in modsDir and update ModsDB.ini + cpkredir.ini
    const disabledPath = path.join(getDisabledDirPath(modsDir), fileName);
    const activePath = path.join(modsDir, fileName);
    if (fs.existsSync(disabledPath) && !fs.existsSync(activePath)) {
      fs.renameSync(disabledPath, activePath);
    }

    const updatedMods = current.mods.map((m) =>
      m.fileName === fileName ? { ...m, enabled: enable, id: `${enable ? 'on' : 'off'}:${m.fileName}` } : m
    );
    syncHedgeModFiles(game, modsDir, updatedMods);
    writeModsLockfile(game, updatedMods, customEnv);
    return updatedMods;
  }

  // Standard mode: move between modsDir and _mausteam_disabled
  const disabledDir = getDisabledDirPath(modsDir);
  const activePath = path.join(modsDir, fileName);
  const disabledPath = path.join(disabledDir, fileName);

  if (enable) {
    if (fs.existsSync(disabledPath)) {
      if (fs.existsSync(activePath)) {
        throw new Error(`Já existe um mod ativo com o nome "${fileName}".`);
      }
      fs.renameSync(disabledPath, activePath);
    }
  } else {
    if (fs.existsSync(activePath)) {
      fs.mkdirSync(disabledDir, { recursive: true });
      if (fs.existsSync(disabledPath)) {
        throw new Error(`Já existe um mod desativado com o nome "${fileName}".`);
      }
      fs.renameSync(activePath, disabledPath);
    }
  }

  const updated = listMods(game, customEnv);
  writeModsLockfile(game, updated.mods, customEnv);
  return updated.mods;
}

export function reorderMod(
  game: GameEntry,
  fileName: string,
  direction: 'up' | 'down',
  customEnv?: Partial<PathEnv>
): ModEntry[] {
  const current = listMods(game, customEnv);
  if (!current.modsDir) {
    throw new Error('Este jogo não possui pasta de mods configurada.');
  }

  const list = [...current.mods];
  const idx = list.findIndex((m) => m.fileName === fileName);
  if (idx < 0) return list;

  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= list.length) return list;

  const tmp = list[idx];
  list[idx] = list[swapIdx];
  list[swapIdx] = tmp;

  const reindexed = list.map((m, i) => ({ ...m, order: i }));
  if (current.mode === 'hedgemod') {
    syncHedgeModFiles(game, current.modsDir, reindexed);
  }
  writeModsLockfile(game, reindexed, customEnv);
  return reindexed;
}

export function deleteMod(
  game: GameEntry,
  fileName: string,
  customEnv?: Partial<PathEnv>
): ModEntry[] {
  const current = listMods(game, customEnv);
  const modsDir = current.modsDir;
  if (!modsDir) {
    throw new Error('Este jogo não possui pasta de mods configurada.');
  }

  const activePath = path.join(modsDir, fileName);
  const disabledPath = path.join(getDisabledDirPath(modsDir), fileName);

  if (fs.existsSync(activePath)) {
    fs.rmSync(activePath, { recursive: true, force: true });
  }
  if (fs.existsSync(disabledPath)) {
    fs.rmSync(disabledPath, { recursive: true, force: true });
  }

  const updated = listMods(game, customEnv);
  if (updated.mode === 'hedgemod') {
    syncHedgeModFiles(game, modsDir, updated.mods);
  }
  writeModsLockfile(game, updated.mods, customEnv);
  return updated.mods;
}

export async function installModFromSource(
  game: GameEntry,
  sourcePath: string,
  customEnv?: Partial<PathEnv>
): Promise<{ installedName: string; mods: ModEntry[]; mode: ModManagerMode }> {
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Arquivo ou pasta não encontrado: ${sourcePath}`);
  }

  const modsDir = ensureModsDir(game, customEnv);
  const stat = fs.statSync(sourcePath);
  let installedName = path.basename(sourcePath);

  const ext = path.extname(sourcePath).toLowerCase();
  const archiveExts = new Set(['.zip', '.rar', '.7z']);

  if (stat.isDirectory()) {
    const dest = path.join(modsDir, installedName);
    if (fs.existsSync(dest)) {
      fs.rmSync(dest, { recursive: true, force: true });
    }
    copyRecursive(sourcePath, dest);
  } else if (archiveExts.has(ext)) {
    const baseName = path.basename(sourcePath, ext).replace(/[<>:"/\\|?*]/g, '').trim() || `mod-${Date.now()}`;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mausteam-mod-'));
    try {
      const extractedDir = path.join(tempDir, 'content');
      await extractLocalGameArchive(sourcePath, extractedDir, baseName);

      // Check what's inside extractedDir
      const entries = fs
        .readdirSync(extractedDir, { withFileTypes: true })
        .filter((e) => e.name !== '__MACOSX');

      const hasModIniAtRoot = entries.some((e) => e.isFile() && e.name.toLowerCase() === 'mod.ini');
      const isSingleFileMod =
        entries.length === 1 &&
        entries[0].isFile() &&
        /\.(dll|lua|otr|o2r|pak)$/i.test(entries[0].name);

      if (isSingleFileMod) {
        installedName = entries[0].name;
        fs.copyFileSync(path.join(extractedDir, installedName), path.join(modsDir, installedName));
      } else if (hasModIniAtRoot || entries.length > 1) {
        installedName = baseName;
        const dest = path.join(modsDir, installedName);
        if (fs.existsSync(dest)) {
          fs.rmSync(dest, { recursive: true, force: true });
        }
        copyRecursive(extractedDir, dest);
      } else if (entries.length === 1 && entries[0].isDirectory()) {
        installedName = entries[0].name;
        const dest = path.join(modsDir, installedName);
        if (fs.existsSync(dest)) {
          fs.rmSync(dest, { recursive: true, force: true });
        }
        copyRecursive(path.join(extractedDir, installedName), dest);
      }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  } else {
    // Direct file mod (.dll, .otr, .o2r, .lua, .pak, etc.)
    const dest = path.join(modsDir, installedName);
    fs.copyFileSync(sourcePath, dest);
  }

  // Re-scan, enable the newly installed mod, and sync ModsDB.ini + cpkredir.ini if HedgeMod mode!
  const refreshed = listMods(game, customEnv);
  const updatedMods = refreshed.mods.map((m) =>
    m.fileName.toLowerCase() === installedName.toLowerCase()
      ? { ...m, enabled: true, id: `on:${m.fileName}` }
      : m
  );

  if (refreshed.mode === 'hedgemod') {
    syncHedgeModFiles(game, modsDir, updatedMods);
  }
  writeModsLockfile(game, updatedMods, customEnv);

  const finalState = listMods(game, customEnv);
  return { installedName, mods: finalState.mods, mode: finalState.mode };
}

export function updateModMetadata(
  game: GameEntry,
  fileName: string,
  patch: { sourceUrl?: string; version?: string; notes?: string },
  customEnv?: Partial<PathEnv>
): ModEntry[] {
  const current = listMods(game, customEnv);
  const updatedMods = current.mods.map((m) =>
    m.fileName === fileName
      ? {
          ...m,
          sourceUrl: patch.sourceUrl?.trim() || undefined,
          version: patch.version?.trim() || undefined,
          notes: patch.notes?.trim() || undefined,
        }
      : m
  );
  writeModsLockfile(game, updatedMods, customEnv);
  return updatedMods;
}

export function ensureModsDir(game: GameEntry, customEnv?: Partial<PathEnv>): string {
  const modsDir = getPrimaryModsDir(game, customEnv);
  if (!modsDir) {
    throw new Error('Nenhuma pasta de mods configurada neste jogo.');
  }
  fs.mkdirSync(modsDir, { recursive: true });
  return modsDir;
}

// ============================================================
// Mod Presets (save & switch entire mod loadouts in 1 click)
// ============================================================

function getPresetsPaths(game: GameEntry, vaultDir?: string, customEnv?: Partial<PathEnv>): {
  localPath: string | null;
  vaultPath: string | null;
} {
  const modsDir = getPrimaryModsDir(game, customEnv);
  return {
    localPath: modsDir ? path.join(modsDir, PRESETS_FILE_NAME) : null,
    vaultPath: vaultDir ? path.join(vaultDir, 'games', game.id, PRESETS_FILE_NAME) : null,
  };
}

export function listModPresets(
  game: GameEntry,
  vaultDir?: string,
  customEnv?: Partial<PathEnv>
): ModPreset[] {
  const { localPath, vaultPath } = getPresetsPaths(game, vaultDir, customEnv);
  for (const p of [localPath, vaultPath]) {
    if (p && fs.existsSync(p)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf-8')) as ModPreset[];
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // ignore
      }
    }
  }
  return [];
}

function writePresetsFiles(
  game: GameEntry,
  presets: ModPreset[],
  vaultDir?: string,
  customEnv?: Partial<PathEnv>
): void {
  const { localPath, vaultPath } = getPresetsPaths(game, vaultDir, customEnv);
  const payload = JSON.stringify(presets, null, 2);
  if (localPath) {
    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    fs.writeFileSync(localPath, payload, 'utf-8');
  }
  if (vaultPath) {
    fs.mkdirSync(path.dirname(vaultPath), { recursive: true });
    fs.writeFileSync(vaultPath, payload, 'utf-8');
  }
}

export function saveModPreset(
  game: GameEntry,
  presetName: string,
  vaultDir?: string,
  customEnv?: Partial<PathEnv>
): ModPreset[] {
  const cleanName = presetName.trim();
  if (!cleanName) throw new Error('Informe um nome para o preset de mods.');

  const current = listMods(game, customEnv);
  const existing = listModPresets(game, vaultDir, customEnv);
  const id = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `preset-${Date.now()}`;

  const preset: ModPreset = {
    id,
    name: cleanName,
    createdAt: new Date().toISOString(),
    enabledFileNames: current.mods.filter((m) => m.enabled).map((m) => m.fileName),
    order: current.mods.map((m) => m.fileName),
  };

  const next = [...existing.filter((p) => p.id !== id), preset];
  writePresetsFiles(game, next, vaultDir, customEnv);
  return next;
}

export function deleteModPreset(
  game: GameEntry,
  presetId: string,
  vaultDir?: string,
  customEnv?: Partial<PathEnv>
): ModPreset[] {
  const existing = listModPresets(game, vaultDir, customEnv);
  const next = existing.filter((p) => p.id !== presetId);
  writePresetsFiles(game, next, vaultDir, customEnv);
  return next;
}

export function applyModPreset(
  game: GameEntry,
  presetId: string,
  vaultDir?: string,
  customEnv?: Partial<PathEnv>
): ModEntry[] {
  const presets = listModPresets(game, vaultDir, customEnv);
  const preset = presets.find((p) => p.id === presetId);
  if (!preset) {
    throw new Error('Preset de mods não encontrado.');
  }

  const current = listMods(game, customEnv);
  const modsDir = current.modsDir;
  if (!modsDir) {
    throw new Error('Pasta de mods não configurada.');
  }

  const enabledSet = new Set(preset.enabledFileNames.map((f) => f.toLowerCase()));
  const orderMap = new Map(preset.order.map((f, idx) => [f.toLowerCase(), idx]));

  // Toggle every mod according to preset
  for (const mod of current.mods) {
    const shouldEnable = enabledSet.has(mod.fileName.toLowerCase());
    if (mod.enabled !== shouldEnable) {
      toggleMod(game, mod.fileName, shouldEnable, customEnv);
    }
  }

  // Apply saved load order
  const refreshed = listMods(game, customEnv);
  const reordered = [...refreshed.mods]
    .sort((a, b) => {
      const ia = orderMap.get(a.fileName.toLowerCase()) ?? 9999;
      const ib = orderMap.get(b.fileName.toLowerCase()) ?? 9999;
      if (ia !== ib) return ia - ib;
      return a.name.localeCompare(b.name);
    })
    .map((m, i) => ({ ...m, order: i }));

  if (refreshed.mode === 'hedgemod') {
    syncHedgeModFiles(game, modsDir, reordered);
  }
  writeModsLockfile(game, reordered, customEnv);
  return reordered;
}

// ============================================================
// Auto-download missing mods from mods.lock.json (GameBanana / GitHub / Direct URL)
// ============================================================

async function resolveModDownloadUrl(sourceUrl: string): Promise<{ downloadUrl: string; fileName: string }> {
  const trimmed = sourceUrl.trim();

  // 1. GameBanana mod page URL: https://gamebanana.com/mods/<ID>
  const gbMatch = trimmed.match(/gamebanana\.com\/mods\/(\d+)/i);
  if (gbMatch?.[1]) {
    const modId = gbMatch[1];
    const res = await fetch(`https://gamebanana.com/apiv11/Mod/${modId}/ProfilePage`, {
      headers: { 'User-Agent': 'MauSteam-Hub' },
    });
    if (!res.ok) {
      throw new Error(`Erro na API do GameBanana (${res.status}) para mod #${modId}.`);
    }
    const data = (await res.json()) as {
      _aFiles?: Array<{ _sFile: string; _sDownloadUrl: string }>;
    };
    const file = data._aFiles?.[0];
    if (!file?._sDownloadUrl) {
      throw new Error(`Nenhum arquivo de download encontrado no GameBanana para mod #${modId}.`);
    }
    return { downloadUrl: file._sDownloadUrl, fileName: file._sFile || `gamebanana-${modId}.zip` };
  }

  // 2. GitHub repo URL: https://github.com/owner/repo
  const ghMatch = trimmed.match(/^https?:\/\/github\.com\/([^/]+\/[^/]+?)(?:\/releases.*|\/)?$/i);
  if (ghMatch?.[1] && !trimmed.includes('/releases/download/')) {
    const rel = await fetchLatestGitHubRelease(ghMatch[1]);
    const asset = pickRecommendedWindowsAsset(rel.assets);
    if (!asset) {
      throw new Error(`Nenhum arquivo compatível na release de ${ghMatch[1]}.`);
    }
    return { downloadUrl: asset.downloadUrl, fileName: asset.name };
  }

  // 3. Direct URL (.zip, .rar, .7z, .dll, etc.)
  const urlObj = new URL(trimmed);
  const rawName = decodeURIComponent(path.basename(urlObj.pathname)) || `mod-${Date.now()}.zip`;
  return { downloadUrl: trimmed, fileName: rawName };
}

export async function reinstallModsFromLockfile(
  game: GameEntry,
  vaultDir: string,
  onProgress?: (event: InstallProgressEvent) => void,
  customEnv?: Partial<PathEnv>
): Promise<{ installed: string[]; skipped: string[]; failed: Array<{ name: string; error: string }> }> {
  const modsDir = ensureModsDir(game, customEnv);
  const vaultLockPath = path.join(vaultDir, 'games', game.id, LOCKFILE_NAME);
  const localLockPath = getLockfilePath(modsDir);

  const lockPath = fs.existsSync(vaultLockPath)
    ? vaultLockPath
    : fs.existsSync(localLockPath)
      ? localLockPath
      : null;

  if (!lockPath) {
    throw new Error('Nenhum mods.lock.json encontrado no Cofre ou na pasta de mods deste jogo.');
  }

  const lockfile = JSON.parse(fs.readFileSync(lockPath, 'utf-8')) as ModsLockfile;
  const current = listMods(game, customEnv);
  const existingLower = new Set(current.mods.map((m) => m.fileName.toLowerCase()));

  const installed: string[] = [];
  const skipped: string[] = [];
  const failed: Array<{ name: string; error: string }> = [];

  for (const item of lockfile.mods) {
    if (existingLower.has(item.fileName.toLowerCase())) {
      skipped.push(item.name);
      continue;
    }
    if (!item.sourceUrl) {
      failed.push({ name: item.name, error: 'Sem URL de origem salva no lockfile' });
      continue;
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mausteam-moddl-'));
    try {
      const { downloadUrl, fileName } = await resolveModDownloadUrl(item.sourceUrl);
      const tmpFile = path.join(tempDir, fileName);
      await downloadFileStreaming(downloadUrl, tmpFile, `Mod: ${item.name}`, onProgress);
      await installModFromSource(game, tmpFile, customEnv);
      installed.push(item.name);
    } catch (err) {
      failed.push({ name: item.name, error: (err as Error).message });
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  return { installed, skipped, failed };
}
