import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  AppSettings,
  GameEntry,
  GitHubReleaseAsset,
  GitSyncConfig,
  InstallProgressEvent,
  PathMapping,
  RunningGameEvent,
  SnapshotReason,
} from '../shared/types';
import {
  downloadAndExtractBackupUrl,
  exportGeneralVaultZip,
  exportInstalledGamesZip,
  extractLocalGameArchive,
  importGeneralVaultZip,
  importInstalledGamesZip,
  previewInstalledGamesZip,
} from './services/bundles';
import {
  downloadAndExtractGitHubAsset,
  fetchLatestGitHubRelease,
  pickRecommendedWindowsAsset,
} from './services/github';
import {
  getGitSyncStatus,
  initOrConnectGitVault,
  pullVaultFromGitHub,
  pushVaultToGitHub,
} from './services/gitSync';
import { GameLauncher } from './services/launcher';
import {
  deleteMod,
  ensureModsDir,
  installModFromSource,
  listMods,
  reorderMod,
  toggleMod,
  updateModMetadata,
} from './services/mods';
import { inspectGamePaths, measurePath, scanGameDirectory } from './services/paths';
import { AppStore, loadCatalogManifests } from './services/store';
import {
  archiveGameBuild,
  createSnapshot,
  deleteGameBuild,
  deleteSnapshot,
  exportMaupack,
  findPendingRemoteSnapshot,
  getGameBuildMeta,
  getHubMetaFilePath,
  importMaupack,
  installGameBuildFromVault,
  listSnapshots,
  listVaultGames,
  mergeVaultMetadataIntoLocal,
  previewMaupack,
  readPortableGameProfile,
  readPortableHubMetadata,
  restoreSnapshot,
  writePortableGameProfile,
  writePortableHubMetadata,
} from './services/vault';

let mainWindow: BrowserWindow | null = null;
let store: AppStore;
let isPortableMode = false;
const launcher = new GameLauncher();

function resolveLocalDataDir(): { dataDir: string; portable: boolean } {
  const portableRoots = [
    process.env.PORTABLE_EXECUTABLE_DIR,
    path.dirname(app.getPath('exe')),
    app.getAppPath(),
    process.cwd(),
  ].filter((p): p is string => Boolean(p));
  for (const root of portableRoots) {
    if (fs.existsSync(path.join(root, 'portable.txt'))) {
      return { dataDir: path.join(root, 'mausteam-data'), portable: true };
    }
  }
  return { dataDir: app.getPath('userData'), portable: false };
}

function persistPortableHubMeta(): void {
  try {
    writePortableHubMetadata(store.getSettings().vaultDir, store.getSettings(), store.getGames());
  } catch {
    // ignore if vault temporarily unreachable
  }
}

