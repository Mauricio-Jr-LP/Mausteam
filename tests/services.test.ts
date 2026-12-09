import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppSettings, GameEntry } from '../shared/types';
import {
  exportGeneralVaultZip,
  exportInstalledGamesZip,
  extractLocalGameArchive,
  importGeneralVaultZip,
  importInstalledGamesZip,
  normalizeDirectDownloadUrl,
  previewInstalledGamesZip,
} from '../electron/services/bundles';
import {
  getGitSyncStatus,
  pullVaultFromGitHub,
  pushVaultToGitHub,
} from '../electron/services/gitSync';
import { resolveGameBananaGame } from '../electron/services/gamebanana';
import {
  getSaveRedirectionState,
  loadModConfigSchema,
  parseHedgeMmProtocolUrl,
  parseLenientJson,
  saveModConfigValues,
  setSaveRedirectionState,
} from '../electron/services/hedgemod';
import {
  applyModPreset,
  deleteMod,
  deleteModPreset,
  installModFromSource,
  listModPresets,
  listMods,
  reorderMod,
  saveModPreset,
  toggleMod,
  updateModMetadata,
} from '../electron/services/mods';
import { resolvePathTemplate, scanGameDirectory } from '../electron/services/paths';
import {
  archiveGameBuild,
  checkSaveSyncConflict,
  createSnapshot,
  exportMaupack,
  findPendingRemoteSnapshot,
  importMaupack,
  installGameBuildFromVault,
  listSnapshots,
  listVaultGames,
  mergeVaultMetadataIntoLocal,
  previewMaupack,
  restoreSnapshot,
  writePortableGameProfile,
  writePortableHubMetadata,
} from '../electron/services/vault';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Mausteam core portability services', () => {
  it('resolves portable placeholders and detects executables + save/mod folders', () => {
    const root = makeTempDir('mausteam-scan-');
    const gameDir = path.join(root, 'Sonic Dream Team');
    fs.mkdirSync(path.join(gameDir, 'SaveData'), { recursive: true });
    fs.mkdirSync(path.join(gameDir, 'Mods'), { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'SonicDreamTeam.exe'), 'fake-exe');
    fs.writeFileSync(path.join(gameDir, 'config.ini'), 'fullscreen=1');

    const scanned = scanGameDirectory(gameDir);
    expect(scanned.executables).toContain('SonicDreamTeam.exe');
    expect(scanned.suggestedPaths.some((p) => p.kind === 'save')).toBe(true);
    expect(scanned.suggestedPaths.some((p) => p.kind === 'config')).toBe(true);
    expect(scanned.suggestedPaths.some((p) => p.kind === 'mod')).toBe(true);

    const resolved = resolvePathTemplate('{APPDATA}/UnleashedRecomp/save', {
      gameDir,
      appData: path.join(root, 'Roaming'),
    });
    expect(resolved).toBe(path.normalize(path.join(root, 'Roaming', 'UnleashedRecomp', 'save')));
  });

  it('creates vault snapshots, migrates saves/configs to a second PC, and manages mods lockfile', () => {
    const pc1Root = makeTempDir('mausteam-pc1-');
    const pc2Root = makeTempDir('mausteam-pc2-');
    const sharedVaultDir = makeTempDir('mausteam-vault-');

    const pc1GameDir = path.join(pc1Root, 'Sonic Unleashed Recompiled');
    const pc1AppData = path.join(pc1Root, 'AppDataRoaming');
    const pc1SaveDir = path.join(pc1AppData, 'UnleashedRecomp', 'save');
    const pc1ConfigFile = path.join(pc1AppData, 'UnleashedRecomp', 'config.toml');
    const pc1ModsDir = path.join(pc1AppData, 'UnleashedRecomp', 'mods');

    fs.mkdirSync(pc1GameDir, { recursive: true });
    fs.mkdirSync(pc1SaveDir, { recursive: true });
    fs.mkdirSync(path.join(pc1ModsDir, 'HD-Textures'), { recursive: true });
    fs.mkdirSync(path.join(pc1ModsDir, 'Skip-Intro'), { recursive: true });
    fs.writeFileSync(path.join(pc1SaveDir, 'slot1.sav'), 'SONIC_PROGRESS_100%');
    fs.writeFileSync(pc1ConfigFile, 'fps_limit = 120\n');
    fs.writeFileSync(path.join(pc1ModsDir, 'HD-Textures', 'mod.ini'), 'Name=HD Textures');
    fs.writeFileSync(path.join(pc1ModsDir, 'Skip-Intro', 'mod.ini'), 'Name=Skip Intro');

    const gameOnPc1: GameEntry = {
      id: 'sonic-unleashed-recomp',
      name: 'Sonic Unleashed Recompiled',
      tags: ['Sonic', 'Recomp'],
      coverColor: '#000',
      installDir: pc1GameDir,
      executable: 'UnleashedRecomp.exe',
      paths: [
        { id: 'save', label: 'Saves', kind: 'save', template: '{APPDATA}/UnleashedRecomp/save' },
        { id: 'cfg', label: 'Config', kind: 'config', template: '{APPDATA}/UnleashedRecomp/config.toml' },
        { id: 'mods', label: 'Mods', kind: 'mod', template: '{APPDATA}/UnleashedRecomp/mods' },
      ],
      playtimeSeconds: 3600,
      createdAt: new Date().toISOString(),
    };

    const settings: AppSettings = {
      vaultDir: sharedVaultDir,
      defaultInstallDir: pc1Root,
      autoBackupOnExit: true,
      autoRestoreOnLaunch: true,
      maxSnapshotsPerGame: 5,
      includeModsInSnapshot: false,
    };

    // Toggle a mod off and add metadata
    const pc1Env = { gameDir: pc1GameDir, appData: pc1AppData };
    let mods = toggleMod(gameOnPc1, 'Skip-Intro', false, pc1Env);
    expect(mods.find((m) => m.fileName === 'Skip-Intro')?.enabled).toBe(false);
    expect(mods.find((m) => m.fileName === 'HD-Textures')?.enabled).toBe(true);

    mods = updateModMetadata(
      gameOnPc1,
      'HD-Textures',
      { sourceUrl: 'https://gamebanana.com/mods/123', version: '2.0' },
      pc1Env
    );
    expect(mods.find((m) => m.fileName === 'HD-Textures')?.sourceUrl).toBe('https://gamebanana.com/mods/123');

    // Create snapshot into shared Vault
    const snap = createSnapshot(gameOnPc1, settings, 'auto-exit', { customEnv: pc1Env });
    expect(snap.filesCount).toBe(2); // slot1.sav + config.toml
    expect(listSnapshots(sharedVaultDir, gameOnPc1.id)).toHaveLength(1);

    // On PC 2, Vault discovers the game even before it's in PC 2's local library
    const vaultGamesOnPc2 = listVaultGames(sharedVaultDir, []);
    expect(vaultGamesOnPc2).toHaveLength(1);
    expect(vaultGamesOnPc2[0].inLocalLibrary).toBe(false);
    expect(vaultGamesOnPc2[0].gameId).toBe('sonic-unleashed-recomp');

    // Restore onto PC 2 with different AppData path
    const pc2GameDir = path.join(pc2Root, 'Games', 'Unleashed');
    const pc2AppData = path.join(pc2Root, 'AppDataRoaming');
    fs.mkdirSync(pc2GameDir, { recursive: true });
    const gameOnPc2: GameEntry = { ...gameOnPc1, installDir: pc2GameDir };
    const pc2Env = { gameDir: pc2GameDir, appData: pc2AppData };

    const restored = restoreSnapshot(gameOnPc2, settings, snap.id, {
      createSafetyBackup: false,
      customEnv: pc2Env,
    });
    expect(restored.restoredEntries).toBe(2);
    expect(fs.readFileSync(path.join(pc2AppData, 'UnleashedRecomp', 'save', 'slot1.sav'), 'utf-8')).toBe(
      'SONIC_PROGRESS_100%'
    );
    expect(fs.readFileSync(path.join(pc2AppData, 'UnleashedRecomp', 'config.toml'), 'utf-8')).toBe(
      'fps_limit = 120\n'
    );

    // Also verify .maupack export & import roundtrip (including mods)
    const packPath = path.join(pc1Root, 'unleashed.maupack');
    const exported = exportMaupack(gameOnPc1, packPath, {
      includeModFiles: true,
      customEnv: pc1Env,
    });
    expect(exported.filesCount).toBeGreaterThanOrEqual(4);

    const preview = previewMaupack(packPath);
    expect(preview.gameId).toBe('sonic-unleashed-recomp');
    expect(preview.includesModsFiles).toBe(true);
    expect(preview.modsCount).toBe(2);

    const pc3Root = makeTempDir('mausteam-pc3-');
    const pc3GameDir = path.join(pc3Root, 'Unleashed');
    const pc3AppData = path.join(pc3Root, 'Roaming');
    fs.mkdirSync(pc3GameDir, { recursive: true });
    const gameOnPc3: GameEntry = { ...gameOnPc1, installDir: pc3GameDir };
    const pc3Env = { gameDir: pc3GameDir, appData: pc3AppData };

    const imported = importMaupack(packPath, gameOnPc3, settings, {
      createSafetyBackup: false,
      customEnv: pc3Env,
    });
    expect(imported.restoredEntries).toBe(3);

    const pc3Mods = listMods(gameOnPc3, pc3Env);
    expect(pc3Mods.exists).toBe(true);
    expect(pc3Mods.mods.find((m) => m.fileName === 'HD-Textures')?.enabled).toBe(true);
    expect(pc3Mods.mods.find((m) => m.fileName === 'Skip-Intro')?.enabled).toBe(false);
  });

  it('archives a full game build into the vault via streaming tar and reinstalls it cleanly on a new PC', async () => {
    const pc1Root = makeTempDir('mausteam-build-pc1-');
    const pc2Root = makeTempDir('mausteam-build-pc2-');
    const vaultDir = makeTempDir('mausteam-build-vault-');

    const gameDir = path.join(pc1Root, 'Project Dream PC');
    fs.mkdirSync(path.join(gameDir, 'Mods'), { recursive: true });
    fs.mkdirSync(path.join(gameDir, 'PCSaveData'), { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'ProjectDream.exe'), 'FAKE_BINARY_CONTENT');
    fs.writeFileSync(path.join(gameDir, 'Mods', 'GamePatches.dll'), 'ESSENTIAL_PATCH');
    fs.writeFileSync(path.join(gameDir, 'PCSaveData', 'loader.log'), 'temp log ignored');

    const game: GameEntry = {
      id: 'sonic-dream-team-pc',
      name: 'Sonic Dream Team (Fan PC Port)',
      tags: ['Sonic', 'Local'],
      coverColor: '#000',
      installDir: gameDir,
      executable: 'ProjectDream.exe',
      paths: [],
      playtimeSeconds: 0,
      createdAt: new Date().toISOString(),
    };

    const settings: AppSettings = {
      vaultDir,
      defaultInstallDir: pc2Root,
      autoBackupOnExit: true,
      autoRestoreOnLaunch: true,
      maxSnapshotsPerGame: 5,
      includeModsInSnapshot: false,
    };

    const buildMeta = await archiveGameBuild(game, settings);
    expect(buildMeta.archiveBytes).toBeGreaterThan(0);
    expect(buildMeta.executable).toBe('ProjectDream.exe');

    const summaries = listVaultGames(vaultDir, []);
    expect(summaries).toHaveLength(1);
    expect(summaries[0].buildMeta?.archiveFileName).toBe('game-build.zip');

    const pc2InstallDir = path.join(pc2Root, 'Sonic Dream Team');
    const installed = await installGameBuildFromVault(vaultDir, game.id, pc2InstallDir);
    expect(installed.installDir).toBe(pc2InstallDir);
    expect(fs.readFileSync(path.join(pc2InstallDir, 'ProjectDream.exe'), 'utf-8')).toBe('FAKE_BINARY_CONTENT');
    expect(fs.readFileSync(path.join(pc2InstallDir, 'Mods', 'GamePatches.dll'), 'utf-8')).toBe('ESSENTIAL_PATCH');
    expect(fs.existsSync(path.join(pc2InstallDir, 'PCSaveData', 'loader.log'))).toBe(false);
  });

  it('exports and imports General Vault ZIP and Installed Games ZIP (with saves)', async () => {
    const pc1Root = makeTempDir('mausteam-zips-pc1-');
    const pc2Root = makeTempDir('mausteam-zips-pc2-');
    const vault1 = makeTempDir('mausteam-zips-v1-');
    const vault2 = makeTempDir('mausteam-zips-v2-');

    const gameDir = path.join(pc1Root, 'Project Dream PC');
    const saveFile = path.join(gameDir, 'PCSaveData', 'PrimaryHL_Default_Save_ID');
    fs.mkdirSync(path.dirname(saveFile), { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'ProjectDream.exe'), 'DREAM_EXE');
    fs.writeFileSync(saveFile, 'DREAM_SAVE_DATA_999');

    const game: GameEntry = {
      id: 'sonic-dream-team-pc',
      name: 'Sonic Dream Team',
      tags: ['Sonic'],
      coverColor: '#000',
      installDir: gameDir,
      executable: 'ProjectDream.exe',
      paths: [
        {
          id: 'sdt-save',
          label: 'Save Principal',
          kind: 'save',
          template: '{GAME_DIR}/PCSaveData/PrimaryHL_Default_Save_ID',
        },
      ],
      playtimeSeconds: 0,
      createdAt: new Date().toISOString(),
    };

    const settings: AppSettings = {
      vaultDir: vault1,
      defaultInstallDir: pc2Root,
      autoBackupOnExit: true,
      autoRestoreOnLaunch: true,
      maxSnapshotsPerGame: 5,
      includeModsInSnapshot: false,
    };

    createSnapshot(game, settings, 'manual');
    await archiveGameBuild(game, settings);

    // 1. General Vault ZIP (without builds) -> restore into vault2
    const generalZipPath = path.join(pc1Root, 'general-vault.zip');
    const genRes = await exportGeneralVaultZip(vault1, generalZipPath, { includeGameBuilds: false });
    expect(genRes.archiveBytes).toBeGreaterThan(0);

    await importGeneralVaultZip(generalZipPath, vault2);
    const v2Games = listVaultGames(vault2, []);
    expect(v2Games).toHaveLength(1);
    expect(v2Games[0].snapshotsCount).toBe(1);
    expect(v2Games[0].buildMeta).toBeUndefined();

    // 2. Installed Games ZIP (game + saves) -> preview + import on PC 2
    const gamesZipPath = path.join(pc1Root, 'installed-games.zip');
    const exp = await exportInstalledGamesZip([game], gamesZipPath, { includeSaves: true });
    expect(exp.gamesCount).toBe(1);

    const preview = await previewInstalledGamesZip(gamesZipPath);
    expect(preview.games).toHaveLength(1);
    expect(preview.games[0].gameId).toBe('sonic-dream-team-pc');
    expect(preview.games[0].hasSaves).toBe(true);

    const imp = await importInstalledGamesZip(gamesZipPath, settings, {
      targetBaseDir: pc2Root,
      restoreSaves: true,
    });
    expect(imp.games).toHaveLength(1);
    expect(imp.restoredSaveEntries).toBe(1);
    expect(fs.readFileSync(path.join(pc2Root, 'Sonic Dream Team', 'ProjectDream.exe'), 'utf-8')).toBe('DREAM_EXE');
    expect(
      fs.readFileSync(
        path.join(pc2Root, 'Sonic Dream Team', 'PCSaveData', 'PrimaryHL_Default_Save_ID'),
        'utf-8'
      )
    ).toBe('DREAM_SAVE_DATA_999');
  });

  it('syncs vault saves/profiles via Git push and pull while ignoring heavy game builds', async () => {
    const bareRemote = makeTempDir('mausteam-git-remote-');
    const vaultPc1 = makeTempDir('mausteam-git-v1-');
    const vaultPc2 = makeTempDir('mausteam-git-v2-');

    execFileSync('git', ['init', '--bare', '-b', 'main', bareRemote]);

    // Populate vaultPc1 with a profile, a save file, and a heavy game-build.zip that must be ignored
    const gameVault = path.join(vaultPc1, 'games', 'sonic-dream-team-pc');
    fs.mkdirSync(path.join(gameVault, 'snapshots', 'snap1', 'data'), { recursive: true });
    fs.mkdirSync(path.join(gameVault, 'build'), { recursive: true });
    fs.writeFileSync(path.join(gameVault, 'profile.json'), JSON.stringify({ id: 'sonic-dream-team-pc', name: 'Sonic Dream Team' }));
    fs.writeFileSync(path.join(gameVault, 'snapshots', 'snap1', 'data', 'save.bin'), 'MY_SAVE');
    fs.writeFileSync(path.join(gameVault, 'build', 'game-build.zip'), 'FAKE_HEAVY_ZIP');

    const gitConfig = {
      repoUrl: pathToFileURL(bareRemote).href,
      branch: 'main',
      userName: 'Mausteam Test',
      userEmail: 'test@mausteam.local',
    };

    const pushRes = await pushVaultToGitHub(vaultPc1, gitConfig, 'Initial test sync');
    expect(pushRes.pushed).toBe(true);
    expect(pushRes.committed).toBe(true);

    // Pull on brand new PC 2 vault
    const pullRes = await pullVaultFromGitHub(vaultPc2, gitConfig);
    expect(pullRes.status.initialized).toBe(true);

    expect(
      fs.readFileSync(path.join(vaultPc2, 'games', 'sonic-dream-team-pc', 'snapshots', 'snap1', 'data', 'save.bin'), 'utf-8')
    ).toBe('MY_SAVE');
    // Heavy build zip must NOT have been pushed to GitHub
    expect(fs.existsSync(path.join(vaultPc2, 'games', 'sonic-dream-team-pc', 'build', 'game-build.zip'))).toBe(false);

    const status = await getGitSyncStatus(vaultPc2, gitConfig);
    expect(status.initialized).toBe(true);
    expect(status.hasChanges).toBe(false);
    expect(status.lastCommit).toBe('Initial test sync');
  });

  it('merges portable hub metadata (playtime, cover, preferences) across PCs without overwriting local paths', () => {
    const vaultDir = makeTempDir('mausteam-meta-vault-');

    const pc1Game: GameEntry = {
      id: 'sonic-dream-team-pc',
      name: 'Sonic Dream Team',
      tags: ['Sonic'],
      coverColor: '#000',
      coverUrl: 'mausteam-media://vault/sonic-dream-team-pc/cover.png?v=1',
      installDir: 'C:\\Jogos\\Sonic Dream Team\\Project Dream PC',
      executable: 'ProjectDream.exe',
      paths: [],
      playtimeSeconds: 5400,
      lastPlayedAt: '2026-12-09T10:00:00.000Z',
      createdAt: '2026-12-01T00:00:00.000Z',
    };

    const pc1Settings: AppSettings = {
      vaultDir,
      defaultInstallDir: 'C:\\Jogos',
      autoBackupOnExit: false,
      autoRestoreOnLaunch: true,
      maxSnapshotsPerGame: 20,
      includeModsInSnapshot: true,
    };

    writePortableGameProfile(vaultDir, pc1Game);
    writePortableHubMetadata(vaultDir, pc1Settings, [pc1Game]);

    // On PC 2, local install is on D:\Games with lower playtime and default preferences
    const pc2Game: GameEntry = {
      ...pc1Game,
      installDir: 'D:\\Games\\SonicDreamTeam',
      coverUrl: undefined,
      playtimeSeconds: 1200,
      lastPlayedAt: '2026-12-05T08:00:00.000Z',
    };

    const pc2Settings: AppSettings = {
      vaultDir,
      defaultInstallDir: 'D:\\Games',
      autoBackupOnExit: true,
      autoRestoreOnLaunch: false,
      maxSnapshotsPerGame: 10,
      includeModsInSnapshot: false,
    };

    const merged = mergeVaultMetadataIntoLocal(vaultDir, pc2Settings, [pc2Game], {
      adoptVaultPreferences: true,
    });

    expect(merged.hadVaultMeta).toBe(true);
    expect(merged.changedGamesCount).toBe(1);
    expect(merged.settingsPatch.maxSnapshotsPerGame).toBe(20);
    expect(merged.settingsPatch.autoBackupOnExit).toBe(false);
    expect(merged.updatedGames[0].playtimeSeconds).toBe(5400);
    expect(merged.updatedGames[0].lastPlayedAt).toBe('2026-12-09T10:00:00.000Z');
    expect(merged.updatedGames[0].coverUrl).toBe('mausteam-media://vault/sonic-dream-team-pc/cover.png?v=1');
    // Local PC 2 installDir must stay untouched!
    expect(merged.updatedGames[0].installDir).toBe('D:\\Games\\SonicDreamTeam');
  });

  it('normalizes cloud backup URLs and extracts local backup .zip archives via streaming tar', async () => {
    expect(
      normalizeDirectDownloadUrl('https://www.dropbox.com/s/abc123/unleashed.zip?dl=0')
    ).toContain('dl=1');
    expect(
      normalizeDirectDownloadUrl('https://drive.google.com/file/d/1AbCdEfGhIjK/view?usp=sharing')
    ).toBe('https://drive.google.com/uc?export=download&confirm=t&id=1AbCdEfGhIjK');

    const root = makeTempDir('mausteam-localzip-');
    const srcWrapper = path.join(root, 'src', 'Sonic Unleashed Recompiled');
    fs.mkdirSync(srcWrapper, { recursive: true });
    fs.writeFileSync(path.join(srcWrapper, 'UnleashedRecomp.exe'), 'RECOMP_BIN');

    const zipPath = path.join(root, 'unleashed-backup.zip');
    execFileSync('tar.exe', ['-a', '-cf', zipPath, '-C', path.join(root, 'src'), '.']);

    const destDir = path.join(root, 'installed', 'Sonic Unleashed Recompiled');
    await extractLocalGameArchive(zipPath, destDir, 'Sonic Unleashed Recompiled');

    // Should unwrap the single top-level wrapper folder automatically
    expect(fs.readFileSync(path.join(destDir, 'UnleashedRecomp.exe'), 'utf-8')).toBe('RECOMP_BIN');
  });

  it('installs HedgeMod .zip mods, reads mod.ini, and generates ModsDB.ini + cpkredir.ini automatically', async () => {
    const root = makeTempDir('mausteam-hedgemod-');
    const gameDir = path.join(root, 'Unleashed');
    fs.mkdirSync(gameDir, { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'UnleashedRecomp.exe'), 'FAKE');

    // Create two mod .zips with mod.ini
    const mod1Src = path.join(root, 'src-mod1', 'SuperSonicMod');
    fs.mkdirSync(mod1Src, { recursive: true });
    fs.writeFileSync(
      path.join(mod1Src, 'mod.ini'),
      '[Desc]\nTitle="Playable Super Sonic"\nAuthor="Skyth"\nVersion="1.4"\nDescription="Play as Super Sonic anywhere"\n'
    );
    const mod1Zip = path.join(root, 'SuperSonic.zip');
    execFileSync('tar.exe', ['-a', '-cf', mod1Zip, '-C', path.join(root, 'src-mod1'), '.']);

    const mod2Src = path.join(root, 'src-mod2');
    fs.mkdirSync(mod2Src, { recursive: true });
    fs.writeFileSync(
      path.join(mod2Src, 'mod.ini'),
      '[Desc]\nTitle="HD HUD Icons"\nAuthor="Community"\nVersion="2.0"\n'
    );
    const mod2Zip = path.join(root, 'HD_HUD.zip');
    execFileSync('tar.exe', ['-a', '-cf', mod2Zip, '-C', mod2Src, '.']);

    const game: GameEntry = {
      id: 'sonic-unleashed-recomp',
      name: 'Sonic Unleashed Recompiled',
      tags: ['Sonic'],
      coverColor: '#000',
      installDir: gameDir,
      executable: 'UnleashedRecomp.exe',
      paths: [{ id: 'ur-mods', label: 'Mods', kind: 'mod', template: '{GAME_DIR}/mods' }],
      playtimeSeconds: 0,
      createdAt: new Date().toISOString(),
    };

    const res1 = await installModFromSource(game, mod1Zip);
    expect(res1.mode).toBe('hedgemod');
    const res2 = await installModFromSource(game, mod2Zip);
    expect(res2.mods).toHaveLength(2);
    expect(res2.mods.some((m) => m.name === 'Playable Super Sonic' && m.author === 'Skyth')).toBe(true);
    expect(res2.mods.some((m) => m.name === 'HD HUD Icons' && m.version === '2.0')).toBe(true);

    // Check ModsDB.ini and cpkredir.ini
    const modsDbPath = path.join(gameDir, 'mods', 'ModsDB.ini');
    const cpkPath = path.join(gameDir, 'cpkredir.ini');
    expect(fs.existsSync(modsDbPath)).toBe(true);
    expect(fs.existsSync(cpkPath)).toBe(true);

    const dbContent = fs.readFileSync(modsDbPath, 'utf-8');
    expect(dbContent).toContain('ActiveModCount=2');
    expect(dbContent).toContain('ActiveMod0=');
    expect(dbContent).toContain('ActiveMod1=');

    const cpkContent = fs.readFileSync(cpkPath, 'utf-8');
    expect(cpkContent).toContain('[CPKREDIR]');
    expect(cpkContent).toContain('Enabled=1');
    expect(cpkContent).toContain('ModsDbIni=mods\\ModsDB.ini');

    // Reorder second mod up and disable first mod
    const firstFile = res2.mods[0].fileName;
    const secondFile = res2.mods[1].fileName;
    const reordered = reorderMod(game, secondFile, 'up');
    expect(reordered[0].fileName).toBe(secondFile);

    const afterToggle = toggleMod(game, firstFile, false);
    expect(afterToggle.find((m) => m.fileName === firstFile)?.enabled).toBe(false);
    // In hedgemod mode, folder remains inside mods/ and ActiveModCount drops to 1
    expect(fs.existsSync(path.join(gameDir, 'mods', firstFile, 'mod.ini'))).toBe(true);
    expect(fs.readFileSync(modsDbPath, 'utf-8')).toContain('ActiveModCount=1');

    // Delete disabled mod
    const afterDelete = deleteMod(game, firstFile);
    expect(afterDelete).toHaveLength(1);
    expect(fs.existsSync(path.join(gameDir, 'mods', firstFile))).toBe(false);
  });

  it('detects pending snapshots from another PC, ignores pre-restore snapshots, and clears after sync', () => {
    const root = makeTempDir('mausteam-autosync-');
    const vaultDir = makeTempDir('mausteam-autosync-vault-');
    const saveDir = path.join(root, 'UnleashedRecomp', 'save');
    fs.mkdirSync(saveDir, { recursive: true });
    fs.writeFileSync(path.join(saveDir, 'SYS-DATA'), 'STAGE_1_CLEARED');

    const game: GameEntry = {
      id: 'sonic-unleashed-recomp',
      name: 'Sonic Unleashed Recompiled',
      tags: ['Sonic'],
      coverColor: '#000',
      installDir: root,
      executable: 'UnleashedRecomp.exe',
      paths: [{ id: 'ur-save', label: 'Saves', kind: 'save', template: '{APPDATA}/UnleashedRecomp/save' }],
      playtimeSeconds: 0,
      createdAt: new Date().toISOString(),
    };

    const settings: AppSettings = {
      vaultDir,
      defaultInstallDir: root,
      autoBackupOnExit: true,
      autoRestoreOnLaunch: true,
      maxSnapshotsPerGame: 10,
      includeModsInSnapshot: false,
    };

    const snap = createSnapshot(game, settings, 'auto-exit', { customEnv: { appData: root } });

    // On the SAME PC -> no pending remote snapshot
    expect(findPendingRemoteSnapshot(vaultDir, game, snap.machineName)).toBeNull();

    // On a DIFFERENT PC ("mauricio-pc-2") -> detects the snapshot!
    const pendingOnPc2 = findPendingRemoteSnapshot(vaultDir, game, 'mauricio-pc-2');
    expect(pendingOnPc2?.id).toBe(snap.id);

    // Even if PC 2 runs restoreSnapshot (which creates a newer `pre-restore` snapshot),
    // `findPendingRemoteSnapshot` must ignore `pre-restore` and clear once lastSyncedSnapshotId is set!
    restoreSnapshot(game, settings, snap.id, { createSafetyBackup: true, customEnv: { appData: root } });
    const syncedGameOnPc2: GameEntry = { ...game, lastSyncedSnapshotId: snap.id };
    expect(findPendingRemoteSnapshot(vaultDir, syncedGameOnPc2, 'mauricio-pc-2')).toBeNull();
  });

  it('deduplicates unchanged snapshots via SHA-256, detects two-way conflicts, and applies mod presets', () => {
    const root = makeTempDir('mausteam-v03-');
    const vaultDir = makeTempDir('mausteam-v03-vault-');
    const saveFile = path.join(root, 'SaveData', 'slot1.sav');
    const modsDir = path.join(root, 'Mods');
    fs.mkdirSync(path.dirname(saveFile), { recursive: true });
    fs.mkdirSync(path.join(modsDir, 'ModA'), { recursive: true });
    fs.mkdirSync(path.join(modsDir, 'ModB'), { recursive: true });
    fs.writeFileSync(saveFile, 'SAVE_V1');
    fs.writeFileSync(path.join(modsDir, 'ModA', 'mod.ini'), '[Desc]\nTitle="Mod A"\n');
    fs.writeFileSync(path.join(modsDir, 'ModB', 'mod.ini'), '[Desc]\nTitle="Mod B"\n');

    const game: GameEntry = {
      id: 'test-v03-game',
      name: 'Test Game v0.3',
      tags: ['Test'],
      coverColor: '#000',
      installDir: root,
      executable: 'game.exe',
      paths: [
        { id: 'save', label: 'Save', kind: 'save', template: '{GAME_DIR}/SaveData/slot1.sav' },
        { id: 'mods', label: 'Mods', kind: 'mod', template: '{GAME_DIR}/Mods' },
      ],
      playtimeSeconds: 0,
      createdAt: new Date().toISOString(),
    };

    const settings: AppSettings = {
      vaultDir,
      defaultInstallDir: root,
      autoBackupOnExit: true,
      autoRestoreOnLaunch: true,
      maxSnapshotsPerGame: 10,
      includeModsInSnapshot: false,
    };

    // 1. Deduplication: two snapshots of identical content should skip creating a second one
    const snap1 = createSnapshot(game, settings, 'auto-exit', { skipIfUnchanged: true });
    expect(snap1.skippedDuplicate).toBe(false);
    const snap2 = createSnapshot(game, settings, 'auto-exit', { skipIfUnchanged: true });
    expect(snap2.skippedDuplicate).toBe(true);
    expect(listSnapshots(vaultDir, game.id)).toHaveLength(1);

    // 2. Two-way save conflict detection: simulate remote snapshot + local edits diverging from lastLocalSaveHash
    fs.writeFileSync(saveFile, 'SAVE_EDITED_OFFLINE_ON_PC2');
    const gameOnPc2: GameEntry = {
      ...game,
      lastLocalSaveHash: snap1.contentHash,
    };
    const conflict = checkSaveSyncConflict(vaultDir, gameOnPc2, { currentMachineName: 'other-pc' });
    expect(conflict).not.toBeNull();
    expect(conflict?.remoteSnapshot.id).toBe(snap1.id);

    // 3. Mod Presets: disable ModB, save "Only A" preset, re-enable ModB, then apply "Only A" preset
    toggleMod(game, 'ModB', false);
    const presets = saveModPreset(game, 'Only A', vaultDir);
    expect(presets).toHaveLength(1);
    expect(listModPresets(game, vaultDir)).toHaveLength(1);

    toggleMod(game, 'ModB', true);
    expect(listMods(game).mods.every((m) => m.enabled)).toBe(true);

    const applied = applyModPreset(game, presets[0].id, vaultDir);
    expect(applied.find((m) => m.fileName === 'ModA')?.enabled).toBe(true);
    expect(applied.find((m) => m.fileName === 'ModB')?.enabled).toBe(false);

    expect(deleteModPreset(game, presets[0].id, vaultDir)).toHaveLength(0);
  });

  it('parses HedgeMod ConfigSchema.json, saves config.ini, parses hedgemm:// URIs, and toggles Save Redirection', () => {
    const root = makeTempDir('mausteam-hmm-v04-');
    const modDir = path.join(root, 'mods', 'PhysicsOverhaul');
    fs.mkdirSync(modDir, { recursive: true });
    fs.writeFileSync(
      path.join(modDir, 'mod.ini'),
      '[Desc]\nTitle="Physics Overhaul"\nVersion="1.2"\n[Main]\nConfigSchemaFile="Config.json"\nUpdateServer="https://example.com/mod"\n'
    );
    fs.writeFileSync(
      path.join(modDir, 'Config.json'),
      JSON.stringify({
        IniFile: 'Config.ini',
        Enums: {
          PhysicsPreset: [
            { DisplayName: 'Unleashed', Value: 'unleashed' },
            { DisplayName: 'Generations', Value: 'gens' },
          ],
        },
        Groups: [
          {
            Name: 'Settings',
            DisplayName: 'General Settings',
            Elements: [
              { Name: 'EnableAirBoost', DisplayName: 'Air Boost', Type: 'bool', DefaultValue: true },
              { Name: 'MaxSpeed', DisplayName: 'Max Speed', Type: 'int', DefaultValue: 90 },
              { Name: 'Preset', DisplayName: 'Physics Preset', Type: 'PhysicsPreset', DefaultValue: 'unleashed' },
            ],
          },
        ],
      })
    );

    const game: GameEntry = {
      id: 'sonic-unleashed-recomp',
      name: 'Sonic Unleashed Recompiled',
      tags: ['Sonic'],
      coverColor: '#000',
      installDir: root,
      executable: 'UnleashedRecomp.exe',
      paths: [{ id: 'ur-mods', label: 'Mods', kind: 'mod', template: '{GAME_DIR}/mods' }],
      playtimeSeconds: 0,
      createdAt: new Date().toISOString(),
    };

    const loaded = loadModConfigSchema(game, 'PhysicsOverhaul');
    expect(loaded.modName).toBe('Physics Overhaul');
    expect(loaded.values.Settings.EnableAirBoost).toBe(true);
    expect(loaded.values.Settings.MaxSpeed).toBe(90);

    saveModConfigValues(game, 'PhysicsOverhaul', {
      Settings: { EnableAirBoost: false, MaxSpeed: 120, Preset: 'gens' },
    });

    const reloaded = loadModConfigSchema(game, 'PhysicsOverhaul');
    expect(reloaded.values.Settings.EnableAirBoost).toBe(false);
    expect(reloaded.values.Settings.MaxSpeed).toBe(120);
    expect(reloaded.values.Settings.Preset).toBe('gens');

    // Test hedgemm:// 1-click URI parser
    const parsedUri = parseHedgeMmProtocolUrl('hedgemm://https://gamebanana.com/dl/999999,Mod,123456');
    expect(parsedUri?.downloadUrl).toBe('https://gamebanana.com/dl/999999');
    expect(parsedUri?.itemType).toBe('Mod');
    expect(parsedUri?.itemId).toBe('123456');

    // Test lenient JSONC parser (trailing commas, comments, BOM, URLs inside strings)
    const lenient = parseLenientJson<{ Groups: Array<{ Name: string; Url: string }> }>(
      '\uFEFF{\n  // comment\n  "Groups": [\n    { "Name": "Main", "Url": "https://example.com/a", },\n  ],\n}'
    );
    expect(lenient.Groups[0].Name).toBe('Main');
    expect(lenient.Groups[0].Url).toBe('https://example.com/a');

    // Test Save Redirection toggle in cpkredir.ini
    expect(getSaveRedirectionState(game)).toBe(false);
    setSaveRedirectionState(game, true);
    expect(getSaveRedirectionState(game)).toBe(true);
    setSaveRedirectionState(game, false);
    expect(getSaveRedirectionState(game)).toBe(false);
  });

  it('auto-resolves GameBanana Game IDs for Unleashed Recompiled, Dream Team, Project Hero and Frontiers', async () => {
    const makeGame = (id: string, name: string): GameEntry => ({
      id,
      name,
      tags: ['Sonic'],
      coverColor: '#000',
      installDir: '',
      executable: '',
      paths: [],
      playtimeSeconds: 0,
      createdAt: new Date().toISOString(),
    });

    const r1 = await resolveGameBananaGame(makeGame('sonic-unleashed-recomp', 'Sonic Unleashed Recompiled'));
    expect(r1.match?.id).toBe(21975);

    const r2 = await resolveGameBananaGame(makeGame('sonic-dream-team', 'Sonic Dream Team'));
    expect(r2.match?.id).toBe(19659);

    const r3 = await resolveGameBananaGame(makeGame('sonic-project-hero', 'Sonic Project Hero'));
    expect(r3.match?.id).toBe(25566);

    const r4 = await resolveGameBananaGame(makeGame('sonic-frontiers-steam', 'Sonic Frontiers'));
    expect(r4.match?.id).toBe(15779);
  });
});
