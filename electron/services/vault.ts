import AdmZip from 'adm-zip';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AppSettings,
  GameBuildMeta,
  GameEntry,
  InstallProgressEvent,
  MaupackPreview,
  ModsLockfile,
  PathKind,
  PortableHubMetadata,
  SaveConflictInfo,
  SnapshotMeta,
  SnapshotReason,
  VaultGameSummary,
} from '../../shared/types';
import { listMods, writeModsLockfile } from './mods';
import {
  exportRegistryKey,
  getDefaultPathEnv,
  importRegistryFile,
  measurePath,
  resolvePathTemplate,
  type PathEnv,
} from './paths';

interface SnapshotManifestFile {
  meta: SnapshotMeta;
  entries: Array<{
    mappingId: string;
    label: string;
    kind: PathKind;
    template: string;
    isDirectory: boolean;
    relativeDataPath: string;
  }>;
}

interface MaupackManifest {
  schemaVersion: 1;
  createdAt: string;
  machineName: string;
  gameId: string;
  gameName: string;
  includesModsFiles: boolean;
  filesCount: number;
  modsCount: number;
  gameProfile: Partial<GameEntry>;
  entries: SnapshotManifestFile['entries'];
}

function sanitizeSnapshotId(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

function copyRecursive(src: string, dest: string): void {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    const items = fs.readdirSync(src, { withFileTypes: true });
    for (const item of items) {
      copyRecursive(path.join(src, item.name), path.join(dest, item.name));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

export function getGameVaultDir(vaultDir: string, gameId: string): string {
  return path.join(vaultDir, 'games', gameId);
}

export function getSnapshotsDir(vaultDir: string, gameId: string): string {
  return path.join(getGameVaultDir(vaultDir, gameId), 'snapshots');
}

export function getGameBuildDir(vaultDir: string, gameId: string): string {
  return path.join(getGameVaultDir(vaultDir, gameId), 'build');
}

export function getGameBuildMeta(vaultDir: string, gameId: string): GameBuildMeta | null {
  const buildDir = getGameBuildDir(vaultDir, gameId);
  const metaPath = path.join(buildDir, 'build-meta.json');
  if (!fs.existsSync(metaPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as GameBuildMeta;
    const archivePath = path.join(buildDir, parsed.archiveFileName);
    if (!fs.existsSync(archivePath)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function getTarCommand(): string {
  return process.platform === 'win32' ? 'tar.exe' : 'tar';
}

function moveFileCrossDevice(src: string, dest: string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
      fs.copyFileSync(src, dest);
      fs.unlinkSync(src);
    } else {
      throw err;
    }
  }
}

export async function archiveGameBuild(
  game: GameEntry,
  settings: AppSettings,
  onProgress?: (event: InstallProgressEvent) => void
): Promise<GameBuildMeta> {
  if (!fs.existsSync(game.installDir)) {
    throw new Error(`Pasta do jogo não encontrada: ${game.installDir}`);
  }

  const taskId = `archive-${game.id}-${Date.now()}`;
  const emit = (stage: InstallProgressEvent['stage'], percent: number, message: string) => {
    onProgress?.({ taskId, gameName: game.name, stage, percent, message });
  };

  emit('archiving', 5, 'Calculando tamanho dos arquivos do jogo...');
  const stats = measurePath(game.installDir);
  if (stats.filesCount === 0) {
    throw new Error('A pasta do jogo está vazia.');
  }

  writePortableGameProfile(settings.vaultDir, game);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mausteam-build-'));
  const archiveFileName = 'game-build.zip';
  const tempZipPath = path.join(tempDir, archiveFileName);
  const buildDir = getGameBuildDir(settings.vaultDir, game.id);
  const finalZipPath = path.join(buildDir, archiveFileName);

  try {
    emit(
      'archiving',
      12,
      `Compactando ${stats.filesCount} arquivo(s) (${(stats.totalBytes / 1024 / 1024).toFixed(0)} MB)...`
    );

    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        getTarCommand(),
        ['-a', '-cf', tempZipPath, '--exclude=*.log', '-C', game.installDir, '.'],
        { stdio: ['ignore', 'ignore', 'pipe'] }
      );

      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      const timer = setInterval(() => {
        try {
          if (fs.existsSync(tempZipPath)) {
            const cur = fs.statSync(tempZipPath).size;
            // Approximate progress assuming ~70% compression ratio
            const estimatedFinal = Math.max(1, stats.totalBytes * 0.72);
            const pct = Math.min(86, 12 + Math.round((cur / estimatedFinal) * 74));
            emit(
              'archiving',
              pct,
              `Compactando build do jogo (${(cur / 1024 / 1024).toFixed(1)} MB gerados)...`
            );
          }
        } catch {
          // ignore
        }
      }, 600);

      child.on('error', (err) => {
        clearInterval(timer);
        reject(new Error(`Falha ao executar compactador nativo (tar): ${err.message}`));
      });

      child.on('close', (code) => {
        clearInterval(timer);
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`Compactação falhou (código ${code}): ${stderr.trim() || 'erro desconhecido'}`));
        }
      });
    });

    emit('archiving', 92, 'Movendo arquivo compactado para o Cofre...');
    fs.mkdirSync(buildDir, { recursive: true });
    if (fs.existsSync(finalZipPath)) {
      fs.unlinkSync(finalZipPath);
    }
    moveFileCrossDevice(tempZipPath, finalZipPath);

    const archiveBytes = fs.statSync(finalZipPath).size;
    const meta: GameBuildMeta = {
      gameId: game.id,
      gameName: game.name,
      createdAt: new Date().toISOString(),
      machineName: os.hostname(),
      archiveFileName,
      archiveBytes,
      originalBytes: stats.totalBytes,
      filesCount: stats.filesCount,
      executable: game.executable,
    };

    fs.writeFileSync(path.join(buildDir, 'build-meta.json'), JSON.stringify(meta, null, 2), 'utf-8');
    emit(
      'done',
      100,
      `Build salva no Cofre (${(archiveBytes / 1024 / 1024).toFixed(1)} MB compactados)!`
    );
    return meta;
  } catch (err) {
    emit('error', 0, (err as Error).message);
    throw err;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export function deleteGameBuild(vaultDir: string, gameId: string): void {
  const buildDir = getGameBuildDir(vaultDir, gameId);
  if (fs.existsSync(buildDir)) {
    fs.rmSync(buildDir, { recursive: true, force: true });
  }
}

export async function installGameBuildFromVault(
  vaultDir: string,
  gameId: string,
  targetInstallDir: string,
  onProgress?: (event: InstallProgressEvent) => void
): Promise<{ installDir: string; buildMeta: GameBuildMeta; profile: Partial<GameEntry> | null }> {
  const buildMeta = getGameBuildMeta(vaultDir, gameId);
  if (!buildMeta) {
    throw new Error('Nenhuma build completa deste jogo foi encontrada no Cofre.');
  }

  const buildDir = getGameBuildDir(vaultDir, gameId);
  const archivePath = path.join(buildDir, buildMeta.archiveFileName);
  const taskId = `vault-install-${gameId}-${Date.now()}`;
  const emit = (stage: InstallProgressEvent['stage'], percent: number, message: string) => {
    onProgress?.({ taskId, gameName: buildMeta.gameName, stage, percent, message });
  };

  try {
    fs.mkdirSync(targetInstallDir, { recursive: true });
    emit('extracting', 15, `Extraindo build do Cofre para ${targetInstallDir}...`);

    await new Promise<void>((resolve, reject) => {
      const child = spawn(getTarCommand(), ['-xf', archivePath, '-C', targetInstallDir], {
        stdio: ['ignore', 'ignore', 'pipe'],
      });

      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      let fakePct = 20;
      const timer = setInterval(() => {
        fakePct = Math.min(92, fakePct + 6);
        emit('extracting', fakePct, `Extraindo arquivos do jogo (${buildMeta.gameName})...`);
      }, 800);

      child.on('error', (err) => {
        clearInterval(timer);
        reject(new Error(`Erro ao extrair build do Cofre: ${err.message}`));
      });

      child.on('close', (code) => {
        clearInterval(timer);
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`Extração falhou (código ${code}): ${stderr.trim() || 'erro desconhecido'}`));
        }
      });
    });

    const profile = readPortableGameProfile(vaultDir, gameId);
    emit('done', 100, `${buildMeta.gameName} instalado a partir do Cofre!`);
    return { installDir: targetInstallDir, buildMeta, profile };
  } catch (err) {
    emit('error', 0, (err as Error).message);
    throw err;
  }
}

