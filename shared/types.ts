export type PathKind = 'save' | 'config' | 'mod' | 'registry';

export interface PathMapping {
  id: string;
  label: string;
  kind: PathKind;
  /**
   * For files/folders: supports {GAME_DIR}, {APPDATA}, {LOCALAPPDATA}, {LOCALLOW}, {DOCUMENTS}, {USERPROFILE}.
   * For registry: Windows Registry key path e.g. HKCU\Software\MyDev\MyGame
   */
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
  favorite?: boolean;
  collections?: string[];
  coverColor: string;
  coverUrl?: string;
  /** 'full' = launcher + backup; 'sync-only' = only saves, configs & mods (e.g. Steam games) */
  managementMode?: GameManagementMode;
  installDir: string;
  executable: string;
  /** Optional process image name (e.g. SonicFrontiers.exe) for Steam/Epic URI games */
  processName?: string;
  launchArgs?: string;
  paths: PathMapping[];
  github?: GitHubSource;
  /** Optional GameBanana Game ID for automatic mod browsing (auto-detected if unset) */
  gameBananaGameId?: number;
  gameBananaGameName?: string;
  /** External backup URL for large games (direct .zip, Google Drive, MEGA, Dropbox, R2, etc.) */
  backupUrl?: string;
  playtimeSeconds: number;
  lastPlayedAt?: string;
  lastBackupAt?: string;
  lastSyncedSnapshotId?: string;
  lastLocalSaveHash?: string;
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
  gameBananaGameId?: number;
  assetPattern?: string;
  defaultExecutable?: string;
  defaultProcessName?: string;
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
  configSchemaFile?: string;
  updateServer?: string;
  sourceUrl?: string;
  version?: string;
  notes?: string;
  order: number;
}

export interface ModConfigSchemaElement {
  Name: string;
  DisplayName?: string;
  Description?: string[];
  Type: string;
  DefaultValue?: string | number | boolean;
  MinValue?: number;
  MaxValue?: number;
  Enum?: Record<string, string>;
}

export interface ModConfigSchemaGroup {
  Name: string;
  DisplayName?: string;
  Elements: ModConfigSchemaElement[];
}

export interface ModConfigEnumOption {
  DisplayName: string;
  Value: string | number | boolean;
  Description?: string[];
}

export interface ModConfigLoaded {
  modFileName: string;
  modName: string;
  iniFile: string;
  groups: ModConfigSchemaGroup[];
  enums: Record<string, ModConfigEnumOption[]>;
  values: Record<string, Record<string, string | number | boolean>>;
}

export interface ModUpdateCheckResult {
  fileName: string;
  modName: string;
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  updateServer: string;
  changelog?: string;
}

export interface HedgeModEnvironmentStatus {
  mode: ModManagerMode;
  saveRedirectionEnabled: boolean;
  loaderType: 'embedded' | 'he2-d3d11' | 'none';
  loaderInstalled: boolean;
  hmmExecutablePath: string | null;
  protocolRegistered: boolean;
}

export interface ModPreset {
  id: string;
  name: string;
  createdAt: string;
  enabledFileNames: string[];
  order: string[];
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
  contentHash?: string;
  note?: string;
}

export interface SaveConflictInfo {
  gameId: string;
  gameName: string;
  localHash: string;
  localLatestMtime?: string;
  localFilesCount: number;
  localTotalBytes: number;
  remoteSnapshot: SnapshotMeta;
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
  favorite?: boolean;
  collections?: string[];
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
  catalogUrl?: string;
  steamGridDbApiKey?: string;
  minimizeToTray?: boolean;
  startWithWindows?: boolean;
  appUpdateRepo?: string;
  hmmExecutablePath?: string;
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

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  downloadUrl?: string;
  assetName?: string;
  notes?: string;
}

export interface CoverSearchResult {
  id: string;
  title: string;
  imageUrl: string;
  thumbUrl?: string;
  source: 'steam' | 'steamgriddb';
}

export interface GameBananaGameMatch {
  id: number;
  name: string;
  iconUrl?: string;
  submissionCount?: number;
}

export interface GameBananaModItem {
  id: number;
  name: string;
  profileUrl: string;
  author: string;
  thumbUrl?: string;
  likesCount: number;
  viewsCount: number;
  category?: string;
  dateAdded?: number;
}

export interface GameBananaBrowseResult {
  game: GameBananaGameMatch | null;
  candidates: GameBananaGameMatch[];
  mods: GameBananaModItem[];
  page: number;
  totalCount: number;
  isComplete: boolean;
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
  backupSkippedDuplicate?: boolean;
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
