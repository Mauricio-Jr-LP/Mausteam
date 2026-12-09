import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  GameEntry,
  HedgeModEnvironmentStatus,
  InstallProgressEvent,
  ModConfigEnumOption,
  ModConfigLoaded,
  ModConfigSchemaGroup,
  ModUpdateCheckResult,
} from '../../shared/types';
import { extractLocalGameArchive } from './bundles';
import { fetchLatestGitHubRelease, pickRecommendedWindowsAsset } from './github';
import {
  ensureModsDir,
  getPrimaryModsDir,
  installModFromSource,
  listMods,
  parseModIni,
  syncHedgeModFiles,
  updateModMetadata,
} from './mods';
import { downloadFileStreaming } from './online';
import type { PathEnv } from './paths';

// ============================================================
// 1. ConfigSchema.json Reader & INI Writer (HedgeModManager spec)
// ============================================================

/**
 * Parses lenient JSON / JSONC used by HedgeModManager (Newtonsoft.Json):
 * strips UTF-8 BOM, // and /* comments outside strings, raw control chars inside strings,
 * and trailing commas before ] or }.
 */
export function parseLenientJson<T = unknown>(rawText: string): T {
  const input = rawText.replace(/^\uFEFF/, '');
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === '\r') {
        // skip raw CR inside string
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\t') {
        out += '\\t';
      } else {
        out += ch;
      }
      i += 1;
      continue;
    }

    // Outside string: handle comments
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < input.length && input[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  // Strip trailing commas outside strings (safe pass respecting strings)
  let cleaned = '';
  inString = false;
  escaped = false;
  for (let j = 0; j < out.length; j += 1) {
    const ch = out[j];
    if (inString) {
      cleaned += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k += 1;
      if (out[k] === ']' || out[k] === '}') {
        continue; // skip trailing comma
      }
    }
    cleaned += ch;
  }

  return JSON.parse(cleaned) as T;
}

function parseIniSections(
  filePath: string,
  preserveRawValues = false
): Record<string, Record<string, string>> {
  const result: Record<string, Record<string, string>> = {};
  if (!fs.existsSync(filePath)) return result;

  const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/);
  let currentSection = 'Main';
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      currentSection = trimmed.slice(1, -1).trim();
      if (!result[currentSection]) result[currentSection] = {};
      continue;
    }
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (!preserveRawValues && val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      val = val.slice(1, -1);
    }
    if (!result[currentSection]) result[currentSection] = {};
    result[currentSection][key] = val;
  }
  return result;
}

function coerceValue(raw: string | undefined, type: string, fallback: string | number | boolean | undefined): string | number | boolean {
  if (raw === undefined) {
    if (fallback !== undefined) return fallback;
    if (type === 'bool') return false;
    if (type === 'int' || type === 'float') return 0;
    return '';
  }
  const t = type.toLowerCase();
  if (t === 'bool') {
    return raw.toLowerCase() === 'true' || raw === '1';
  }
  if (t === 'int') {
    const n = Number.parseInt(raw, 10);
    return Number.isNaN(n) ? Number(fallback || 0) : n;
  }
  if (t === 'float' || t === 'double') {
    const n = Number.parseFloat(raw);
    return Number.isNaN(n) ? Number(fallback || 0) : n;
  }
  return raw;
}