export function writePortableGameProfile(vaultDir: string, game: GameEntry): void {
  const dir = getGameVaultDir(vaultDir, game.id);
  fs.mkdirSync(dir, { recursive: true });

  const existing = readPortableGameProfile(vaultDir, game.id);
  const maxPlaytime = Math.max(game.playtimeSeconds || 0, existing?.playtimeSeconds || 0);
  const newestPlayedAt = pickNewerIso(game.lastPlayedAt, existing?.lastPlayedAt);
  const newestBackupAt = pickNewerIso(game.lastBackupAt, existing?.lastBackupAt);

  const portableProfile: Partial<GameEntry> = {
    id: game.id,
    name: game.name,
    subtitle: game.subtitle,
    description: game.description,
    tags: game.tags,
    favorite: game.favorite,
    collections: game.collections,
    coverColor: game.coverColor,
    coverUrl: game.coverUrl || existing?.coverUrl,
    managementMode: game.managementMode || existing?.managementMode,
    executable: game.executable,
    processName: game.processName || existing?.processName,
    launchArgs: game.launchArgs,
    paths: game.paths,
    github: game.github,
    gameBananaGameId: game.gameBananaGameId || existing?.gameBananaGameId,
    gameBananaGameName: game.gameBananaGameName || existing?.gameBananaGameName,
    backupUrl: game.backupUrl || existing?.backupUrl,
    notes: game.notes,
    playtimeSeconds: maxPlaytime,
    lastPlayedAt: newestPlayedAt,
    lastBackupAt: newestBackupAt,
    createdAt: existing?.createdAt || game.createdAt,
  };

  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(portableProfile, null, 2), 'utf-8');
}

