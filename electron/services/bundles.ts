import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AppSettings,
  GameEntry,
  InstalledGamesBundlePreview,
  InstallProgressEvent,
  PathKind,
} from '../../shared/types';
import { listMods, writeModsLockfile } from './mods';
import { getDefaultPathEnv, measurePath, resolvePathTemplate, scanGameDirectory, type PathEnv } from './paths';

interface BundleSaveEntry {
  mappingId: string;
  label: string;
  kind: PathKind;
  template: string;
  isDirectory: boolean;
  relativeDataPath: string;
}

interface InstalledGamesBundleManifest {
  schemaVersion: 1;
  createdAt: string;
  machineName: string;
  includesSaves: boolean;
  games: Array<{
    gameId: string;
    gameName: string;
    executable: string;
    archiveBytes: number;
    hasSaves: boolean;
    profile: Partial<GameEntry>;
    saveEntries: BundleSaveEntry[];
  }>;
}

function getTarCommand(): string {
  return process.platform === 'win32' ? 'tar.exe' : 'tar';
}

function runTar(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(getTarCommand(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => reject(new Error(`Erro ao executar tar: ${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`tar finalizou com código ${code}: ${stderr.trim() || 'erro desconhecido'}`));
    });
  });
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

export async function exportGeneralVaultZip(
  vaultDir: string,
  outputZipPath: string,
  options?: {
    includeGameBuilds?: boolean;
    onProgress?: (event: InstallProgressEvent) => void;
  }
): Promise<{ outputPath: string; archiveBytes: number }> {
  if (!fs.existsSync(vaultDir)) {
    throw new Error(`Pasta do Cofre não encontrada: ${vaultDir}`);
  }

  const taskId = `vault-zip-${Date.now()}`;
  const emit = (stage: InstallProgressEvent['stage'], percent: number, message: string) => {
    options?.onProgress?.({ taskId, gameName: 'ZIP Geral do Cofre', stage, percent, message });
  };

  try {
    fs.mkdirSync(path.dirname(outputZipPath), { recursive: true });
    if (fs.existsSync(outputZipPath)) {
      fs.unlinkSync(outputZipPath);
    }

    emit('archiving', 15, 'Compactando todos os jogos, perfis e snapshots do Cofre...');

    const args = ['-a', '-cf', outputZipPath, '--exclude=.git', '--exclude=*.log'];
    if (!options?.includeGameBuilds) {
      args.push('--exclude=game-build.zip');
    }
    args.push('-C', vaultDir, '.');

    await runTar(args);

    const archiveBytes = fs.statSync(outputZipPath).size;
    emit(
      'done',
      100,
      `ZIP Geral criado (${(archiveBytes / 1024 / 1024).toFixed(1)} MB) em ${path.basename(outputZipPath)}!`
    );
    return { outputPath: outputZipPath, archiveBytes };
  } catch (err) {
    emit('error', 0, (err as Error).message);
    throw err;
  }
}

export async function importGeneralVaultZip(
  zipPath: string,
  vaultDir: string,
  onProgress?: (event: InstallProgressEvent) => void
): Promise<{ vaultDir: string }> {
  if (!fs.existsSync(zipPath)) {
    throw new Error(`Arquivo ZIP não encontrado: ${zipPath}`);
  }

  const taskId = `vault-zip-import-${Date.now()}`;
  const emit = (stage: InstallProgressEvent['stage'], percent: number, message: string) => {
    onProgress?.({ taskId, gameName: 'Restaurar ZIP Geral', stage, percent, message });
  };

  try {
    fs.mkdirSync(vaultDir, { recursive: true });
    emit('extracting', 25, `Extraindo backup geral para o Cofre (${vaultDir})...`);
    await runTar(['-xf', zipPath, '-C', vaultDir]);
    emit('done', 100, 'Cofre restaurado com sucesso a partir do ZIP Geral!');
    return { vaultDir };
  } catch (err) {
    emit('error', 0, (err as Error).message);
    throw err;
  }
}

export async function exportInstalledGamesZip(
  games: GameEntry[],
  outputZipPath: string,
  options?: {
    includeSaves?: boolean;
    customEnvByGameId?: Record<string, Partial<PathEnv>>;
    onProgress?: (event: InstallProgressEvent) => void;
  }
): Promise<{ outputPath: string; archiveBytes: number; gamesCount: number }> {
  if (games.length === 0) {
    throw new Error('Selecione pelo menos um jogo instalado para exportar.');
  }

  const includeSaves = options?.includeSaves !== false;
  const taskId = `installed-zip-${Date.now()}`;
  const emit = (stage: InstallProgressEvent['stage'], percent: number, message: string) => {
    options?.onProgress?.({ taskId, gameName: 'ZIP de Jogos Instalados', stage, percent, message });
  };

  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mausteam-bundle-'));

  try {
    const manifestGames: InstalledGamesBundleManifest['games'] = [];

    for (let i = 0; i < games.length; i += 1) {
      const game = games[i];
      if (!fs.existsSync(game.installDir)) {
        throw new Error(`Pasta instalada não encontrada para "${game.name}": ${game.installDir}`);
      }

      const pctBase = 5 + Math.round((i / games.length) * 75);
      emit('archiving', pctBase, `Empacotando jogo ${i + 1}/${games.length}: ${game.name}...`);

      const gameStageDir = path.join(stagingDir, 'games', game.id);
      fs.mkdirSync(gameStageDir, { recursive: true });

      const innerZipPath = path.join(gameStageDir, 'game-build.zip');
      await runTar(['-a', '-cf', innerZipPath, '--exclude=*.log', '-C', game.installDir, '.']);
      const archiveBytes = fs.statSync(innerZipPath).size;

      // Save files & configs
      const saveEntries: BundleSaveEntry[] = [];
      if (includeSaves) {
        const customEnv = options?.customEnvByGameId?.[game.id];
        const env: PathEnv = { ...getDefaultPathEnv(game.installDir), ...customEnv };
        const savesRoot = path.join(gameStageDir, 'saves');

        for (const mapping of game.paths) {
          if (mapping.kind === 'mod') continue; // mods inside installDir are already inside game-build.zip
          const resolved = resolvePathTemplate(mapping.template, env);
          if (!fs.existsSync(resolved)) continue;
          const stats = measurePath(resolved);
          if (stats.filesCount === 0) continue;

          const safeDir = mapping.id.replace(/[^a-zA-Z0-9_-]/g, '_');
          const relTarget = stats.isDirectory ? safeDir : path.join(safeDir, path.basename(resolved));
          copyRecursive(resolved, path.join(savesRoot, relTarget));

          saveEntries.push({
            mappingId: mapping.id,
            label: mapping.label,
            kind: mapping.kind,
            template: mapping.template,
            isDirectory: stats.isDirectory,
            relativeDataPath: relTarget.replace(/\\/g, '/'),
          });
        }

        const modsInfo = listMods(game, customEnv);
        if (modsInfo.exists) {
          const lock = writeModsLockfile(game, modsInfo.mods, customEnv);
          if (lock) {
            fs.writeFileSync(path.join(gameStageDir, 'mods.lock.json'), JSON.stringify(lock, null, 2), 'utf-8');
          }
        }
      }

      manifestGames.push({
        gameId: game.id,
        gameName: game.name,
        executable: game.executable,
        archiveBytes,
        hasSaves: saveEntries.length > 0,
        profile: {
          id: game.id,
          name: game.name,
          subtitle: game.subtitle,
          description: game.description,
          tags: game.tags,
          coverColor: game.coverColor,
          coverUrl: game.coverUrl,
          executable: game.executable,
          launchArgs: game.launchArgs,
          paths: game.paths,
          github: game.github,
          notes: game.notes,
        },
        saveEntries,
      });
    }

    const manifest: InstalledGamesBundleManifest = {
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      machineName: os.hostname(),
      includesSaves: includeSaves,
      games: manifestGames,
    };

    fs.writeFileSync(
      path.join(stagingDir, 'mausteam-games-bundle.json'),
      JSON.stringify(manifest, null, 2),
      'utf-8'
    );

    emit('archiving', 88, 'Finalizando pacote .zip com todos os jogos selecionados...');
    fs.mkdirSync(path.dirname(outputZipPath), { recursive: true });
    if (fs.existsSync(outputZipPath)) {
      fs.unlinkSync(outputZipPath);
    }

    // Store mode avoids re-compressing already compressed inner game-build.zip files
    await runTar(['-a', '-cf', outputZipPath, '--options', 'zip:compression=store', '-C', stagingDir, '.']);

    const totalArchiveBytes = fs.statSync(outputZipPath).size;
    emit(
      'done',
      100,
      `Pacote criado com ${games.length} jogo(s) (${(totalArchiveBytes / 1024 / 1024).toFixed(1)} MB)!`
    );

    return { outputPath: outputZipPath, archiveBytes: totalArchiveBytes, gamesCount: games.length };
  } catch (err) {
    emit('error', 0, (err as Error).message);
    throw err;
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}

export async function previewInstalledGamesZip(zipPath: string): Promise<InstalledGamesBundlePreview> {
  if (!fs.existsSync(zipPath)) {
    throw new Error(`Arquivo não encontrado: ${zipPath}`);
  }
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mausteam-preview-'));
  try {
    await runTar(['-xf', zipPath, '-C', tempDir, 'mausteam-games-bundle.json']);
    const manifestPath = path.join(tempDir, 'mausteam-games-bundle.json');
    if (!fs.existsSync(manifestPath)) {
      throw new Error('ZIP inválido: não é um pacote de jogos instalados do Mausteam.');
    }
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as InstalledGamesBundleManifest;
    return {
      filePath: zipPath,
      createdAt: parsed.createdAt,
      machineName: parsed.machineName,
      includesSaves: parsed.includesSaves,
      games: parsed.games.map((g) => ({
        gameId: g.gameId,
        gameName: g.gameName,
        executable: g.executable,
        archiveBytes: g.archiveBytes,
        hasSaves: g.hasSaves,
      })),
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export function normalizeDirectDownloadUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    // Dropbox share links -> force direct download
    if (parsed.hostname.includes('dropbox.com')) {
      parsed.searchParams.set('dl', '1');
      return parsed.toString();
    }
    // Google Drive /file/d/<ID>/view -> direct uc download endpoint
    if (parsed.hostname === 'drive.google.com') {
      const match = parsed.pathname.match(/\/file\/d\/([^/]+)/);
      if (match?.[1]) {
        return `https://drive.google.com/uc?export=download&confirm=t&id=${match[1]}`;
      }
    }
  } catch {
    // keep raw
  }
  return trimmed;
}

function findExternalExtractor(ext: string): { cmd: string; buildArgs: (archive: string, dest: string) => string[] } | null {
  const unrarCandidates = [
    'C:\\Program Files\\WinRAR\\UnRAR.exe',
    'C:\\Program Files (x86)\\WinRAR\\UnRAR.exe',
  ];
  const sevenZipCandidates = [
    'C:\\Program Files\\7-Zip\\7z.exe',
    'C:\\Program Files (x86)\\7-Zip\\7z.exe',
  ];

  if (ext === '.rar') {
    for (const p of unrarCandidates) {
      if (fs.existsSync(p)) {
        return {
          cmd: p,
          buildArgs: (archive, dest) => ['x', '-y', '-o+', archive, `${dest}${path.sep}`],
        };
      }
    }
  }

  for (const p of sevenZipCandidates) {
    if (fs.existsSync(p)) {
      return {
        cmd: p,
        buildArgs: (archive, dest) => ['x', '-y', `-o${dest}`, archive],
      };
    }
  }

  return null;
}

function runCommandProcess(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => reject(new Error(`Erro ao executar ${path.basename(cmd)}: ${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(cmd)} falhou (código ${code}): ${stderr.trim() || 'erro desconhecido'}`));
    });
  });
}