export function loadModConfigSchema(
  game: GameEntry,
  modFileName: string,
  customEnv?: Partial<PathEnv>
): ModConfigLoaded {
  const modsDir = getPrimaryModsDir(game, customEnv);
  if (!modsDir) throw new Error('Pasta de mods não configurada.');

  const modDir = path.join(modsDir, modFileName);
  const modIniPath = path.join(modDir, 'mod.ini');
  const modIni = parseModIni(modIniPath);

  if (!modIni.configSchemaFile) {
    throw new Error('Este mod não possui ConfigSchemaFile definido no mod.ini.');
  }

  const schemaPath = path.join(modDir, modIni.configSchemaFile);
  if (!fs.existsSync(schemaPath)) {
    throw new Error(`Arquivo de schema não encontrado: ${modIni.configSchemaFile}`);
  }

  const rawSchema = parseLenientJson<{
    IniFile?: string;
    Groups?: ModConfigSchemaGroup[];
    Enums?: Record<string, ModConfigEnumOption[]>;
  }>(fs.readFileSync(schemaPath, 'utf-8'));

  const iniFile = rawSchema.IniFile || 'config.ini';
  const iniPath = path.join(modDir, iniFile);
  const existingIni = parseIniSections(iniPath);

  const groups: ModConfigSchemaGroup[] = (rawSchema.Groups || []).map((g) => ({
    Name: g.Name,
    DisplayName: g.DisplayName || g.Name,
    Elements: (g.Elements || []).map((el) => ({
      ...el,
      Description: Array.isArray(el.Description)
        ? el.Description
        : el.Description
          ? [String(el.Description)]
          : [],
    })),
  }));

  const enums: Record<string, ModConfigEnumOption[]> = rawSchema.Enums || {};
  const values: Record<string, Record<string, string | number | boolean>> = {};

  for (const group of groups) {
    values[group.Name] = {};
    const sectionValues = existingIni[group.Name] || {};
    for (const el of group.Elements) {
      let resolvedVal = coerceValue(sectionValues[el.Name], el.Type, el.DefaultValue);
      const rootEnum = enums[el.Type];
      if (rootEnum && rootEnum.length > 0) {
        const match = rootEnum.find((o) => String(o.Value) === String(resolvedVal));
        if (!match) {
          resolvedVal = rootEnum[0].Value;
        }
      }
      values[group.Name][el.Name] = resolvedVal;
    }
  }

  return {
    modFileName,
    modName: modIni.title || modFileName,
    iniFile,
    groups,
    enums,
    values,
  };
}

export function saveModConfigValues(
  game: GameEntry,
  modFileName: string,
  values: Record<string, Record<string, string | number | boolean>>,
  customEnv?: Partial<PathEnv>
): { iniPath: string } {
  const loaded = loadModConfigSchema(game, modFileName, customEnv);
  const modsDir = getPrimaryModsDir(game, customEnv)!;
  const iniPath = path.join(modsDir, modFileName, loaded.iniFile);

  // Preserve any existing sections/keys and their original quoting (important when IniFile is mod.ini)
  const existing = parseIniSections(iniPath, true);
  for (const [section, keys] of Object.entries(values)) {
    if (!existing[section]) existing[section] = {};
    for (const [key, val] of Object.entries(keys)) {
      if (typeof val === 'boolean') {
        existing[section][key] = val ? 'True' : 'False';
      } else if (typeof val === 'number') {
        existing[section][key] = String(val);
      } else {
        existing[section][key] = `"${String(val)}"`;
      }
    }
  }

  const lines: string[] = [];
  for (const [section, keys] of Object.entries(existing)) {
    lines.push(`[${section}]`);
    for (const [k, v] of Object.entries(keys)) {
      lines.push(`${k}=${v}`);
    }
    lines.push('');
  }

  fs.writeFileSync(iniPath, lines.join('\r\n'), 'utf-8');
  return { iniPath };
}

// ============================================================
// 2. Install Mod Directly from URL (GameBanana / GitHub / Direct / hedgemm://)
// ============================================================