function pickNewerIso(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

export function getHubMetaFilePath(vaultDir: string): string {
  return path.join(vaultDir, 'hub-meta.json');
}

export function readPortableHubMetadata(vaultDir: string): PortableHubMetadata | null {
  const filePath = getHubMetaFilePath(vaultDir);
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as PortableHubMetadata;
  } catch {
    return null;
  }
}

export function writePortableHubMetadata(
  vaultDir: string,
  settings: AppSettings,
  games: GameEntry[]
): PortableHubMetadata {
  fs.mkdirSync(vaultDir, { recursive: true });
  const existing = readPortableHubMetadata(vaultDir);

  const mergedStats: PortableHubMetadata['gameStats'] = { ...(existing?.gameStats || {}) };
  for (const game of games) {
    const prev = mergedStats[game.id];
    mergedStats[game.id] = {
      playtimeSeconds: Math.max(game.playtimeSeconds || 0, prev?.playtimeSeconds || 0),
      lastPlayedAt: pickNewerIso(game.lastPlayedAt, prev?.lastPlayedAt),
      lastBackupAt: pickNewerIso(game.lastBackupAt, prev?.lastBackupAt),
      createdAt: prev?.createdAt || game.createdAt,
      favorite: game.favorite ?? prev?.favorite,
      collections: game.collections && game.collections.length > 0 ? game.collections : prev?.collections,
    };
  }

  const next: PortableHubMetadata = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    preferences: {
      autoBackupOnExit: settings.autoBackupOnExit,
      autoRestoreOnLaunch: settings.autoRestoreOnLaunch,
      maxSnapshotsPerGame: settings.maxSnapshotsPerGame,
      includeModsInSnapshot: settings.includeModsInSnapshot,
    },
    gameStats: mergedStats,
  };

  fs.writeFileSync(getHubMetaFilePath(vaultDir), JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

/**
 * Merges portable hub metadata (preferences, playtime, covers, lastPlayedAt) from the Vault
 * into the local settings & games list without ever decreasing playtime or overwriting local installDirs.
 */
export function mergeVaultMetadataIntoLocal(
  vaultDir: string,
  localSettings: AppSettings,
  localGames: GameEntry[],
  options?: { adoptVaultPreferences?: boolean }
): {
  settingsPatch: Partial<AppSettings>;
  updatedGames: GameEntry[];
  changedGamesCount: number;
  hadVaultMeta: boolean;
} {
  const vaultMeta = readPortableHubMetadata(vaultDir);
  const settingsPatch: Partial<AppSettings> = {};

  if (vaultMeta && options?.adoptVaultPreferences !== false) {
    settingsPatch.autoBackupOnExit = vaultMeta.preferences.autoBackupOnExit;
    if (typeof vaultMeta.preferences.autoRestoreOnLaunch === 'boolean') {
      settingsPatch.autoRestoreOnLaunch = vaultMeta.preferences.autoRestoreOnLaunch;
    }
    settingsPatch.maxSnapshotsPerGame = vaultMeta.preferences.maxSnapshotsPerGame;
    settingsPatch.includeModsInSnapshot = vaultMeta.preferences.includeModsInSnapshot;
  }

  let changedGamesCount = 0;
  const updatedGames = localGames.map((game) => {
    const statFromMeta = vaultMeta?.gameStats?.[game.id];
    const profileFromVault = readPortableGameProfile(vaultDir, game.id);
    if (!statFromMeta && !profileFromVault) return game;

    const mergedPlaytime = Math.max(
      game.playtimeSeconds || 0,
      statFromMeta?.playtimeSeconds || 0,
      profileFromVault?.playtimeSeconds || 0
    );
    const mergedLastPlayed = pickNewerIso(
      game.lastPlayedAt,
      pickNewerIso(statFromMeta?.lastPlayedAt, profileFromVault?.lastPlayedAt)
    );
    const mergedLastBackup = pickNewerIso(
      game.lastBackupAt,
      pickNewerIso(statFromMeta?.lastBackupAt, profileFromVault?.lastBackupAt)
    );
    const mergedCoverUrl = game.coverUrl || profileFromVault?.coverUrl;
    const mergedBackupUrl = game.backupUrl || profileFromVault?.backupUrl;

    const changed =
      mergedPlaytime !== (game.playtimeSeconds || 0) ||
      mergedLastPlayed !== game.lastPlayedAt ||
      mergedLastBackup !== game.lastBackupAt ||
      mergedCoverUrl !== game.coverUrl ||
      mergedBackupUrl !== game.backupUrl;

    if (changed) {
      changedGamesCount += 1;
      return {
        ...game,
        playtimeSeconds: mergedPlaytime,
        lastPlayedAt: mergedLastPlayed,
        lastBackupAt: mergedLastBackup,
        coverUrl: mergedCoverUrl,
        backupUrl: mergedBackupUrl,
      };
    }

    return game;
  });

  // Also ensure vault has the latest merged stats written back
  if (localGames.length > 0 || vaultMeta) {
    try {
      const mergedSettings: AppSettings = { ...localSettings, ...settingsPatch };
      writePortableHubMetadata(vaultDir, mergedSettings, updatedGames);
    } catch {
      // ignore if vault is read-only / unavailable
    }
  }

  return {
    settingsPatch,
    updatedGames,
    changedGamesCount,
    hadVaultMeta: Boolean(vaultMeta),
  };
}

export function readPortableGameProfile(vaultDir: string, gameId: string): Partial<GameEntry> | null {
  const profilePath = path.join(getGameVaultDir(vaultDir, gameId), 'profile.json');
  if (!fs.existsSync(profilePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(profilePath, 'utf-8')) as Partial<GameEntry>;
  } catch {
    return null;
  }
}

function hashDirectoryInto(hash: crypto.Hash, rootDir: string, currentDir: string): {
  filesCount: number;
  totalBytes: number;
  latestMtimeMs: number;
} {
  let filesCount = 0;
  let totalBytes = 0;
  let latestMtimeMs = 0;

  const entries = fs.readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const entry of entries) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      const sub = hashDirectoryInto(hash, rootDir, full);
      filesCount += sub.filesCount;
      totalBytes += sub.totalBytes;
      if (sub.latestMtimeMs > latestMtimeMs) latestMtimeMs = sub.latestMtimeMs;
    } else if (entry.isFile()) {
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      const stat = fs.statSync(full);
      hash.update(`FILE:${rel}:${stat.size}\n`);
      hash.update(fs.readFileSync(full));
      filesCount += 1;
      totalBytes += stat.size;
      if (stat.mtimeMs > latestMtimeMs) latestMtimeMs = stat.mtimeMs;
    }
  }
  return { filesCount, totalBytes, latestMtimeMs };
}