/**
 * Extracts a large local .zip / .rar / .7z game backup (e.g. 9 GB Unleashed Recompiled)
 * in streaming mode without loading the archive into RAM, unwrapping nested single wrapper folders.
 */
export async function extractLocalGameArchive(
  zipPath: string,
  targetInstallDir: string,
  gameName: string,
  onProgress?: (event: InstallProgressEvent) => void
): Promise<{ installDir: string }> {
  if (!fs.existsSync(zipPath)) {
    throw new Error(`Arquivo não encontrado: ${zipPath}`);
  }

  const taskId = `local-zip-${Date.now()}`;
  const emit = (stage: InstallProgressEvent['stage'], percent: number, message: string) => {
    onProgress?.({ taskId, gameName, stage, percent, message });
  };

  const parentDir = path.dirname(targetInstallDir);
  fs.mkdirSync(parentDir, { recursive: true });
  const tempExtractDir = fs.mkdtempSync(path.join(parentDir, '.mausteam-extract-'));

  try {
    const ext = path.extname(zipPath).toLowerCase();
    emit('extracting', 15, `Extraindo ${path.basename(zipPath)} (modo streaming)...`);

    if (ext === '.rar' || ext === '.7z') {
      const extractor = findExternalExtractor(ext);
      if (extractor) {
        await runCommandProcess(extractor.cmd, extractor.buildArgs(zipPath, tempExtractDir));
      } else {
        try {
          await runTar(['-xf', zipPath, '-C', tempExtractDir]);
        } catch {
          throw new Error(
            `Não foi possível extrair "${path.basename(zipPath)}" automaticamente. Instale o WinRAR ou 7-Zip (ou converta o backup para .zip).`
          );
        }
      }
    } else {
      await runTar(['-xf', zipPath, '-C', tempExtractDir]);
    }

    // Unwrap nested single top-level directories (e.g. SONIC UNLEASHED PC/SONIC UNLEASHED PC/)
    let sourceRoot = tempExtractDir;
    for (let depth = 0; depth < 3; depth += 1) {
      const entries = fs
        .readdirSync(sourceRoot, { withFileTypes: true })
        .filter((e) => e.name !== '__MACOSX');
      if (entries.length === 1 && entries[0].isDirectory()) {
        sourceRoot = path.join(sourceRoot, entries[0].name);
      } else {
        break;
      }
    }

    emit('extracting', 85, `Movendo arquivos extraídos para ${targetInstallDir}...`);
    fs.mkdirSync(targetInstallDir, { recursive: true });
    for (const item of fs.readdirSync(sourceRoot, { withFileTypes: true })) {
      const srcItem = path.join(sourceRoot, item.name);
      const destItem = path.join(targetInstallDir, item.name);
      try {
        if (fs.existsSync(destItem)) {
          fs.rmSync(destItem, { recursive: true, force: true });
        }
        fs.renameSync(srcItem, destItem);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
          copyRecursive(srcItem, destItem);
        } else {
          throw err;
        }
      }
    }

    emit('done', 100, `${gameName} extraído com sucesso em ${targetInstallDir}!`);
    return { installDir: targetInstallDir };
  } catch (err) {
    emit('error', 0, (err as Error).message);
    throw err;
  } finally {
    fs.rmSync(tempExtractDir, { recursive: true, force: true });
  }
}