export function parseHedgeMmProtocolUrl(rawUri: string): {
  downloadUrl: string;
  itemType?: string;
  itemId?: string;
} | null {
  const cleaned = rawUri.trim();
  if (!/^hedgemm:\/\//i.test(cleaned)) return null;
  const body = cleaned.replace(/^hedgemm:\/\//i, '');
  const parts = body.split(',');
  const downloadUrl = decodeURIComponent(parts[0] || '').trim();
  if (!/^https?:\/\//i.test(downloadUrl)) return null;
  return {
    downloadUrl,
    itemType: parts[1]?.trim(),
    itemId: parts[2]?.trim(),
  };
}

export async function installModFromUrl(
  game: GameEntry,
  rawUrl: string,
  onProgress?: (event: InstallProgressEvent) => void,
  customEnv?: Partial<PathEnv>
): Promise<{ installedName: string; mods: ReturnType<typeof listMods>['mods']; mode: ReturnType<typeof listMods>['mode'] }> {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error('Informe uma URL de mod (GameBanana, GitHub ou link direto).');

  let downloadUrl = trimmed;
  let fileName = '';
  let canonicalSourceUrl = trimmed;

  // Handle hedgemm:// protocol URI
  const hmmProto = parseHedgeMmProtocolUrl(trimmed);
  if (hmmProto) {
    downloadUrl = hmmProto.downloadUrl;
    canonicalSourceUrl =
      hmmProto.itemId && hmmProto.itemType?.toLowerCase() === 'mod'
        ? `https://gamebanana.com/mods/${hmmProto.itemId}`
        : hmmProto.downloadUrl;
  } else {
    // Handle GameBanana mod page URL: https://gamebanana.com/mods/<ID>
    const gbMatch = trimmed.match(/gamebanana\.com\/mods\/(\d+)/i);
    if (gbMatch?.[1]) {
      const modId = gbMatch[1];
      const res = await fetch(`https://gamebanana.com/apiv11/Mod/${modId}/ProfilePage`, {
        headers: { 'User-Agent': 'MauSteam-Hub' },
      });
      if (!res.ok) {
        throw new Error(`Erro na API do GameBanana (${res.status}) para o mod #${modId}.`);
      }
      const data = (await res.json()) as {
        _sName?: string;
        _aFiles?: Array<{ _sFile: string; _sDownloadUrl: string }>;
      };
      const file = data._aFiles?.[0];
      if (!file?._sDownloadUrl) {
        throw new Error(`Nenhum arquivo disponível para download no GameBanana (#${modId}).`);
      }
      downloadUrl = file._sDownloadUrl;
      fileName = file._sFile || `gamebanana-${modId}.zip`;
    } else {
      // Handle GitHub repo URL
      const ghMatch = trimmed.match(/^https?:\/\/github\.com\/([^/]+\/[^/]+?)(?:\/releases.*|\/)?$/i);
      if (ghMatch?.[1] && !trimmed.includes('/releases/download/')) {
        const rel = await fetchLatestGitHubRelease(ghMatch[1]);
        const asset = pickRecommendedWindowsAsset(rel.assets);
        if (!asset) throw new Error(`Nenhum arquivo compatível na release de ${ghMatch[1]}.`);
        downloadUrl = asset.downloadUrl;
        fileName = asset.name;
      }
    }
  }

  if (!fileName) {
    try {
      const u = new URL(downloadUrl);
      fileName = decodeURIComponent(path.basename(u.pathname)) || `mod-${Date.now()}.zip`;
    } catch {
      fileName = `mod-${Date.now()}.zip`;
    }
  }
  if (!/\.(zip|rar|7z|dll|lua|otr|o2r|pak)$/i.test(fileName)) {
    fileName += '.zip';
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mausteam-modurl-'));
  try {
    const tmpPath = path.join(tempDir, fileName);
    await downloadFileStreaming(downloadUrl, tmpPath, `Mod: ${fileName}`, onProgress);
    const res = await installModFromSource(game, tmpPath, customEnv);
    // Automatically persist sourceUrl in mods.lock.json!
    const updatedMods = updateModMetadata(
      game,
      res.installedName,
      { sourceUrl: canonicalSourceUrl },
      customEnv
    );
    return { installedName: res.installedName, mods: updatedMods, mode: res.mode };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

// ============================================================
// 3. Mod UpdateServer Checker & Updater (HMM mod_version.ini + mod_files.txt)
// ============================================================

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export async function checkModUpdates(
  game: GameEntry,
  customEnv?: Partial<PathEnv>
): Promise<ModUpdateCheckResult[]> {
  const { mods } = listMods(game, customEnv);
  const results: ModUpdateCheckResult[] = [];

  for (const mod of mods) {
    if (!mod.updateServer || !/^https?:\/\//i.test(mod.updateServer)) continue;
    const base = normalizeBaseUrl(mod.updateServer);
    try {
      const res = await fetch(`${base}/mod_version.ini`, {
        headers: { 'User-Agent': 'MauSteam-Hub' },
      });
      if (!res.ok) continue;
      const text = await res.text();
      let latestVersion = '';
      let changelog = '';
      for (const line of text.split(/\r?\n/)) {
        const t = line.trim();
        const eq = t.indexOf('=');
        if (eq < 0) continue;
        const k = t.slice(0, eq).trim().toLowerCase();
        const v = t.slice(eq + 1).trim().replace(/^"(.*)"$/, '$1');
        if (k === 'versionstring') latestVersion = v;
        if (k === 'markdown') changelog = v;
      }
      if (!latestVersion) continue;
      const currentVersion = mod.version || '0.0';
      results.push({
        fileName: mod.fileName,
        modName: mod.name,
        currentVersion,
        latestVersion,
        hasUpdate: latestVersion.trim() !== currentVersion.trim(),
        updateServer: base,
        changelog: changelog || undefined,
      });
    } catch {
      // ignore unreachable update servers
    }
  }

  return results;
}

export async function updateModFromUpdateServer(
  game: GameEntry,
  modFileName: string,
  onProgress?: (event: InstallProgressEvent) => void,
  customEnv?: Partial<PathEnv>
): Promise<{ updatedFiles: number; deletedFiles: number }> {
  const modsDir = getPrimaryModsDir(game, customEnv);
  if (!modsDir) throw new Error('Pasta de mods não configurada.');

  const modDir = path.join(modsDir, modFileName);
  const ini = parseModIni(path.join(modDir, 'mod.ini'));
  if (!ini.updateServer) {
    throw new Error('Este mod não possui UpdateServer configurado no mod.ini.');
  }

  const base = normalizeBaseUrl(ini.updateServer);
  const res = await fetch(`${base}/mod_files.txt`, {
    headers: { 'User-Agent': 'MauSteam-Hub' },
  });
  if (!res.ok) {
    throw new Error(`Não foi possível obter mod_files.txt (${res.status}).`);
  }

  const lines = (await res.text())
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let updatedFiles = 0;
  let deletedFiles = 0;
  const taskId = `mod-upd-${Date.now()}`;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const spaceIdx = line.indexOf(' ');
    const action = spaceIdx > 0 ? line.slice(0, spaceIdx).toLowerCase() : 'add';
    const relPath = (spaceIdx > 0 ? line.slice(spaceIdx + 1) : line).replace(/^\/+/, '');
    if (!relPath || relPath.includes('..')) continue;

    const targetPath = path.join(modDir, relPath);
    if (action === 'delete' || action === 'remove') {
      if (fs.existsSync(targetPath)) {
        fs.rmSync(targetPath, { recursive: true, force: true });
        deletedFiles += 1;
      }
    } else {
      const pct = Math.round(((i + 1) / lines.length) * 100);
      onProgress?.({
        taskId,
        gameName: ini.title || modFileName,
        stage: 'downloading',
        percent: pct,
        message: `Atualizando ${relPath} (${i + 1}/${lines.length})...`,
      });
      const encodedRel = relPath.split('/').map(encodeURIComponent).join('/');
      const fileRes = await fetch(`${base}/${encodedRel}`, {
        headers: { 'User-Agent': 'MauSteam-Hub' },
      });
      if (!fileRes.ok) continue;
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, Buffer.from(await fileRes.arrayBuffer()));
      updatedFiles += 1;
    }
  }

  onProgress?.({
    taskId,
    gameName: ini.title || modFileName,
    stage: 'done',
    percent: 100,
    message: `Mod atualizado (${updatedFiles} arquivo(s) baixado(s))!`,
  });

  return { updatedFiles, deletedFiles };
}

// ============================================================
// 4. Save Redirection, HE2ModLoader (d3d11.dll) & HedgeModManager Integration
// ============================================================

export function getSaveRedirectionState(game: GameEntry): boolean {
  if (!game.installDir) return false;
  const cpkPath = path.join(game.installDir, 'cpkredir.ini');
  if (!fs.existsSync(cpkPath)) return false;
  const sections = parseIniSections(cpkPath);
  const val = sections.CPKREDIR?.EnableSaveFileRedirection || '';
  return val === '1' || val.toLowerCase() === 'true';
}

export function setSaveRedirectionState(game: GameEntry, enabled: boolean): boolean {
  if (!game.installDir || !fs.existsSync(game.installDir)) {
    throw new Error('Configure a pasta de instalação do jogo para alterar o Save Redirection.');
  }
  const modsDir = ensureModsDir(game);
  const current = listMods(game);
  syncHedgeModFiles(game, modsDir, current.mods);

  const cpkPath = path.join(game.installDir, 'cpkredir.ini');
  const sections = parseIniSections(cpkPath);
  if (!sections.CPKREDIR) sections.CPKREDIR = {};
  sections.CPKREDIR.EnableSaveFileRedirection = enabled ? '1' : '0';

  const lines = ['[CPKREDIR]'];
  for (const [k, v] of Object.entries(sections.CPKREDIR)) {
    lines.push(`${k}=${v}`);
  }
  lines.push('');
  fs.writeFileSync(cpkPath, lines.join('\r\n'), 'utf-8');
  return enabled;
}

export function detectLoaderType(game: GameEntry): 'embedded' | 'he2-d3d11' | 'none' {
  const exe = (game.executable || '').toLowerCase();
  const proc = (game.processName || '').toLowerCase();
  const id = (game.id || '').toLowerCase();

  if (exe.includes('unleashedrecomp') || id.includes('unleashed')) {
    return 'embedded';
  }
  if (
    exe.includes('sonicfrontiers') ||
    proc.includes('sonicfrontiers') ||
    id.includes('frontiers') ||
    id.includes('forces') ||
    id.includes('shadow-generations')
  ) {
    return 'he2-d3d11';
  }
  return 'none';
}

export async function installHe2ModLoader(
  game: GameEntry,
  onProgress?: (event: InstallProgressEvent) => void
): Promise<{ dllPath: string; version: string }> {
  if (!game.installDir || !fs.existsSync(game.installDir)) {
    throw new Error('Informe primeiro a pasta de instalação do jogo (ex.: pasta da Steam) em Editar.');
  }

  const release = await fetchLatestGitHubRelease('hedge-dev/HE2ModLoader');
  const asset =
    release.assets.find((a) => /d3d11\.dll$/i.test(a.name)) ||
    pickRecommendedWindowsAsset(release.assets);

  if (!asset) {
    throw new Error('Nenhum arquivo HE2ModLoader encontrado na release do GitHub.');
  }

  const destDll = path.join(game.installDir, 'd3d11.dll');

  if (/\.dll$/i.test(asset.name)) {
    await downloadFileStreaming(asset.downloadUrl, destDll, 'HE2ModLoader (d3d11.dll)', onProgress);
  } else {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mausteam-he2-'));
    try {
      const zipPath = path.join(tempDir, asset.name);
      await downloadFileStreaming(asset.downloadUrl, zipPath, 'HE2ModLoader', onProgress);
      const extracted = path.join(tempDir, 'out');
      await extractLocalGameArchive(zipPath, extracted, 'HE2ModLoader');
      // Find d3d11.dll or HE2ModLoader.dll inside extracted archive
      const findDll = (dir: string): string | null => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            const nested = findDll(full);
            if (nested) return nested;
          } else if (/^(d3d11|HE2ModLoader)\.dll$/i.test(entry.name)) {
            return full;
          }
        }
        return null;
      };
      const found = findDll(extracted);
      if (!found) throw new Error('d3d11.dll / HE2ModLoader.dll não encontrado dentro do pacote.');
      fs.copyFileSync(found, destDll);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  // Also ensure ModsDB.ini + cpkredir.ini exist
  const modsDir = ensureModsDir(game);
  const current = listMods(game);
  syncHedgeModFiles(game, modsDir, current.mods);

  return { dllPath: destDll, version: release.tagName };
}

export function removeHe2ModLoader(game: GameEntry): void {
  if (!game.installDir) return;
  const destDll = path.join(game.installDir, 'd3d11.dll');
  if (fs.existsSync(destDll)) {
    fs.unlinkSync(destDll);
  }
}

export function findHedgeModManagerExe(localDataDir: string, customPath?: string): string | null {
  const candidates = [
    customPath,
    path.join(localDataDir, 'tools', 'HedgeModManager', 'HedgeModManager.exe'),
    path.join(os.homedir(), 'Documents', 'HedgeModManager', 'HedgeModManager.exe'),
    'C:\\HedgeModManager\\HedgeModManager.exe',
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export async function downloadHedgeModManager(
  localDataDir: string,
  onProgress?: (event: InstallProgressEvent) => void
): Promise<{ exePath: string; version: string }> {
  const release = await fetchLatestGitHubRelease('thesupersonic16/HedgeModManager');
  const asset =
    release.assets.find((a) => /HedgeModManager\.exe$/i.test(a.name)) ||
    pickRecommendedWindowsAsset(release.assets);

  if (!asset) {
    throw new Error('Executável do HedgeModManager não encontrado na última release.');
  }

  const toolDir = path.join(localDataDir, 'tools', 'HedgeModManager');
  fs.mkdirSync(toolDir, { recursive: true });
  const exePath = path.join(toolDir, 'HedgeModManager.exe');

  if (/\.exe$/i.test(asset.name)) {
    await downloadFileStreaming(asset.downloadUrl, exePath, 'HedgeModManager', onProgress);
  } else {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mausteam-hmm-'));
    try {
      const zipPath = path.join(tempDir, asset.name);
      await downloadFileStreaming(asset.downloadUrl, zipPath, 'HedgeModManager', onProgress);
      await extractLocalGameArchive(zipPath, toolDir, 'HedgeModManager');
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  if (!fs.existsSync(exePath)) {
    throw new Error('HedgeModManager.exe não encontrado após extração.');
  }

  return { exePath, version: release.tagName };
}

export function launchHedgeModManager(exePath: string): void {
  if (!fs.existsSync(exePath)) {
    throw new Error(`HedgeModManager.exe não encontrado em: ${exePath}`);
  }
  const child = spawn(exePath, [], {
    cwd: path.dirname(exePath),
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
}

export function getHedgeModEnvironmentStatus(
  game: GameEntry,
  localDataDir: string,
  protocolRegistered: boolean,
  customHmmPath?: string
): HedgeModEnvironmentStatus {
  const modsInfo = listMods(game);
  const loaderType = detectLoaderType(game);
  const loaderInstalled =
    loaderType === 'embedded'
      ? true
      : loaderType === 'he2-d3d11' && Boolean(game.installDir)
        ? fs.existsSync(path.join(game.installDir, 'd3d11.dll'))
        : false;

  return {
    mode: modsInfo.mode,
    saveRedirectionEnabled: getSaveRedirectionState(game),
    loaderType,
    loaderInstalled,
    hmmExecutablePath: findHedgeModManagerExe(localDataDir, customHmmPath),
    protocolRegistered,
  };
}