export function computeGameDataFingerprint(
  game: GameEntry,
  options?: { includeMods?: boolean; customEnv?: Partial<PathEnv> }
): {
  contentHash: string;
  filesCount: number;
  totalBytes: number;
  latestMtimeIso?: string;
} {
  const includeMods = options?.includeMods ?? false;
  const env: PathEnv = { ...getDefaultPathEnv(game.installDir), ...options?.customEnv };
  const hash = crypto.createHash('sha256');
  let filesCount = 0;
  let totalBytes = 0;
  let latestMtimeMs = 0;

  const sortedMappings = [...game.paths].sort((a, b) => a.id.localeCompare(b.id));
  const tempRegDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mausteam-reghash-'));

  try {
    for (const mapping of sortedMappings) {
      if (mapping.kind === 'mod' && !includeMods) continue;

      if (mapping.kind === 'registry') {
        const regOut = path.join(tempRegDir, `${mapping.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.reg`);
        try {
          if (exportRegistryKey(mapping.template, regOut)) {
            const buf = fs.readFileSync(regOut);
            hash.update(`REG:${mapping.id}\n`);
            hash.update(buf);
            filesCount += 1;
            totalBytes += buf.byteLength;
          }
        } catch {
          // ignore registry export error
        }
        continue;
      }

      const resolved = resolvePathTemplate(mapping.template, env);
      if (!fs.existsSync(resolved)) continue;

      const stat = fs.statSync(resolved);
      hash.update(`MAP:${mapping.id}:${mapping.kind}\n`);
      if (stat.isDirectory()) {
        const sub = hashDirectoryInto(hash, resolved, resolved);
        filesCount += sub.filesCount;
        totalBytes += sub.totalBytes;
        if (sub.latestMtimeMs > latestMtimeMs) latestMtimeMs = sub.latestMtimeMs;
      } else if (stat.isFile()) {
        hash.update(`FILE:${path.basename(resolved)}:${stat.size}\n`);
        hash.update(fs.readFileSync(resolved));
        filesCount += 1;
        totalBytes += stat.size;
        if (stat.mtimeMs > latestMtimeMs) latestMtimeMs = stat.mtimeMs;
      }
    }
  } finally {
    fs.rmSync(tempRegDir, { recursive: true, force: true });
  }

  return {
    contentHash: hash.digest('hex'),
    filesCount,
    totalBytes,
    latestMtimeIso: latestMtimeMs > 0 ? new Date(latestMtimeMs).toISOString() : undefined,
  };
}