function syncHubMetadataFromVault(adoptVaultPreferences = true): {
  changedGamesCount: number;
  hadVaultMeta: boolean;
} {
  const settings = store.getSettings();
  const res = mergeVaultMetadataIntoLocal(settings.vaultDir, settings, store.getGames(), {
    adoptVaultPreferences,
  });

  if (Object.keys(res.settingsPatch).length > 0) {
    store.updateSettings(res.settingsPatch);
  }
  if (res.changedGamesCount > 0) {
    for (const game of res.updatedGames) {
      store.upsertGame(game);
    }
  }
  return { changedGamesCount: res.changedGamesCount, hadVaultMeta: res.hadVaultMeta };
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'mausteam-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

function getCatalogPath(): string {
  const candidates = [
    path.join(app.getAppPath(), 'catalog', 'manifests.json'),
    path.join(process.cwd(), 'catalog', 'manifests.json'),
    path.join(__dirname, '..', 'catalog', 'manifests.json'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function getAppIconPath(): string | undefined {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const candidates = [
    path.join(process.resourcesPath, 'app.asar.unpacked', 'assets', iconFile),
    path.join(process.resourcesPath, 'assets', iconFile),
    path.join(app.getAppPath(), 'assets', iconFile),
    path.join(process.cwd(), 'assets', iconFile),
    path.join(__dirname, '..', 'assets', iconFile),
    path.join(app.getAppPath(), 'assets', 'icon.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 1024,
    minHeight: 680,
    title: 'MauSteam',
    icon: getAppIconPath(),
    backgroundColor: '#0b0f17',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:getState', () => {
    const settings = store.getSettings();
    const games = store.getGames();
    const pendingSyncByGameId: Record<string, ReturnType<typeof findPendingRemoteSnapshot>> = {};
    for (const g of games) {
      const pending = findPendingRemoteSnapshot(settings.vaultDir, g);
      if (pending) {
        pendingSyncByGameId[g.id] = pending;
      }
    }
    return {
      settings,
      games,
      runningGameIds: launcher.getRunningIds(),
      pendingSyncByGameId,
    };
  });

  ipcMain.handle('app:updateSettings', (_ev, patch: Partial<AppSettings>) => {
    const prevVaultDir = store.getSettings().vaultDir;
    const next = store.updateSettings(patch);
    fs.mkdirSync(next.vaultDir, { recursive: true });

    if (patch.vaultDir && path.normalize(patch.vaultDir) !== path.normalize(prevVaultDir)) {
      // Switched to another Vault (e.g. OneDrive / Google Drive) -> merge portable metadata from it
      syncHubMetadataFromVault(true);
    } else {
      persistPortableHubMeta();
    }

    return store.getSettings();
  });

  ipcMain.handle('app:getStorageInfo', () => {
    const settings = store.getSettings();
    const hubMetaFile = getHubMetaFilePath(settings.vaultDir);
    const meta = readPortableHubMetadata(settings.vaultDir);
    return {
      localDataDir: store.getDataDir(),
      localStateFile: store.getFilePath(),
      portableMode: isPortableMode,
      vaultDir: settings.vaultDir,
      hubMetaFile,
      hubMetaExists: fs.existsSync(hubMetaFile),
      hubMetaUpdatedAt: meta?.updatedAt,
    };
  });

  ipcMain.handle('app:syncHubMetadata', () => {
    return syncHubMetadataFromVault(true);
  });

  ipcMain.handle('dialog:pickDirectory', async (_ev, defaultPath?: string) => {
    const res = await dialog.showOpenDialog({
      defaultPath,
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });

  ipcMain.handle(
    'dialog:pickFile',
    async (_ev, filters?: Array<{ name: string; extensions: string[] }>, defaultPath?: string) => {
      const res = await dialog.showOpenDialog({
        defaultPath,
        filters,
        properties: ['openFile'],
      });
      return res.canceled ? null : res.filePaths[0] || null;
    }
  );

  ipcMain.handle(
    'dialog:pickSaveFile',
    async (_ev, defaultName: string, filters?: Array<{ name: string; extensions: string[] }>) => {
      const res = await dialog.showSaveDialog({
        defaultPath: defaultName,
        filters,
      });
      return res.canceled ? null : res.filePath || null;
    }
  );

  ipcMain.handle('shell:openPath', async (_ev, targetPath: string) => {
    if (!fs.existsSync(targetPath)) {
      fs.mkdirSync(targetPath, { recursive: true });
    }
    await shell.openPath(targetPath);
  });

  ipcMain.handle('shell:openExternal', async (_ev, url: string) => {
    if (/^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
    }
  });

  // Games
  ipcMain.handle('games:upsert', (_ev, game: GameEntry) => {
    const saved = store.upsertGame(game);
    try {
      writePortableGameProfile(store.getSettings().vaultDir, saved);
    } catch {
      // ignore if vault path temporarily unavailable
    }
    persistPortableHubMeta();
    return saved;
  });

  ipcMain.handle('games:delete', (_ev, gameId: string) => {
    return store.deleteGame(gameId);
  });

  ipcMain.handle('games:setCoverFromFile', (_ev, gameId: string, sourceFilePath: string) => {
    if (!fs.existsSync(sourceFilePath)) {
      throw new Error('Arquivo de imagem não encontrado.');
    }
    const safeId = gameId.replace(/[^a-zA-Z0-9_-]/g, '_') || `game-${Date.now()}`;
    const ext = path.extname(sourceFilePath).toLowerCase() || '.png';
    const allowed = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif']);
    if (!allowed.has(ext)) {
      throw new Error(`Formato de imagem não suportado (${ext}). Use PNG, JPG, WEBP ou GIF.`);
    }

    const vaultGameDir = path.join(store.getSettings().vaultDir, 'games', safeId);
    fs.mkdirSync(vaultGameDir, { recursive: true });

    // Remove previous cover.* files so only one stays in vault
    for (const entry of fs.readdirSync(vaultGameDir)) {
      if (/^cover\./i.test(entry)) {
        try {
          fs.unlinkSync(path.join(vaultGameDir, entry));
        } catch {
          // ignore
        }
      }
    }

    const fileName = `cover${ext}`;
    const destPath = path.join(vaultGameDir, fileName);
    fs.copyFileSync(sourceFilePath, destPath);

    const coverUrl = `mausteam-media://vault/${encodeURIComponent(safeId)}/${fileName}?v=${Date.now()}`;

    const existing = store.getGame(gameId);
    if (existing) {
      const updated = store.upsertGame({ ...existing, coverUrl });
      try {
        writePortableGameProfile(store.getSettings().vaultDir, updated);
      } catch {
        // ignore
      }
    }

    return coverUrl;
  });

  ipcMain.handle('games:removeCover', (_ev, gameId: string) => {
    const safeId = gameId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const vaultGameDir = path.join(store.getSettings().vaultDir, 'games', safeId);
    if (fs.existsSync(vaultGameDir)) {
      for (const entry of fs.readdirSync(vaultGameDir)) {
        if (/^cover\./i.test(entry)) {
          try {
            fs.unlinkSync(path.join(vaultGameDir, entry));
          } catch {
            // ignore
          }
        }
      }
    }
    const existing = store.getGame(gameId);
    if (existing) {
      const updated = store.upsertGame({ ...existing, coverUrl: undefined });
      try {
        writePortableGameProfile(store.getSettings().vaultDir, updated);
      } catch {
        // ignore
      }
    }
  });

  ipcMain.handle('games:scanDirectory', (_ev, dirPath: string) => {
    return scanGameDirectory(dirPath);
  });

  ipcMain.handle('games:inspectPaths', (_ev, gameId: string) => {
    const game = store.getGame(gameId);
    if (!game) throw new Error('Jogo não encontrado.');
    return inspectGamePaths(game);
  });

  ipcMain.handle('games:launch', async (_ev, gameId: string) => {
    const game = store.getGame(gameId);
    if (!game) throw new Error('Jogo não encontrado.');
    const settings = store.getSettings();

    // Support Steam/Epic URI launching (e.g. steam://rungameid/1237320) with auto-restore before launch
    if (/^(steam|com\.epicgames\.launcher):\/\//i.test(game.executable.trim())) {
      let autoRestoredFromMachine: string | undefined;
      let autoRestoredSnapshotId: string | undefined;
      if (settings.autoRestoreOnLaunch && game.paths.length > 0) {
        const pending = findPendingRemoteSnapshot(settings.vaultDir, game);
        if (pending) {
          restoreSnapshot(game, settings, pending.id, { createSafetyBackup: true });
          autoRestoredFromMachine = pending.machineName;
          autoRestoredSnapshotId = pending.id;
          store.upsertGame({ ...game, lastSyncedSnapshotId: pending.id });
        }
      }
      await shell.openExternal(game.executable.trim());
      return { autoRestoredFromMachine, autoRestoredSnapshotId, launchedExternalUri: true };
    }

    return launcher.launch(game, settings, {
      onStatusChange: (event: RunningGameEvent) => {
        sendToRenderer('games:runningChanged', event);
      },
      onAutoRestored: (restoredGameId, snapshotId) => {
        const current = store.getGame(restoredGameId);
        if (!current) return;
        store.upsertGame({ ...current, lastSyncedSnapshotId: snapshotId });
      },
      onSessionComplete: (finishedGameId, elapsedSeconds, backupCreatedAt, backupSnapshotId) => {
        const current = store.getGame(finishedGameId);
        if (!current) return;
        const updated = store.upsertGame({
          ...current,
          playtimeSeconds: (current.playtimeSeconds || 0) + elapsedSeconds,
          lastPlayedAt: new Date().toISOString(),
          lastBackupAt: backupCreatedAt || current.lastBackupAt,
          lastSyncedSnapshotId: backupSnapshotId || current.lastSyncedSnapshotId,
        });
        try {
          writePortableGameProfile(store.getSettings().vaultDir, updated);
        } catch {
          // ignore
        }
        persistPortableHubMeta();
      },
    });
  });

  // Vault & Snapshots
  ipcMain.handle(
    'vault:createSnapshot',
    (_ev, gameId: string, reason: SnapshotReason, note?: string, includeMods?: boolean) => {
      const game = store.getGame(gameId);
      if (!game) throw new Error('Jogo não encontrado.');
      const snap = createSnapshot(game, store.getSettings(), reason, { note, includeMods });
      store.upsertGame({ ...game, lastBackupAt: snap.createdAt, lastSyncedSnapshotId: snap.id });
      persistPortableHubMeta();
      return snap;
    }
  );

  ipcMain.handle('vault:listSnapshots', (_ev, gameId: string) => {
    return listSnapshots(store.getSettings().vaultDir, gameId);
  });

  ipcMain.handle('vault:restoreSnapshot', (_ev, gameId: string, snapshotId: string) => {
    const game = store.getGame(gameId);
    if (!game) throw new Error('Jogo não encontrado.');
    const res = restoreSnapshot(game, store.getSettings(), snapshotId);
    store.upsertGame({ ...game, lastSyncedSnapshotId: snapshotId });
    return res;
  });

  ipcMain.handle('vault:deleteSnapshot', (_ev, gameId: string, snapshotId: string) => {
    deleteSnapshot(store.getSettings().vaultDir, gameId, snapshotId);
  });

  ipcMain.handle('vault:listGames', () => {
    return listVaultGames(store.getSettings().vaultDir, store.getGames());
  });

  ipcMain.handle('vault:getProfile', (_ev, gameId: string) => {
    const vaultDir = store.getSettings().vaultDir;
    const profile = readPortableGameProfile(vaultDir, gameId);
    const meta = readPortableHubMetadata(vaultDir);
    const stats = meta?.gameStats?.[gameId];
    if (!profile && !stats) return null;
    return {
      ...(profile || { id: gameId }),
      playtimeSeconds: Math.max(profile?.playtimeSeconds || 0, stats?.playtimeSeconds || 0),
      lastPlayedAt: profile?.lastPlayedAt || stats?.lastPlayedAt,
      lastBackupAt: profile?.lastBackupAt || stats?.lastBackupAt,
      createdAt: profile?.createdAt || stats?.createdAt,
    };
  });

  ipcMain.handle('vault:backupAll', () => {
    const settings = store.getSettings();
    const games = store.getGames();
    let backedUp = 0;
    const errors: string[] = [];

    for (const game of games) {
      if (game.paths.length === 0) continue;
      try {
        const snap = createSnapshot(game, settings, 'manual', { note: 'Sincronização geral do cofre' });
        store.upsertGame({ ...game, lastBackupAt: snap.createdAt, lastSyncedSnapshotId: snap.id });
        backedUp += 1;
      } catch (err) {
        errors.push(`${game.name}: ${(err as Error).message}`);
      }
    }

    return { backedUp, errors };
  });

  ipcMain.handle(
    'vault:exportMaupack',
    (_ev, gameId: string, outputZipPath: string, includeModFiles: boolean) => {
      const game = store.getGame(gameId);
      if (!game) throw new Error('Jogo não encontrado.');
      return exportMaupack(game, outputZipPath, { includeModFiles });
    }
  );

  ipcMain.handle('vault:previewMaupack', (_ev, zipPath: string) => {
    return previewMaupack(zipPath);
  });

  ipcMain.handle('vault:importMaupack', (_ev, zipPath: string, gameId: string) => {
    const game = store.getGame(gameId);
    if (!game) throw new Error('Jogo de destino não encontrado.');
    return importMaupack(zipPath, game, store.getSettings());
  });

  ipcMain.handle('vault:getGameBuildInfo', (_ev, gameId: string) => {
    const game = store.getGame(gameId);
    const buildMeta = getGameBuildMeta(store.getSettings().vaultDir, gameId);
    const stats = game && game.installDir ? measurePath(game.installDir) : { filesCount: 0, totalBytes: 0 };
    return {
      installSizeBytes: stats.totalBytes,
      installFilesCount: stats.filesCount,
      buildMeta,
    };
  });

  ipcMain.handle('vault:archiveGameBuild', async (_ev, gameId: string) => {
    const game = store.getGame(gameId);
    if (!game) throw new Error('Jogo não encontrado.');
    return archiveGameBuild(game, store.getSettings(), (event) =>
      sendToRenderer('install:progress', event)
    );
  });

  ipcMain.handle('vault:deleteGameBuild', (_ev, gameId: string) => {
    deleteGameBuild(store.getSettings().vaultDir, gameId);
  });

  ipcMain.handle(
    'vault:installFromBuild',
    async (_ev, gameId: string, targetInstallDir?: string, restoreLatestSave = true) => {
      const settings = store.getSettings();
      const profile = readPortableGameProfile(settings.vaultDir, gameId);
      const buildMeta = getGameBuildMeta(settings.vaultDir, gameId);
      if (!buildMeta) {
        throw new Error('Nenhuma build completa encontrada no Cofre para este jogo.');
      }

      const folderName = (profile?.name || buildMeta.gameName).replace(/[<>:"/\\|?*]/g, '').trim() || gameId;
      const destDir = targetInstallDir || path.join(settings.defaultInstallDir, folderName);

      const res = await installGameBuildFromVault(settings.vaultDir, gameId, destDir, (event) =>
        sendToRenderer('install:progress', event)
      );

      const scanned = scanGameDirectory(res.installDir);
      const existing = store.getGame(gameId);
      const game: GameEntry = {
        id: gameId,
        name: profile?.name || buildMeta.gameName,
        subtitle: profile?.subtitle || 'Instalado a partir do Cofre',
        description: profile?.description,
        tags: profile?.tags || ['Fan Port', 'Cofre'],
        coverColor:
          profile?.coverColor || 'linear-gradient(135deg, #4c1d95 0%, #7c3aed 45%, #06b6d4 100%)',
        coverUrl: profile?.coverUrl,
        installDir: res.installDir,
        executable: profile?.executable || buildMeta.executable || scanned.executables[0] || '',
        launchArgs: profile?.launchArgs,
        paths: profile?.paths && profile.paths.length > 0 ? profile.paths : scanned.suggestedPaths,
        github: profile?.github,
        backupUrl: profile?.backupUrl || existing?.backupUrl,
        playtimeSeconds: Math.max(existing?.playtimeSeconds || 0, profile?.playtimeSeconds || 0),
        lastPlayedAt: existing?.lastPlayedAt || profile?.lastPlayedAt,
        lastBackupAt: existing?.lastBackupAt || profile?.lastBackupAt,
        createdAt: profile?.createdAt || existing?.createdAt || new Date().toISOString(),
        notes: profile?.notes,
      };

      store.upsertGame(game);
      syncHubMetadataFromVault(false);

      let restoredEntries = 0;
      if (restoreLatestSave) {
        const snapshots = listSnapshots(settings.vaultDir, gameId);
        if (snapshots.length > 0) {
          const restored = restoreSnapshot(game, settings, snapshots[0].id, {
            createSafetyBackup: false,
          });
          restoredEntries = restored.restoredEntries;
        }
      }

      return { game, restoredEntries };
    }
  );

  ipcMain.handle(
    'vault:installFromGitHubProfile',
    async (_ev, gameId: string, targetInstallDir?: string, restoreLatestSave = true) => {
      const settings = store.getSettings();
      const profile = readPortableGameProfile(settings.vaultDir, gameId);
      if (!profile?.github?.repo) {
        throw new Error('Este jogo no Cofre não possui repositório GitHub vinculado.');
      }

      const taskId = `vault-gh-${gameId}-${Date.now()}`;
      const emit = (event: InstallProgressEvent) => sendToRenderer('install:progress', event);
      const gameName = profile.name || gameId;

      emit({
        taskId,
        gameName,
        stage: 'fetching',
        percent: 5,
        message: `Consultando release de ${profile.github.repo}...`,
      });

      const release = await fetchLatestGitHubRelease(profile.github.repo);
      const chosenAsset = pickRecommendedWindowsAsset(release.assets, profile.github.assetPattern);
      if (!chosenAsset) {
        throw new Error(`Nenhum arquivo .zip encontrado na release ${release.tagName}.`);
      }

      const folderName = gameName.replace(/[<>:"/\\|?*]/g, '').trim() || gameId;
      const destDir = targetInstallDir || path.join(settings.defaultInstallDir, folderName);

      const res = await downloadAndExtractGitHubAsset({
        taskId,
        gameName,
        asset: chosenAsset,
        installDir: destDir,
        settings,
        onProgress: emit,
      });

      const scanned = scanGameDirectory(res.installDir);
      const existing = store.getGame(gameId);
      const game: GameEntry = {
        id: gameId,
        name: gameName,
        subtitle: profile.subtitle || `GitHub (${release.repo})`,
        description: profile.description,
        tags: profile.tags || ['GitHub', 'PC Port'],
        coverColor:
          profile.coverColor || 'linear-gradient(135deg, #0b2a6f 0%, #1d63dc 48%, #f59e0b 100%)',
        coverUrl: profile.coverUrl,
        installDir: res.installDir,
        executable:
          (profile.executable &&
            fs.existsSync(path.join(res.installDir, profile.executable)) &&
            profile.executable) ||
          res.detectedExecutables[0] ||
          profile.executable ||
          '',
        launchArgs: profile.launchArgs,
        paths: profile.paths && profile.paths.length > 0 ? profile.paths : scanned.suggestedPaths,
        github: {
          ...profile.github,
          installedVersion: release.tagName,
          latestVersion: release.tagName,
          lastCheckedAt: new Date().toISOString(),
        },
        backupUrl: profile.backupUrl || existing?.backupUrl,
        playtimeSeconds: Math.max(existing?.playtimeSeconds || 0, profile.playtimeSeconds || 0),
        lastPlayedAt: existing?.lastPlayedAt || profile.lastPlayedAt,
        lastBackupAt: existing?.lastBackupAt || profile.lastBackupAt,
        createdAt: profile.createdAt || existing?.createdAt || new Date().toISOString(),
        notes: profile.notes,
      };

      store.upsertGame(game);
      syncHubMetadataFromVault(false);

      let restoredEntries = 0;
      if (restoreLatestSave) {
        const snapshots = listSnapshots(settings.vaultDir, gameId);
        if (snapshots.length > 0) {
          const restored = restoreSnapshot(game, settings, snapshots[0].id, {
            createSafetyBackup: false,
          });
          restoredEntries = restored.restoredEntries;
        }
      }

      return { game, restoredEntries };
    }
  );

  ipcMain.handle(
    'vault:installFromBackupUrl',
    async (_ev, gameId: string, targetInstallDir?: string, restoreLatestSave = true) => {
      const settings = store.getSettings();
      const existing = store.getGame(gameId);
      const profile = readPortableGameProfile(settings.vaultDir, gameId);
      const backupUrl = existing?.backupUrl || profile?.backupUrl;
      if (!backupUrl) {
        throw new Error('Este jogo não possui uma URL de backup configurada.');
      }

      const gameName = existing?.name || profile?.name || gameId;
      const folderName = gameName.replace(/[<>:"/\\|?*]/g, '').trim() || gameId;
      const destDir = targetInstallDir || existing?.installDir || path.join(settings.defaultInstallDir, folderName);

      const res = await downloadAndExtractBackupUrl(backupUrl, destDir, gameName, (event) =>
        sendToRenderer('install:progress', event)
      );

      const scanned = scanGameDirectory(res.installDir);
      const game: GameEntry = {
        id: gameId,
        name: gameName,
        subtitle: existing?.subtitle || profile?.subtitle || 'Instalado via Link de Backup',
        description: existing?.description || profile?.description,
        tags: existing?.tags || profile?.tags || ['PC Port'],
        coverColor:
          existing?.coverColor ||
          profile?.coverColor ||
          'linear-gradient(135deg, #0b2a6f 0%, #1d63dc 48%, #f59e0b 100%)',
        coverUrl: existing?.coverUrl || profile?.coverUrl,
        installDir: res.installDir,
        executable:
          existing?.executable || profile?.executable || scanned.executables[0] || '',
        launchArgs: existing?.launchArgs || profile?.launchArgs,
        paths:
          existing?.paths && existing.paths.length > 0
            ? existing.paths
            : profile?.paths && profile.paths.length > 0
              ? profile.paths
              : scanned.suggestedPaths,
        github: existing?.github || profile?.github,
        backupUrl,
        playtimeSeconds: Math.max(existing?.playtimeSeconds || 0, profile?.playtimeSeconds || 0),
        lastPlayedAt: existing?.lastPlayedAt || profile?.lastPlayedAt,
        lastBackupAt: existing?.lastBackupAt || profile?.lastBackupAt,
        createdAt: profile?.createdAt || existing?.createdAt || new Date().toISOString(),
        notes: existing?.notes || profile?.notes,
      };

      store.upsertGame(game);
      syncHubMetadataFromVault(false);

      let restoredEntries = 0;
      if (restoreLatestSave) {
        const snapshots = listSnapshots(settings.vaultDir, gameId);
        if (snapshots.length > 0) {
          const restored = restoreSnapshot(game, settings, snapshots[0].id, {
            createSafetyBackup: false,
          });
          restoredEntries = restored.restoredEntries;
        }
      }

      return { game, restoredEntries };
    }
  );

  ipcMain.handle(
    'vault:installFromLocalZip',
    async (_ev, gameId: string, zipPath: string, targetInstallDir?: string, restoreLatestSave = true) => {
      const settings = store.getSettings();
      const existing = store.getGame(gameId);
      const profile = readPortableGameProfile(settings.vaultDir, gameId);
      const gameName = existing?.name || profile?.name || gameId;
      const folderName = gameName.replace(/[<>:"/\\|?*]/g, '').trim() || gameId;
      const destDir = targetInstallDir || existing?.installDir || path.join(settings.defaultInstallDir, folderName);

      const res = await extractLocalGameArchive(zipPath, destDir, gameName, (event) =>
        sendToRenderer('install:progress', event)
      );

      const scanned = scanGameDirectory(res.installDir);
      const game: GameEntry = {
        id: gameId,
        name: gameName,
        subtitle: existing?.subtitle || profile?.subtitle || 'Instalado via .zip Local',
        description: existing?.description || profile?.description,
        tags: existing?.tags || profile?.tags || ['PC Port'],
        coverColor:
          existing?.coverColor ||
          profile?.coverColor ||
          'linear-gradient(135deg, #0b2a6f 0%, #1d63dc 48%, #f59e0b 100%)',
        coverUrl: existing?.coverUrl || profile?.coverUrl,
        installDir: res.installDir,
        executable:
          existing?.executable || profile?.executable || scanned.executables[0] || '',
        launchArgs: existing?.launchArgs || profile?.launchArgs,
        paths:
          existing?.paths && existing.paths.length > 0
            ? existing.paths
            : profile?.paths && profile.paths.length > 0
              ? profile.paths
              : scanned.suggestedPaths,
        github: existing?.github || profile?.github,
        backupUrl: existing?.backupUrl || profile?.backupUrl,
        playtimeSeconds: Math.max(existing?.playtimeSeconds || 0, profile?.playtimeSeconds || 0),
        lastPlayedAt: existing?.lastPlayedAt || profile?.lastPlayedAt,
        lastBackupAt: existing?.lastBackupAt || profile?.lastBackupAt,
        createdAt: profile?.createdAt || existing?.createdAt || new Date().toISOString(),
        notes: existing?.notes || profile?.notes,
      };

      store.upsertGame(game);
      syncHubMetadataFromVault(false);

      let restoredEntries = 0;
      if (restoreLatestSave) {
        const snapshots = listSnapshots(settings.vaultDir, gameId);
        if (snapshots.length > 0) {
          const restored = restoreSnapshot(game, settings, snapshots[0].id, {
            createSafetyBackup: false,
          });
          restoredEntries = restored.restoredEntries;
        }
      }

      return { game, restoredEntries };
    }
  );

  // General Vault ZIP & Installed Games ZIP
  ipcMain.handle('vault:getInstalledGamesSizes', () => {
    return store.getGames().map((g) => {
      const stats = measurePath(g.installDir);
      return {
        gameId: g.id,
        exists: stats.exists,
        totalBytes: stats.totalBytes,
        filesCount: stats.filesCount,
      };
    });
  });

  ipcMain.handle(
    'vault:exportGeneralZip',
    async (_ev, outputZipPath: string, includeGameBuilds: boolean) => {
      return exportGeneralVaultZip(store.getSettings().vaultDir, outputZipPath, {
        includeGameBuilds,
        onProgress: (event) => sendToRenderer('install:progress', event),
      });
    }
  );

  ipcMain.handle('vault:importGeneralZip', async (_ev, zipPath: string) => {
    const res = await importGeneralVaultZip(zipPath, store.getSettings().vaultDir, (event) =>
      sendToRenderer('install:progress', event)
    );
    syncHubMetadataFromVault(true);
    return res;
  });

  ipcMain.handle(
    'vault:exportInstalledGamesZip',
    async (_ev, gameIds: string[], outputZipPath: string, includeSaves: boolean) => {
      const selected = store.getGames().filter((g) => gameIds.includes(g.id));
      return exportInstalledGamesZip(selected, outputZipPath, {
        includeSaves,
        onProgress: (event) => sendToRenderer('install:progress', event),
      });
    }
  );

  ipcMain.handle('vault:previewInstalledGamesZip', async (_ev, zipPath: string) => {
    return previewInstalledGamesZip(zipPath);
  });

  ipcMain.handle(
    'vault:importInstalledGamesZip',
    async (_ev, zipPath: string, targetBaseDir?: string, restoreSaves = true) => {
      const settings = store.getSettings();
      const res = await importInstalledGamesZip(zipPath, settings, {
        targetBaseDir,
        restoreSaves,
        onProgress: (event) => sendToRenderer('install:progress', event),
      });
      for (const game of res.games) {
        store.upsertGame(game);
        try {
          writePortableGameProfile(settings.vaultDir, game);
        } catch {
          // ignore
        }
      }
      return res;
    }
  );

  // GitHub Git Sync for Vault
  ipcMain.handle('gitSync:getStatus', async () => {
    const settings = store.getSettings();
    return getGitSyncStatus(settings.vaultDir, settings.gitSync);
  });

  ipcMain.handle('gitSync:connect', async (_ev, config: GitSyncConfig) => {
    const settings = store.updateSettings({ gitSync: config });
    return initOrConnectGitVault(settings.vaultDir, config);
  });

  ipcMain.handle(
    'gitSync:push',
    async (_ev, config: GitSyncConfig, backupBeforePush = true, commitMessage?: string) => {
      const settings = store.updateSettings({ gitSync: config });
      if (backupBeforePush) {
        for (const game of store.getGames()) {
          if (game.paths.length === 0) continue;
          try {
            const snap = createSnapshot(game, settings, 'manual', {
              note: 'Backup automático antes do push para o GitHub',
            });
            store.upsertGame({ ...game, lastBackupAt: snap.createdAt });
          } catch {
            // continue with other games
          }
        }
      }
      return pushVaultToGitHub(settings.vaultDir, config, commitMessage);
    }
  );

  ipcMain.handle('gitSync:pull', async (_ev, config: GitSyncConfig) => {
    const settings = store.updateSettings({ gitSync: config });
    const res = await pullVaultFromGitHub(settings.vaultDir, config);
    syncHubMetadataFromVault(true);
    return res;
  });

  // Mods
  ipcMain.handle('mods:list', (_ev, gameId: string) => {
    const game = store.getGame(gameId);
    if (!game) throw new Error('Jogo não encontrado.');
    return listMods(game);
  });

  ipcMain.handle('mods:toggle', (_ev, gameId: string, fileName: string, enable: boolean) => {
    const game = store.getGame(gameId);
    if (!game) throw new Error('Jogo não encontrado.');
    return toggleMod(game, fileName, enable);
  });

  ipcMain.handle(
    'mods:updateMetadata',
    (_ev, gameId: string, fileName: string, patch: { sourceUrl?: string; version?: string; notes?: string }) => {
      const game = store.getGame(gameId);
      if (!game) throw new Error('Jogo não encontrado.');
      return updateModMetadata(game, fileName, patch);
    }
  );

  ipcMain.handle('mods:ensureDir', (_ev, gameId: string) => {
    const game = store.getGame(gameId);
    if (!game) throw new Error('Jogo não encontrado.');
    return ensureModsDir(game);
  });

  ipcMain.handle('mods:install', async (_ev, gameId: string, sourcePath: string) => {
    const game = store.getGame(gameId);
    if (!game) throw new Error('Jogo não encontrado.');
    return installModFromSource(game, sourcePath);
  });

  ipcMain.handle('mods:reorder', (_ev, gameId: string, fileName: string, direction: 'up' | 'down') => {
    const game = store.getGame(gameId);
    if (!game) throw new Error('Jogo não encontrado.');
    return reorderMod(game, fileName, direction);
  });

  ipcMain.handle('mods:delete', (_ev, gameId: string, fileName: string) => {
    const game = store.getGame(gameId);
    if (!game) throw new Error('Jogo não encontrado.');
    return deleteMod(game, fileName);
  });

  // Catalog & GitHub
  ipcMain.handle('catalog:list', () => {
    return loadCatalogManifests(getCatalogPath());
  });

  ipcMain.handle('github:fetchLatestRelease', async (_ev, repo: string) => {
    return fetchLatestGitHubRelease(repo);
  });

  ipcMain.handle(
    'github:install',
    async (
      _ev,
      payload: {
        id: string;
        name: string;
        subtitle?: string;
        description?: string;
        tags?: string[];
        coverColor?: string;
        repo: string;
        assetPattern?: string;
        assetName?: string;
        installDir: string;
        defaultExecutable?: string;
        paths?: PathMapping[];
        notes?: string;
      }
    ) => {
      const taskId = `install-${Date.now()}`;
      const emit = (event: InstallProgressEvent) => sendToRenderer('install:progress', event);

      emit({
        taskId,
        gameName: payload.name,
        stage: 'fetching',
        percent: 2,
        message: `Consultando releases de ${payload.repo}...`,
      });

      const release = await fetchLatestGitHubRelease(payload.repo);
      const chosenAsset: GitHubReleaseAsset | undefined = payload.assetName
        ? release.assets.find((a) => a.name === payload.assetName)
        : pickRecommendedWindowsAsset(release.assets, payload.assetPattern);

      if (!chosenAsset) {
        throw new Error(`Nenhum arquivo compatível encontrado na release ${release.tagName}.`);
      }

      const existing = store.getGame(payload.id);
      const result = await downloadAndExtractGitHubAsset({
        taskId,
        gameName: payload.name,
        asset: chosenAsset,
        installDir: payload.installDir,
        existingGame: existing,
        settings: store.getSettings(),
        onProgress: emit,
      });

      const detectedExe =
        (payload.defaultExecutable &&
          fs.existsSync(path.join(result.installDir, payload.defaultExecutable)) &&
          payload.defaultExecutable) ||
        result.detectedExecutables[0] ||
        payload.defaultExecutable ||
        '';

      const scanned = scanGameDirectory(result.installDir);
      const paths = payload.paths && payload.paths.length > 0 ? payload.paths : scanned.suggestedPaths;

      const game: GameEntry = {
        id: payload.id,
        name: payload.name,
        subtitle: payload.subtitle || `Instalado via GitHub (${release.repo})`,
        description: payload.description || '',
        tags: payload.tags || ['GitHub', 'PC Port'],
        coverColor:
          payload.coverColor || 'linear-gradient(135deg, #1e3a8a 0%, #2563eb 50%, #06b6d4 100%)',
        installDir: result.installDir,
        executable: detectedExe,
        paths,
        github: {
          repo: release.repo,
          assetPattern: payload.assetPattern,
          installedVersion: release.tagName,
          latestVersion: release.tagName,
          lastCheckedAt: new Date().toISOString(),
        },
        playtimeSeconds: existing?.playtimeSeconds || 0,
        lastPlayedAt: existing?.lastPlayedAt,
        lastBackupAt: existing?.lastBackupAt,
        createdAt: existing?.createdAt || new Date().toISOString(),
        notes: payload.notes,
      };

      store.upsertGame(game);
      writePortableGameProfile(store.getSettings().vaultDir, game);

      return { game, release };
    }
  );

  ipcMain.handle('github:updateGame', async (_ev, gameId: string, assetName?: string) => {
    const game = store.getGame(gameId);
    if (!game || !game.github?.repo) {
      throw new Error('Este jogo não está vinculado a um repositório GitHub.');
    }

    const taskId = `update-${Date.now()}`;
    const emit = (event: InstallProgressEvent) => sendToRenderer('install:progress', event);

    emit({
      taskId,
      gameName: game.name,
      stage: 'fetching',
      percent: 2,
      message: `Verificando última versão de ${game.github.repo}...`,
    });

    const release = await fetchLatestGitHubRelease(game.github.repo);
    const chosenAsset = assetName
      ? release.assets.find((a) => a.name === assetName)
      : pickRecommendedWindowsAsset(release.assets, game.github.assetPattern);

    if (!chosenAsset) {
      throw new Error(`Nenhum arquivo .zip encontrado na release ${release.tagName}.`);
    }

    await downloadAndExtractGitHubAsset({
      taskId,
      gameName: game.name,
      asset: chosenAsset,
      installDir: game.installDir,
      existingGame: game,
      settings: store.getSettings(),
      onProgress: emit,
    });

    const updatedGame: GameEntry = {
      ...game,
      github: {
        ...game.github,
        installedVersion: release.tagName,
        latestVersion: release.tagName,
        lastCheckedAt: new Date().toISOString(),
      },
    };
    store.upsertGame(updatedGame);

    return { game: updatedGame, release };
  });
}

app.whenReady().then(() => {
  const { dataDir, portable } = resolveLocalDataDir();
  isPortableMode = portable;
  store = new AppStore(dataDir);
  fs.mkdirSync(store.getSettings().vaultDir, { recursive: true });
  syncHubMetadataFromVault(false);

  protocol.handle('mausteam-media', (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname === 'vault') {
        const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
        const vaultGamesRoot = path.resolve(store.getSettings().vaultDir, 'games');
        const safePath = path.resolve(vaultGamesRoot, rel);
        if (!safePath.startsWith(vaultGamesRoot) || !fs.existsSync(safePath)) {
          return new Response('Not Found', { status: 404 });
        }
        return net.fetch(pathToFileURL(safePath).toString());
      }
    } catch {
      // fall through
    }
    return new Response('Not Found', { status: 404 });
  });

  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
