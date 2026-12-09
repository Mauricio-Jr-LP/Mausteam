import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  GameEntry,
  GitSyncConfig,
  InstallProgressEvent,
  PathMapping,
  RunningGameEvent,
  SnapshotReason,
} from '../shared/types';

const api = {
  // App & dialogs
  getState: () => ipcRenderer.invoke('app:getState'),
  updateSettings: (patch: Partial<AppSettings>) => ipcRenderer.invoke('app:updateSettings', patch),
  getStorageInfo: () => ipcRenderer.invoke('app:getStorageInfo'),
  syncHubMetadata: () => ipcRenderer.invoke('app:syncHubMetadata'),
  checkAppUpdate: () => ipcRenderer.invoke('app:checkUpdate'),
  downloadAppUpdate: (downloadUrl: string, assetName: string) =>
    ipcRenderer.invoke('app:downloadUpdate', downloadUrl, assetName),
  pickDirectory: (defaultPath?: string) => ipcRenderer.invoke('dialog:pickDirectory', defaultPath),
  pickFile: (filters?: Array<{ name: string; extensions: string[] }>, defaultPath?: string) =>
    ipcRenderer.invoke('dialog:pickFile', filters, defaultPath),
  pickSaveFile: (defaultName: string, filters?: Array<{ name: string; extensions: string[] }>) =>
    ipcRenderer.invoke('dialog:pickSaveFile', defaultName, filters),
  openPath: (targetPath: string) => ipcRenderer.invoke('shell:openPath', targetPath),
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),

  // Games
  upsertGame: (game: GameEntry) => ipcRenderer.invoke('games:upsert', game),
  deleteGame: (gameId: string) => ipcRenderer.invoke('games:delete', gameId),
  setGameCoverFromFile: (gameId: string, sourceFilePath: string) =>
    ipcRenderer.invoke('games:setCoverFromFile', gameId, sourceFilePath),
  removeGameCover: (gameId: string) => ipcRenderer.invoke('games:removeCover', gameId),
  scanDirectory: (dirPath: string) => ipcRenderer.invoke('games:scanDirectory', dirPath),
  inspectPaths: (gameId: string) => ipcRenderer.invoke('games:inspectPaths', gameId),
  checkSaveConflict: (gameId: string) => ipcRenderer.invoke('games:checkSaveConflict', gameId),
  resolveSaveConflict: (gameId: string, choice: 'local' | 'remote') =>
    ipcRenderer.invoke('games:resolveSaveConflict', gameId, choice),
  launchGame: (gameId: string, options?: { skipAutoRestore?: boolean }) =>
    ipcRenderer.invoke('games:launch', gameId, options),

  // Vault & Snapshots
  createSnapshot: (gameId: string, reason: SnapshotReason, note?: string, includeMods?: boolean) =>
    ipcRenderer.invoke('vault:createSnapshot', gameId, reason, note, includeMods),
  listSnapshots: (gameId: string) => ipcRenderer.invoke('vault:listSnapshots', gameId),
  restoreSnapshot: (gameId: string, snapshotId: string) =>
    ipcRenderer.invoke('vault:restoreSnapshot', gameId, snapshotId),
  deleteSnapshot: (gameId: string, snapshotId: string) =>
    ipcRenderer.invoke('vault:deleteSnapshot', gameId, snapshotId),
  listVaultGames: () => ipcRenderer.invoke('vault:listGames'),
  getVaultProfile: (gameId: string) => ipcRenderer.invoke('vault:getProfile', gameId),
  backupAllGames: () => ipcRenderer.invoke('vault:backupAll'),
  exportMaupack: (gameId: string, outputZipPath: string, includeModFiles: boolean) =>
    ipcRenderer.invoke('vault:exportMaupack', gameId, outputZipPath, includeModFiles),
  previewMaupack: (zipPath: string) => ipcRenderer.invoke('vault:previewMaupack', zipPath),
  importMaupack: (zipPath: string, gameId: string) =>
    ipcRenderer.invoke('vault:importMaupack', zipPath, gameId),
  getGameBuildInfo: (gameId: string) => ipcRenderer.invoke('vault:getGameBuildInfo', gameId),
  archiveGameBuild: (gameId: string) => ipcRenderer.invoke('vault:archiveGameBuild', gameId),
  deleteGameBuild: (gameId: string) => ipcRenderer.invoke('vault:deleteGameBuild', gameId),
  installFromVaultBuild: (gameId: string, targetInstallDir?: string, restoreLatestSave = true) =>
    ipcRenderer.invoke('vault:installFromBuild', gameId, targetInstallDir, restoreLatestSave),
  installFromVaultGitHub: (gameId: string, targetInstallDir?: string, restoreLatestSave = true) =>
    ipcRenderer.invoke('vault:installFromGitHubProfile', gameId, targetInstallDir, restoreLatestSave),
  installFromVaultBackupUrl: (gameId: string, targetInstallDir?: string, restoreLatestSave = true) =>
    ipcRenderer.invoke('vault:installFromBackupUrl', gameId, targetInstallDir, restoreLatestSave),
  installFromLocalZip: (
    gameId: string,
    zipPath: string,
    targetInstallDir?: string,
    restoreLatestSave = true
  ) => ipcRenderer.invoke('vault:installFromLocalZip', gameId, zipPath, targetInstallDir, restoreLatestSave),
  getInstalledGamesSizes: () => ipcRenderer.invoke('vault:getInstalledGamesSizes'),
  exportGeneralZip: (outputZipPath: string, includeGameBuilds: boolean) =>
    ipcRenderer.invoke('vault:exportGeneralZip', outputZipPath, includeGameBuilds),
  importGeneralZip: (zipPath: string) => ipcRenderer.invoke('vault:importGeneralZip', zipPath),
  exportInstalledGamesZip: (gameIds: string[], outputZipPath: string, includeSaves: boolean) =>
    ipcRenderer.invoke('vault:exportInstalledGamesZip', gameIds, outputZipPath, includeSaves),
  previewInstalledGamesZip: (zipPath: string) =>
    ipcRenderer.invoke('vault:previewInstalledGamesZip', zipPath),
  importInstalledGamesZip: (zipPath: string, targetBaseDir?: string, restoreSaves = true) =>
    ipcRenderer.invoke('vault:importInstalledGamesZip', zipPath, targetBaseDir, restoreSaves),

  // GitHub Git Sync
  getGitSyncStatus: () => ipcRenderer.invoke('gitSync:getStatus'),
  connectGitSync: (config: GitSyncConfig) => ipcRenderer.invoke('gitSync:connect', config),
  pushGitSync: (config: GitSyncConfig, backupBeforePush = true, commitMessage?: string) =>
    ipcRenderer.invoke('gitSync:push', config, backupBeforePush, commitMessage),
  pullGitSync: (config: GitSyncConfig) => ipcRenderer.invoke('gitSync:pull', config),

  // Mods
  listMods: (gameId: string) => ipcRenderer.invoke('mods:list', gameId),
  toggleMod: (gameId: string, fileName: string, enable: boolean) =>
    ipcRenderer.invoke('mods:toggle', gameId, fileName, enable),
  updateModMetadata: (
    gameId: string,
    fileName: string,
    patch: { sourceUrl?: string; version?: string; notes?: string }
  ) => ipcRenderer.invoke('mods:updateMetadata', gameId, fileName, patch),
  ensureModsDir: (gameId: string) => ipcRenderer.invoke('mods:ensureDir', gameId),
  installMod: (gameId: string, sourcePath: string) =>
    ipcRenderer.invoke('mods:install', gameId, sourcePath),
  reorderMod: (gameId: string, fileName: string, direction: 'up' | 'down') =>
    ipcRenderer.invoke('mods:reorder', gameId, fileName, direction),
  deleteMod: (gameId: string, fileName: string) =>
    ipcRenderer.invoke('mods:delete', gameId, fileName),
  listModPresets: (gameId: string) => ipcRenderer.invoke('mods:listPresets', gameId),
  saveModPreset: (gameId: string, presetName: string) =>
    ipcRenderer.invoke('mods:savePreset', gameId, presetName),
  applyModPreset: (gameId: string, presetId: string) =>
    ipcRenderer.invoke('mods:applyPreset', gameId, presetId),
  deleteModPreset: (gameId: string, presetId: string) =>
    ipcRenderer.invoke('mods:deletePreset', gameId, presetId),
  reinstallModsFromLockfile: (gameId: string) =>
    ipcRenderer.invoke('mods:reinstallFromLockfile', gameId),

  // HedgeMod hybrid features
  getHedgeModEnvStatus: (gameId: string) => ipcRenderer.invoke('hedgemod:getEnvStatus', gameId),
  loadModConfig: (gameId: string, modFileName: string) =>
    ipcRenderer.invoke('hedgemod:loadModConfig', gameId, modFileName),
  saveModConfig: (
    gameId: string,
    modFileName: string,
    values: Record<string, Record<string, string | number | boolean>>
  ) => ipcRenderer.invoke('hedgemod:saveModConfig', gameId, modFileName, values),
  installModFromUrl: (gameId: string, rawUrl: string) =>
    ipcRenderer.invoke('hedgemod:installFromUrl', gameId, rawUrl),
  checkModUpdates: (gameId: string) => ipcRenderer.invoke('hedgemod:checkModUpdates', gameId),
  updateModFromServer: (gameId: string, modFileName: string) =>
    ipcRenderer.invoke('hedgemod:updateMod', gameId, modFileName),
  setSaveRedirection: (gameId: string, enabled: boolean) =>
    ipcRenderer.invoke('hedgemod:setSaveRedirection', gameId, enabled),
  installHe2ModLoader: (gameId: string) => ipcRenderer.invoke('hedgemod:installHe2Loader', gameId),
  removeHe2ModLoader: (gameId: string) => ipcRenderer.invoke('hedgemod:removeHe2Loader', gameId),
  registerHedgeMmProtocol: (enable: boolean) =>
    ipcRenderer.invoke('hedgemod:registerProtocol', enable),
  openOrDownloadHmm: () => ipcRenderer.invoke('hedgemod:openOrDownloadHmm'),
  consumePendingHedgeMmUri: () => ipcRenderer.invoke('hedgemod:consumePendingProtocolUri'),
  onHedgeMmProtocolUri: (callback: (uri: string) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, uri: string) => callback(uri);
    ipcRenderer.on('hedgemod:protocolUri', listener);
    return () => ipcRenderer.removeListener('hedgemod:protocolUri', listener);
  },

  // GameBanana Mod Browser
  browseGameBananaMods: (
    gameId: string,
    options?: {
      searchQuery?: string;
      sort?: 'default' | 'new' | 'updated';
      page?: number;
      overrideGameId?: number;
      overrideGameName?: string;
    }
  ) => ipcRenderer.invoke('gamebanana:browseMods', gameId, options),
  searchGameBananaGames: (query: string) => ipcRenderer.invoke('gamebanana:searchGames', query),

  // Online covers & batch vault restore
  searchOnlineCovers: (query: string) => ipcRenderer.invoke('covers:search', query),
  setGameCoverFromUrl: (gameId: string, imageUrl: string) =>
    ipcRenderer.invoke('covers:setFromUrl', gameId, imageUrl),
  installBatchFromVault: (gameIds: string[]) => ipcRenderer.invoke('vault:installBatch', gameIds),

  // Catalog & GitHub
  getCatalog: (forceRefresh = false) => ipcRenderer.invoke('catalog:list', forceRefresh),
  fetchGitHubRelease: (repo: string) => ipcRenderer.invoke('github:fetchLatestRelease', repo),
  installFromGitHub: (payload: {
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
  }) => ipcRenderer.invoke('github:install', payload),
  updateGameFromGitHub: (gameId: string, assetName?: string) =>
    ipcRenderer.invoke('github:updateGame', gameId, assetName),

  // Events
  onRunningChanged: (callback: (event: RunningGameEvent) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, data: RunningGameEvent) => callback(data);
    ipcRenderer.on('games:runningChanged', listener);
    return () => ipcRenderer.removeListener('games:runningChanged', listener);
  },
  onInstallProgress: (callback: (event: InstallProgressEvent) => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, data: InstallProgressEvent) => callback(data);
    ipcRenderer.on('install:progress', listener);
    return () => ipcRenderer.removeListener('install:progress', listener);
  },
};

contextBridge.exposeInMainWorld('mausteam', api);

export type MausteamApi = typeof api;