export function createSnapshot(
  game: GameEntry,
  settings: AppSettings,
  reason: SnapshotReason,
  options?: {
    note?: string;
    includeMods?: boolean;
    skipIfUnchanged?: boolean;
    customEnv?: Partial<PathEnv>;
  }
): SnapshotMeta & { skippedDuplicate?: boolean } {
  const includeMods = options?.includeMods ?? settings.includeModsInSnapshot;
  const env: PathEnv = { ...getDefaultPathEnv(game.installDir), ...options?.customEnv };

  const fingerprint = computeGameDataFingerprint(game, {
    includeMods,
    customEnv: options?.customEnv,
  });

  // Deduplication: skip creating duplicate snapshot if hash matches the latest non-safety snapshot
  if (options?.skipIfUnchanged && fingerprint.filesCount > 0) {
    const latest = listSnapshots(settings.vaultDir, game.id).find((s) => s.reason !== 'pre-restore');
    if (latest && latest.contentHash && latest.contentHash === fingerprint.contentHash) {
      writePortableGameProfile(settings.vaultDir, game);
      return { ...latest, skippedDuplicate: true };
    }
  }

  const snapshotId = sanitizeSnapshotId();
  const snapshotsDir = getSnapshotsDir(settings.vaultDir, game.id);
  const snapshotRoot = path.join(snapshotsDir, snapshotId);
  const dataRoot = path.join(snapshotRoot, 'data');

  fs.mkdirSync(dataRoot, { recursive: true });
  writePortableGameProfile(settings.vaultDir, game);

  // Sync mods.lock.json into vault even when raw mod files aren't copied
  const modsInfo = listMods(game, options?.customEnv);
  if (modsInfo.exists) {
    const lockfile = writeModsLockfile(game, modsInfo.mods, options?.customEnv);
    if (lockfile) {
      fs.writeFileSync(
        path.join(getGameVaultDir(settings.vaultDir, game.id), 'mods.lock.json'),
        JSON.stringify(lockfile, null, 2),
        'utf-8'
      );
    }
  }

  const manifestEntries: SnapshotManifestFile['entries'] = [];
  const includedKindsSet = new Set<PathKind>();
  let totalFiles = 0;
  let totalBytes = 0;

  for (const mapping of game.paths) {
    if (mapping.kind === 'mod' && !includeMods) {
      continue;
    }

    const safeMappingDir = mapping.id.replace(/[^a-zA-Z0-9_-]/g, '_');

    if (mapping.kind === 'registry') {
      const relTarget = path.join(safeMappingDir, 'registry.reg');
      const destPath = path.join(dataRoot, relTarget);
      if (exportRegistryKey(mapping.template, destPath)) {
        const size = fs.statSync(destPath).size;
        manifestEntries.push({
          mappingId: mapping.id,
          label: mapping.label,
          kind: 'registry',
          template: mapping.template,
          isDirectory: false,
          relativeDataPath: relTarget.replace(/\\/g, '/'),
        });
        includedKindsSet.add('registry');
        totalFiles += 1;
        totalBytes += size;
      }
      continue;
    }

    const resolved = resolvePathTemplate(mapping.template, env);
    if (!fs.existsSync(resolved)) {
      continue;
    }

    const stats = measurePath(resolved);
    if (stats.filesCount === 0) {
      continue;
    }

    const relTarget = stats.isDirectory
      ? path.join(safeMappingDir)
      : path.join(safeMappingDir, path.basename(resolved));
    const destPath = path.join(dataRoot, relTarget);

    copyRecursive(resolved, destPath);

    manifestEntries.push({
      mappingId: mapping.id,
      label: mapping.label,
      kind: mapping.kind,
      template: mapping.template,
      isDirectory: stats.isDirectory,
      relativeDataPath: relTarget.replace(/\\/g, '/'),
    });

    includedKindsSet.add(mapping.kind);
    totalFiles += stats.filesCount;
    totalBytes += stats.totalBytes;
  }

  const meta: SnapshotMeta = {
    id: snapshotId,
    gameId: game.id,
    gameName: game.name,
    createdAt: new Date().toISOString(),
    reason,
    machineName: os.hostname(),
    filesCount: totalFiles,
    totalBytes,
    includedKinds: Array.from(includedKindsSet),
    contentHash: fingerprint.contentHash,
    note: options?.note,
  };

  const manifest: SnapshotManifestFile = {
    meta,
    entries: manifestEntries,
  };

  fs.writeFileSync(path.join(snapshotRoot, 'meta.json'), JSON.stringify(manifest, null, 2), 'utf-8');

  pruneOldSnapshots(settings.vaultDir, game.id, settings.maxSnapshotsPerGame);
  return { ...meta, skippedDuplicate: false };
}