/**
 * Streams a large game backup .zip from an external URL directly to disk (safe for 9GB+ files),
 * verifies it's not an HTML interstitial page (like MEGA/Google Drive virus warning),
 * and extracts it via streaming tar.exe into targetInstallDir.
 */
export async function downloadAndExtractBackupUrl(
  rawUrl: string,
  targetInstallDir: string,
  gameName: string,
  onProgress?: (event: InstallProgressEvent) => void
): Promise<{ installDir: string }> {
  const downloadUrl = normalizeDirectDownloadUrl(rawUrl);
  const taskId = `url-backup-${Date.now()}`;
  const emit = (stage: InstallProgressEvent['stage'], percent: number, message: string) => {
    onProgress?.({ taskId, gameName, stage, percent, message });
  };

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mausteam-url-'));
  const tempZipPath = path.join(tempDir, 'backup-download.zip');

  try {
    emit('fetching', 3, `Conectando ao link de backup...`);
    const response = await fetch(downloadUrl, {
      redirect: 'follow',
      headers: { 'User-Agent': 'Mausteam-Hub/0.1.0' },
    });

    if (!response.ok || !response.body) {
      throw new Error(`Falha ao baixar do link (${response.status} ${response.statusText}).`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      throw new Error(
        'Este link retornou uma página HTML (comum em Google Drive para arquivos grandes, MEGA ou MediaFire). Clique em "Abrir Link" para baixar pelo navegador e depois use "Instalar de .zip Local".'
      );
    }

    const totalBytes = Number(response.headers.get('content-length')) || 0;
    const reader = response.body.getReader();
    const writer = fs.createWriteStream(tempZipPath);

    let received = 0;
    let lastEmitAt = 0;
    let firstChunkChecked = false;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        if (!firstChunkChecked) {
          firstChunkChecked = true;
          const head = Buffer.from(value.slice(0, 64)).toString('utf-8').trim().toLowerCase();
          if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
            writer.destroy();
            throw new Error(
              'O servidor retornou uma página HTML em vez do arquivo .zip. Use "Abrir Link" para baixar no navegador e depois "Instalar de .zip Local".'
            );
          }
        }

        if (!writer.write(value)) {
          await new Promise<void>((resolve) => writer.once('drain', () => resolve()));
        }
        received += value.byteLength;

        const now = Date.now();
        if (now - lastEmitAt > 400) {
          lastEmitAt = now;
          const mbDone = (received / 1024 / 1024).toFixed(1);
          const pct = totalBytes > 0 ? Math.min(72, 5 + Math.round((received / totalBytes) * 67)) : 35;
          const totalLabel = totalBytes > 0 ? ` / ${(totalBytes / 1024 / 1024).toFixed(0)} MB` : '';
          emit('downloading', pct, `Baixando backup (${mbDone} MB${totalLabel})...`);
        }
      }
    }

    await new Promise<void>((resolve, reject) => {
      writer.on('finish', () => resolve());
      writer.on('error', reject);
      writer.end();
    });

    emit('extracting', 75, 'Download concluído! Extraindo arquivos do jogo (ZIP64)...');
    const result = await extractLocalGameArchive(tempZipPath, targetInstallDir, gameName, (ev) => {
      if (ev.stage === 'extracting') {
        emit('extracting', Math.max(76, ev.percent), ev.message);
      }
    });

    emit('done', 100, `${gameName} baixado e instalado com sucesso!`);
    return result;
  } catch (err) {
    emit('error', 0, (err as Error).message);
    throw err;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export async function importInstalledGamesZip(
  zipPath: string,
  settings: AppSettings,
  options?: {
    targetBaseDir?: string;
    restoreSaves?: boolean;
    customEnv?: Partial<PathEnv>;
    onProgress?: (event: InstallProgressEvent) => void;
  }
): Promise<{ games: GameEntry[]; restoredSaveEntries: number }> {
  const targetBaseDir = options?.targetBaseDir || settings.defaultInstallDir;
  const restoreSaves = options?.restoreSaves !== false;
  const taskId = `installed-zip-import-${Date.now()}`;
  const emit = (stage: InstallProgressEvent['stage'], percent: number, message: string) => {
    options?.onProgress?.({ taskId, gameName: 'Importar Jogos Instalados', stage, percent, message });
  };

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mausteam-bundle-in-'));

  try {
    emit('extracting', 15, 'Extraindo pacote de jogos instalados...');
    await runTar(['-xf', zipPath, '-C', tempDir]);

    const manifestPath = path.join(tempDir, 'mausteam-games-bundle.json');
    if (!fs.existsSync(manifestPath)) {
      throw new Error('Arquivo inválido: não contém mausteam-games-bundle.json.');
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as InstalledGamesBundleManifest;
    const importedGames: GameEntry[] = [];
    let restoredSaveEntries = 0;

    for (let i = 0; i < manifest.games.length; i += 1) {
      const item = manifest.games[i];
      const pct = 25 + Math.round((i / Math.max(1, manifest.games.length)) * 70);
      emit('extracting', pct, `Instalando ${item.gameName} (${i + 1}/${manifest.games.length})...`);

      const safeFolder = item.gameName.replace(/[<>:"/\\|?*]/g, '').trim() || item.gameId;
      const destDir = path.join(targetBaseDir, safeFolder);
      fs.mkdirSync(destDir, { recursive: true });

      const innerZip = path.join(tempDir, 'games', item.gameId, 'game-build.zip');
      if (fs.existsSync(innerZip)) {
        await runTar(['-xf', innerZip, '-C', destDir]);
      }

      const scanned = scanGameDirectory(destDir);
      const profile = item.profile || {};
      const game: GameEntry = {
        id: item.gameId,
        name: profile.name || item.gameName,
        subtitle: profile.subtitle || 'Importado via ZIP de Jogos',
        description: profile.description,
        tags: profile.tags || ['Fan Port'],
        coverColor:
          profile.coverColor || 'linear-gradient(135deg, #4c1d95 0%, #7c3aed 45%, #06b6d4 100%)',
        coverUrl: profile.coverUrl,
        installDir: destDir,
        executable: profile.executable || item.executable || scanned.executables[0] || '',
        launchArgs: profile.launchArgs,
        paths: profile.paths && profile.paths.length > 0 ? profile.paths : scanned.suggestedPaths,
        github: profile.github,
        playtimeSeconds: 0,
        createdAt: new Date().toISOString(),
        notes: profile.notes,
      };

      if (restoreSaves && item.saveEntries.length > 0) {
        const savesRoot = path.join(tempDir, 'games', item.gameId, 'saves');
        const env: PathEnv = { ...getDefaultPathEnv(destDir), ...options?.customEnv };

        for (const entry of item.saveEntries) {
          const srcPath = path.join(savesRoot, entry.relativeDataPath);
          if (!fs.existsSync(srcPath)) continue;
          const destPath = resolvePathTemplate(entry.template, env);
          if (entry.isDirectory) {
            fs.mkdirSync(destPath, { recursive: true });
            copyRecursive(srcPath, destPath);
          } else {
            fs.mkdirSync(path.dirname(destPath), { recursive: true });
            fs.copyFileSync(srcPath, destPath);
          }
          restoredSaveEntries += 1;
        }
      }

      importedGames.push(game);
    }

    emit('done', 100, `${importedGames.length} jogo(s) instalado(s) e configurado(s)!`);
    return { games: importedGames, restoredSaveEntries };
  } catch (err) {
    emit('error', 0, (err as Error).message);
    throw err;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
