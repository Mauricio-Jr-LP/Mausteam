import type {
  AppSettings,
  CatalogManifest,
  GameBuildMeta,
  GameEntry,
  GitHubReleaseInfo,
  GitSyncConfig,
  GitSyncStatus,
  InstalledGamesBundlePreview,
  InstallProgressEvent,
  MaupackPreview,
  ModEntry,
  ModManagerMode,
  PathMapping,
  ResolvedPathStatus,
  RunningGameEvent,
  SnapshotMeta,
  SnapshotReason,
  StorageInfo,
  VaultGameSummary,
} from '../../shared/types';

export interface MausteamBridge {
  getState(): Promise<{
    settings: AppSettings;
    games: GameEntry[];
    runningGameIds: string[];
    pendingSyncByGameId: Record<string, SnapshotMeta>;
  }>;
  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  getStorageInfo(): Promise<StorageInfo>;
  syncHubMetadata(): Promise<{ changedGamesCount: number; hadVaultMeta: boolean }>;
  pickDirectory(defaultPath?: string): Promise<string | null>;
  pickFile(
    filters?: Array<{ name: string; extensions: string[] }>,
    defaultPath?: string
  ): Promise<string | null>;
  pickSaveFile(
    defaultName: string,
    filters?: Array<{ name: string; extensions: string[] }>
  ): Promise<string | null>;
  openPath(targetPath: string): Promise<void>;
  openExternal(url: string): Promise<void>;

  upsertGame(game: GameEntry): Promise<GameEntry>;
  deleteGame(gameId: string): Promise<boolean>;
  setGameCoverFromFile(gameId: string, sourceFilePath: string): Promise<string>;
  removeGameCover(gameId: string): Promise<void>;
  scanDirectory(dirPath: string): Promise<{ executables: string[]; suggestedPaths: PathMapping[] }>;
  inspectPaths(gameId: string): Promise<ResolvedPathStatus[]>;
  launchGame(gameId: string): Promise<{
    pid?: number;
    autoRestoredFromMachine?: string;
    autoRestoredSnapshotId?: string;
    launchedExternalUri?: boolean;
  }>;

  createSnapshot(
    gameId: string,
    reason: SnapshotReason,
    note?: string,
    includeMods?: boolean
  ): Promise<SnapshotMeta>;
  listSnapshots(gameId: string): Promise<SnapshotMeta[]>;
  restoreSnapshot(
    gameId: string,
    snapshotId: string
  ): Promise<{ restoredEntries: number; safetyBackupId?: string }>;
  deleteSnapshot(gameId: string, snapshotId: string): Promise<void>;
  listVaultGames(): Promise<VaultGameSummary[]>;
  getVaultProfile(gameId: string): Promise<Partial<GameEntry> | null>;
  backupAllGames(): Promise<{ backedUp: number; errors: string[] }>;
  exportMaupack(
    gameId: string,
    outputZipPath: string,
    includeModFiles: boolean
  ): Promise<{ outputPath: string; filesCount: number }>;
  previewMaupack(zipPath: string): Promise<MaupackPreview>;
  importMaupack(
    zipPath: string,
    gameId: string
  ): Promise<{ restoredEntries: number; safetyBackupId?: string }>;
  getGameBuildInfo(
    gameId: string
  ): Promise<{ installSizeBytes: number; installFilesCount: number; buildMeta: GameBuildMeta | null }>;
  archiveGameBuild(gameId: string): Promise<GameBuildMeta>;
  deleteGameBuild(gameId: string): Promise<void>;
  installFromVaultBuild(
    gameId: string,
    targetInstallDir?: string,
    restoreLatestSave?: boolean
  ): Promise<{ game: GameEntry; restoredEntries: number }>;
  installFromVaultGitHub(
    gameId: string,
    targetInstallDir?: string,
    restoreLatestSave?: boolean
  ): Promise<{ game: GameEntry; restoredEntries: number }>;
  installFromVaultBackupUrl(
    gameId: string,
    targetInstallDir?: string,
    restoreLatestSave?: boolean
  ): Promise<{ game: GameEntry; restoredEntries: number }>;
  installFromLocalZip(
    gameId: string,
    zipPath: string,
    targetInstallDir?: string,
    restoreLatestSave?: boolean
  ): Promise<{ game: GameEntry; restoredEntries: number }>;
  getInstalledGamesSizes(): Promise<
    Array<{ gameId: string; exists: boolean; totalBytes: number; filesCount: number }>
  >;
  exportGeneralZip(
    outputZipPath: string,
    includeGameBuilds: boolean
  ): Promise<{ outputPath: string; archiveBytes: number }>;
  importGeneralZip(zipPath: string): Promise<{ vaultDir: string }>;
  exportInstalledGamesZip(
    gameIds: string[],
    outputZipPath: string,
    includeSaves: boolean
  ): Promise<{ outputPath: string; archiveBytes: number; gamesCount: number }>;
  previewInstalledGamesZip(zipPath: string): Promise<InstalledGamesBundlePreview>;
  importInstalledGamesZip(
    zipPath: string,
    targetBaseDir?: string,
    restoreSaves?: boolean
  ): Promise<{ games: GameEntry[]; restoredSaveEntries: number }>;

  getGitSyncStatus(): Promise<GitSyncStatus>;
  connectGitSync(config: GitSyncConfig): Promise<GitSyncStatus>;
  pushGitSync(
    config: GitSyncConfig,
    backupBeforePush?: boolean,
    commitMessage?: string
  ): Promise<{ committed: boolean; pushed: boolean; message: string; status: GitSyncStatus }>;
  pullGitSync(config: GitSyncConfig): Promise<{ message: string; status: GitSyncStatus }>;

  listMods(
    gameId: string
  ): Promise<{ modsDir: string | null; exists: boolean; mode: ModManagerMode; mods: ModEntry[] }>;
  toggleMod(gameId: string, fileName: string, enable: boolean): Promise<ModEntry[]>;
  updateModMetadata(
    gameId: string,
    fileName: string,
    patch: { sourceUrl?: string; version?: string; notes?: string }
  ): Promise<ModEntry[]>;
  ensureModsDir(gameId: string): Promise<string>;
  installMod(
    gameId: string,
    sourcePath: string
  ): Promise<{ installedName: string; mods: ModEntry[]; mode: ModManagerMode }>;
  reorderMod(gameId: string, fileName: string, direction: 'up' | 'down'): Promise<ModEntry[]>;
  deleteMod(gameId: string, fileName: string): Promise<ModEntry[]>;

  getCatalog(): Promise<CatalogManifest[]>;
  fetchGitHubRelease(repo: string): Promise<GitHubReleaseInfo>;
  installFromGitHub(payload: {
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
  }): Promise<{ game: GameEntry; release: GitHubReleaseInfo }>;
  updateGameFromGitHub(
    gameId: string,
    assetName?: string
  ): Promise<{ game: GameEntry; release: GitHubReleaseInfo }>;

  onRunningChanged(callback: (event: RunningGameEvent) => void): () => void;
  onInstallProgress(callback: (event: InstallProgressEvent) => void): () => void;
}

declare global {
  interface Window {
    mausteam: MausteamBridge;
  }
}