export function listSnapshots(vaultDir: string, gameId: string): SnapshotMeta[] {
  const snapshotsDir = getSnapshotsDir(vaultDir, gameId);
  if (!fs.existsSync(snapshotsDir)) return [];

  const dirs = fs.readdirSync(snapshotsDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  const snapshots: SnapshotMeta[] = [];

  for (const dir of dirs) {
    const metaPath = path.join(snapshotsDir, dir.name, 'meta.json');
    if (!fs.existsSync(metaPath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as SnapshotManifestFile;
      snapshots.push(parsed.meta);
    } catch {
      // ignore corrupted entry
    }
  }

  snapshots.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return snapshots;
}

/**
 * Finds the newest non-safety snapshot in the Vault (ignoring `pre-restore` snapshots)
 * that was created on a DIFFERENT PC and hasn't been synced onto this PC yet.
 */
export function findPendingRemoteSnapshot(
  vaultDir: string,
  game: GameEntry,
  currentMachineName = os.hostname()
): SnapshotMeta | null {
  const snapshots = listSnapshots(vaultDir, game.id).filter((s) => s.reason !== 'pre-restore');
  if (snapshots.length === 0) return null;

  const latest = snapshots[0];
  // Already synced this exact snapshot on this PC
  if (game.lastSyncedSnapshotId && game.lastSyncedSnapshotId === latest.id) {
    return null;
  }
  // If the latest snapshot came from this same PC, nothing remote to pull
  if (latest.machineName.toLowerCase() === currentMachineName.toLowerCase()) {
    return null;
  }

  return latest;
}

/**
 * Checks whether there is a true two-way save conflict (both this PC and another PC
 * modified the save independently since the last sync).
 */
export function checkSaveSyncConflict(
  vaultDir: string,
  game: GameEntry,
  options?: { customEnv?: Partial<PathEnv>; currentMachineName?: string }
): SaveConflictInfo | null {
  const remote = findPendingRemoteSnapshot(vaultDir, game, options?.currentMachineName);
  if (!remote) return null;

  const localFp = computeGameDataFingerprint(game, { customEnv: options?.customEnv });
  if (localFp.filesCount === 0) return null;

  // If local content already equals remote snapshot hash, no conflict
  if (remote.contentHash && localFp.contentHash === remote.contentHash) {
    return null;
  }

  // Conflict occurs when local files diverged from this PC's last known synced hash
  if (game.lastLocalSaveHash && localFp.contentHash !== game.lastLocalSaveHash) {
    return {
      gameId: game.id,
      gameName: game.name,
      localHash: localFp.contentHash,
      localLatestMtime: localFp.latestMtimeIso,
      localFilesCount: localFp.filesCount,
      localTotalBytes: localFp.totalBytes,
      remoteSnapshot: remote,
    };
  }

  return null;
}

export function pruneOldSnapshots(vaultDir: string, gameId: string, maxSnapshots: number): void {
  if (maxSnapshots <= 0) return;
  const snapshots = listSnapshots(vaultDir, gameId);
  if (snapshots.length <= maxSnapshots) return;

  const toDelete = snapshots.slice(maxSnapshots);
  const snapshotsDir = getSnapshotsDir(vaultDir, gameId);
  for (const snap of toDelete) {
    fs.rmSync(path.join(snapshotsDir, snap.id), { recursive: true, force: true });
  }
}

export function deleteSnapshot(vaultDir: string, gameId: string, snapshotId: string): void {
  const target = path.join(getSnapshotsDir(vaultDir, gameId), snapshotId);
  if (fs.existsSync(target)) {
    fs.rmSync(target, { recursive: true, force: true });
  }
}

export function restoreSnapshot(
  game: GameEntry,
  settings: AppSettings,
  snapshotId: string,
  options?: {
    createSafetyBackup?: boolean;
    customEnv?: Partial<PathEnv>;
  }
): { restoredEntries: number; safetyBackupId?: string } {
  const snapshotRoot = path.join(getSnapshotsDir(settings.vaultDir, game.id), snapshotId);
  const metaPath = path.join(snapshotRoot, 'meta.json');
  if (!fs.existsSync(metaPath)) {
    throw new Error(`Snapshot "${snapshotId}" não encontrado no cofre.`);
  }

  let safetyBackupId: string | undefined;
  if (options?.createSafetyBackup !== false) {
    const safety = createSnapshot(game, settings, 'pre-restore', {
      note: `Backup automático antes de restaurar ${snapshotId}`,
      customEnv: options?.customEnv,
    });
    safetyBackupId = safety.id;
  }

  const manifest = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as SnapshotManifestFile;
  const dataRoot = path.join(snapshotRoot, 'data');
  const env: PathEnv = { ...getDefaultPathEnv(game.installDir), ...options?.customEnv };

  let restoredEntries = 0;

  for (const entry of manifest.entries) {
    const sourcePath = path.join(dataRoot, entry.relativeDataPath);
    if (!fs.existsSync(sourcePath)) continue;

    if (entry.kind === 'registry') {
      importRegistryFile(sourcePath);
      restoredEntries += 1;
      continue;
    }

    const currentMapping = game.paths.find((p) => p.id === entry.mappingId);
    const templateToUse = currentMapping?.template || entry.template;
    const targetPath = resolvePathTemplate(templateToUse, env);

    if (entry.isDirectory) {
      fs.mkdirSync(targetPath, { recursive: true });
      copyRecursive(sourcePath, targetPath);
    } else {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.copyFileSync(sourcePath, targetPath);
    }
    restoredEntries += 1;
  }

  return { restoredEntries, safetyBackupId };
}

export function listVaultGames(vaultDir: string, localGames: GameEntry[]): VaultGameSummary[] {
  const gamesRoot = path.join(vaultDir, 'games');
  if (!fs.existsSync(gamesRoot)) return [];

  const localIds = new Set(localGames.map((g) => g.id));
  const dirs = fs.readdirSync(gamesRoot, { withFileTypes: true }).filter((d) => d.isDirectory());

  const summaries: VaultGameSummary[] = [];

  for (const dir of dirs) {
    const gameId = dir.name;
    const profile = readPortableGameProfile(vaultDir, gameId);
    const snapshots = listSnapshots(vaultDir, gameId);
    const localGame = localGames.find((g) => g.id === gameId);
    const buildMeta = getGameBuildMeta(vaultDir, gameId) || undefined;

    summaries.push({
      gameId,
      gameName: localGame?.name || profile?.name || buildMeta?.gameName || snapshots[0]?.gameName || gameId,
      inLocalLibrary: localIds.has(gameId),
      snapshotsCount: snapshots.length,
      latestSnapshot: snapshots[0],
      hasCatalogProfile: Boolean(profile),
      githubRepo: localGame?.github?.repo || profile?.github?.repo,
      backupUrl: localGame?.backupUrl || profile?.backupUrl,
      buildMeta,
    });
  }

  summaries.sort((a, b) => a.gameName.localeCompare(b.gameName));
  return summaries;
}

export function exportMaupack(
  game: GameEntry,
  outputZipPath: string,
  options?: {
    includeModFiles?: boolean;
    customEnv?: Partial<PathEnv>;
  }
): { outputPath: string; filesCount: number } {
  const includeModFiles = options?.includeModFiles ?? false;
  const env: PathEnv = { ...getDefaultPathEnv(game.installDir), ...options?.customEnv };
  const zip = new AdmZip();

  const entries: SnapshotManifestFile['entries'] = [];
  let totalFiles = 0;

  for (const mapping of game.paths) {
    if (mapping.kind === 'mod' && !includeModFiles) continue;
    const resolved = resolvePathTemplate(mapping.template, env);
    if (!fs.existsSync(resolved)) continue;

    const stats = measurePath(resolved);
    if (stats.filesCount === 0) continue;

    const safeDir = mapping.id.replace(/[^a-zA-Z0-9_-]/g, '_');

    if (stats.isDirectory) {
      zip.addLocalFolder(resolved, `data/${safeDir}`);
      entries.push({
        mappingId: mapping.id,
        label: mapping.label,
        kind: mapping.kind,
        template: mapping.template,
        isDirectory: true,
        relativeDataPath: safeDir,
      });
    } else {
      zip.addLocalFile(resolved, `data/${safeDir}`);
      entries.push({
        mappingId: mapping.id,
        label: mapping.label,
        kind: mapping.kind,
        template: mapping.template,
        isDirectory: false,
        relativeDataPath: `${safeDir}/${path.basename(resolved)}`,
      });
    }

    totalFiles += stats.filesCount;
  }

  // Always embed mods.lock.json if mods exist
  const modsInfo = listMods(game, options?.customEnv);
  let modsLock: ModsLockfile | null = null;
  if (modsInfo.exists) {
    modsLock = writeModsLockfile(game, modsInfo.mods, options?.customEnv);
    if (modsLock) {
      zip.addFile('mods.lock.json', Buffer.from(JSON.stringify(modsLock, null, 2), 'utf-8'));
    }
  }

  const manifest: MaupackManifest = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    machineName: os.hostname(),
    gameId: game.id,
    gameName: game.name,
    includesModsFiles: includeModFiles,
    filesCount: totalFiles,
    modsCount: modsLock?.mods.length ?? 0,
    gameProfile: {
      id: game.id,
      name: game.name,
      subtitle: game.subtitle,
      description: game.description,
      tags: game.tags,
      coverColor: game.coverColor,
      executable: game.executable,
      launchArgs: game.launchArgs,
      paths: game.paths,
      github: game.github,
      notes: game.notes,
    },
    entries,
  };

  zip.addFile('maupack.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8'));
  fs.mkdirSync(path.dirname(outputZipPath), { recursive: true });
  zip.writeZip(outputZipPath);

  return { outputPath: outputZipPath, filesCount: totalFiles };
}

