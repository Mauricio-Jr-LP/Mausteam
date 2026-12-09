export type PathKind = 'save' | 'config' | 'mod';

export interface PathMapping {
  id: string;
  label: string;
  kind: PathKind;
  /** Supports placeholders: {GAME_DIR}, {APPDATA}, {LOCALAPPDATA}, {DOCUMENTS}, {USERPROFILE} */
  template: string;
}

export interface GitHubSource {
  repo: string;
  assetPattern?: string;
  installedVersion?: string;
  latestVersion?: string;
  lastCheckedAt?: string;
}

export type GameManagementMode = 'full' | 'sync-only';

export interface GameEntry {
  id: string;
  name: string;
  subtitle?: string;
  description?: string;
  tags: string[];
  coverColor: string;
  coverUrl?: string;
  /** 'full' = launcher + backup; 'sync-only' = only saves, configs & mods (e.g. Steam games) */
  managementMode?: GameManagementMode;
  installDir: string;
  executable: string;
  launchArgs?: string;
  paths: PathMapping[];
  github?: GitHubSource;
  /** External backup URL for large games (direct .zip, Google Drive, MEGA, Dropbox, R2, etc.) */
  backupUrl?: string;
  playtimeSeconds: number;
  lastPlayedAt?: string;
  lastBackupAt?: string;
  lastSyncedSnapshotId?: string;
  createdAt: string;
  notes?: string;
}

export interface CatalogManifest {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  tags: string[];
  coverColor: string;
  managementMode?: GameManagementMode;
  githubRepo?: string;
  assetPattern?: string;
  defaultExecutable?: string;
  defaultFolderName: string;
  requiresOriginalAssets?: boolean;
  setupNotes?: string;
  paths: PathMapping[];
}

export type ModManagerMode = 'standard' | 'hedgemod';

export interface ModEntry {
  id: string;
  name: string;
  fileName: string;
  isDirectory: boolean;
  enabled: boolean;
  sizeBytes: number;
  author?: string;
  description?: string;
  hasModIni?: boolean;
  sourceUrl?: string;
  version?: string;
  notes?: string;
  order: number;
}

export interface ModsLockfile {
  schemaVersion: 1;
  gameId: string;
  gameName: string;
  updatedAt: string;
  mods: Array<{
    id: string;
    name: string;
    fileName: string;
    enabled: boolean;
    order: number;
    sourceUrl?: string;
    version?: string;
    notes?: string;
  }>;
}

export type SnapshotReason = 'manual' | 'auto-exit' | 'pre-update' | 'pre-restore' | 'import';

export interface SnapshotMeta {
  id: string;
  gameId: string;
  gameName: string;
  createdAt: string;
  reason: SnapshotReason;
  machineName: string;
  filesCount: number;
  totalBytes: number;
  includedKinds: PathKind[];
  note?: string;
}

export interface GitSyncConfig {
  repoUrl: string;
  branch: string;
  userName?: string;
  userEmail?: string;
}

export interface GitSyncStatus {
  gitAvailable: boolean;
  initialized: boolean;
  repoUrl: string;
  branch: string;
  hasChanges: boolean;
  changedFilesCount: number;
  lastCommit?: string;
  lastCommitDate?: string;
}

export interface InstalledGamesBundlePreview {
  filePath: string;
  createdAt: string;
  machineName: string;
  includesSaves: boolean;
  games: Array<{
    gameId: string;
    gameName: string;
    executable: string;
    archiveBytes: number;
    hasSaves: boolean;
  }>;
}

export interface PortableHubPreferences {
  autoBackupOnExit: boolean;
  autoRestoreOnLaunch: boolean;
  maxSnapshotsPerGame: number;
  includeModsInSnapshot: boolean;
}

export interface PortableGameStats {
  playtimeSeconds: number;
  lastPlayedAt?: string;
  lastBackupAt?: string;
  createdAt?: string;
}

export interface PortableHubMetadata {
  schemaVersion: 1;
  updatedAt: string;
  preferences: PortableHubPreferences;
  gameStats: Record<string, PortableGameStats>;
}

export interface StorageInfo {
  localDataDir: string;
  localStateFile: string;
  portableMode: boolean;
  vaultDir: string;
  hubMetaFile: string;
  hubMetaExists: boolean;
  hubMetaUpdatedAt?: string;
}

export interface AppSettings {
  vaultDir: string;
  defaultInstallDir: string;
  autoBackupOnExit: boolean;
  autoRestoreOnLaunch: boolean;
  maxSnapshotsPerGame: number;
  includeModsInSnapshot: boolean;
  gitSync?: GitSyncConfig;
}

export interface AppDataState {
  schemaVersion: 1;
  settings: AppSettings;
  games: GameEntry[];
}

export interface ResolvedPathStatus {
  mapping: PathMapping;
  resolvedPath: string;
  exists: boolean;
  isDirectory: boolean;
  filesCount: number;
  totalBytes: number;
}

export interface GitHubReleaseAsset {
  name: string;
  size: number;
  downloadUrl: string;
}

export interface GitHubReleaseInfo {
  repo: string;
  tagName: string;
  name: string;
  publishedAt: string;
  htmlUrl: string;
  body: string;
  assets: GitHubReleaseAsset[];
}

export interface InstallProgressEvent {
  taskId: string;
  gameName: string;
  stage: 'fetching' | 'downloading' | 'backing-up' | 'archiving' | 'extracting' | 'done' | 'error';
  percent: number;
  message: string;
}

export interface RunningGameEvent {
  gameId: string;
  running: boolean;
  autoRestoredFromMachine?: string;
  autoRestoredSnapshotId?: string;
  backupTriggered?: boolean;
  backupSnapshotId?: string;
  error?: string;
}

export interface GameBuildMeta {
  gameId: string;
  gameName: string;
  createdAt: string;
  machineName: string;
  archiveFileName: string;
  archiveBytes: number;
  originalBytes: number;
  filesCount: number;
  executable: string;
}

export interface VaultGameSummary {
  gameId: string;
  gameName: string;
  inLocalLibrary: boolean;
  snapshotsCount: number;
  latestSnapshot?: SnapshotMeta;
  hasCatalogProfile: boolean;
  githubRepo?: string;
  backupUrl?: string;
  buildMeta?: GameBuildMeta;
}

export interface MaupackPreview {
  filePath: string;
  gameId: string;
  gameName: string;
  createdAt: string;
  machineName: string;
  filesCount: number;
  includesModsFiles: boolean;
  modsCount: number;
  gameProfile: Partial<GameEntry>;
}