export function previewMaupack(zipPath: string): MaupackPreview {
  const zip = new AdmZip(zipPath);
  const manifestEntry = zip.getEntry('maupack.json');
  if (!manifestEntry) {
    throw new Error('Arquivo inválido: não contém maupack.json.');
  }

  const manifest = JSON.parse(manifestEntry.getData().toString('utf-8')) as MaupackManifest;
  return {
    filePath: zipPath,
    gameId: manifest.gameId,
    gameName: manifest.gameName,
    createdAt: manifest.createdAt,
    machineName: manifest.machineName,
    filesCount: manifest.filesCount,
    includesModsFiles: manifest.includesModsFiles,
    modsCount: manifest.modsCount,
    gameProfile: manifest.gameProfile,
  };
}

export function importMaupack(
  zipPath: string,
  targetGame: GameEntry,
  settings: AppSettings,
  options?: {
    createSafetyBackup?: boolean;
    customEnv?: Partial<PathEnv>;
  }
): { restoredEntries: number; safetyBackupId?: string } {
  const zip = new AdmZip(zipPath);
  const manifestEntry = zip.getEntry('maupack.json');
  if (!manifestEntry) {
    throw new Error('Arquivo inválido: não contém maupack.json.');
  }

  const manifest = JSON.parse(manifestEntry.getData().toString('utf-8')) as MaupackManifest;

  let safetyBackupId: string | undefined;
  if (options?.createSafetyBackup !== false) {
    const safety = createSnapshot(targetGame, settings, 'pre-restore', {
      note: `Backup automático antes de importar pacote ${path.basename(zipPath)}`,
      customEnv: options?.customEnv,
    });
    safetyBackupId = safety.id;
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maupack-'));
  try {
    zip.extractAllTo(tempDir, true);
    const dataRoot = path.join(tempDir, 'data');
    const env: PathEnv = { ...getDefaultPathEnv(targetGame.installDir), ...options?.customEnv };
    let restoredEntries = 0;

    for (const entry of manifest.entries) {
      const currentMapping = targetGame.paths.find((p) => p.id === entry.mappingId);
      const templateToUse = currentMapping?.template || entry.template;
      const targetPath = resolvePathTemplate(templateToUse, env);
      const sourcePath = path.join(dataRoot, entry.relativeDataPath);

      if (!fs.existsSync(sourcePath)) continue;

      if (entry.isDirectory) {
        fs.mkdirSync(targetPath, { recursive: true });
        copyRecursive(sourcePath, targetPath);
      } else {
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.copyFileSync(sourcePath, targetPath);
      }
      restoredEntries += 1;
    }

    // Also copy mods.lock.json into game vault & mods dir if present
    const lockSource = path.join(tempDir, 'mods.lock.json');
    if (fs.existsSync(lockSource)) {
      const vaultGameDir = getGameVaultDir(settings.vaultDir, targetGame.id);
      fs.mkdirSync(vaultGameDir, { recursive: true });
      fs.copyFileSync(lockSource, path.join(vaultGameDir, 'mods.lock.json'));
    }

    return { restoredEntries, safetyBackupId };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
