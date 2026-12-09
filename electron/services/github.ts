import AdmZip from 'adm-zip';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AppSettings,
  GameEntry,
  GitHubReleaseAsset,
  GitHubReleaseInfo,
  InstallProgressEvent,
} from '../../shared/types';
import { getDefaultPathEnv, resolvePathTemplate, scanGameDirectory } from './paths';
import { createSnapshot } from './vault';

interface GitHubApiRelease {
  tag_name: string;
  name?: string;
  published_at: string;
  html_url: string;
  body?: string;
  assets?: Array<{
    name: string;
    size: number;
    browser_download_url: string;
  }>;
}

export async function fetchLatestGitHubRelease(repo: string): Promise<GitHubReleaseInfo> {
  const cleaned = repo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
  const parts = cleaned.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error('Formato de repositório inválido. Use "dono/repositorio" (ex.: hedge-dev/UnleashedRecomp).');
  }

  const url = `https://api.github.com/repos/${parts[0]}/${parts[1]}/releases/latest`;
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Mausteam-Hub/0.1.0',
    },
  });

  if (!response.ok) {
    if (response.status === 404) {
      throw new Error(`Nenhuma release encontrada para "${cleaned}".`);
    }
    throw new Error(`Erro na API do GitHub (${response.status}): ${response.statusText}`);
  }

  const data = (await response.json()) as GitHubApiRelease;
  const assets: GitHubReleaseAsset[] = (data.assets || []).map((a) => ({
    name: a.name,
    size: a.size,
    downloadUrl: a.browser_download_url,
  }));

  return {
    repo: cleaned,
    tagName: data.tag_name,
    name: data.name || data.tag_name,
    publishedAt: data.published_at,
    htmlUrl: data.html_url,
    body: data.body || '',
    assets,
  };
}

export function pickRecommendedWindowsAsset(
  assets: GitHubReleaseAsset[],
  assetPattern?: string
): GitHubReleaseAsset | undefined {
  const zipAssets = assets.filter((a) => a.name.toLowerCase().endsWith('.zip'));
  const pool = zipAssets.length > 0 ? zipAssets : assets;

  if (assetPattern) {
    try {
      const rx = new RegExp(assetPattern, 'i');
      const matched = pool.find((a) => rx.test(a.name));
      if (matched) return matched;
    } catch {
      // ignore invalid regex
    }
  }

  const winPreferred = pool.find((a) => /(win64|windows|win-x64|win32|mingw)/i.test(a.name));
  if (winPreferred) return winPreferred;

  return zipAssets[0] || assets[0];
}

function copyMerged(src: string, dest: string, protectedAbsolutePaths: Set<string>): void {
  const normalizedDest = path.normalize(dest).toLowerCase();
  if (protectedAbsolutePaths.has(normalizedDest) && fs.existsSync(dest)) {
    // Preserve user saves/configs/mods when updating in place
    return;
  }

  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const item of fs.readdirSync(src, { withFileTypes: true })) {
      copyMerged(path.join(src, item.name), path.join(dest, item.name), protectedAbsolutePaths);
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

export async function downloadAndExtractGitHubAsset(params: {
  taskId: string;
  gameName: string;
  asset: GitHubReleaseAsset;
  installDir: string;
  existingGame?: GameEntry;
  settings: AppSettings;
  onProgress: (event: InstallProgressEvent) => void;
}): Promise<{ installDir: string; detectedExecutables: string[] }> {
  const { taskId, gameName, asset, installDir, existingGame, settings, onProgress } = params;

  if (!asset.name.toLowerCase().endsWith('.zip')) {
    throw new Error(
      `O arquivo "${asset.name}" não é um .zip. No MVP atual, a extração automática suporta pacotes .zip.`
    );
  }

  // Safety backup before updating an existing game
  if (existingGame && existingGame.paths.length > 0) {
    onProgress({
      taskId,
      gameName,
      stage: 'backing-up',
      percent: 5,
      message: 'Criando backup de segurança dos saves e configs antes de atualizar...',
    });
    createSnapshot(existingGame, settings, 'pre-update', {
      note: `Backup automático antes de atualizar para ${asset.name}`,
    });
  }

  onProgress({
    taskId,
    gameName,
    stage: 'downloading',
    percent: 10,
    message: `Baixando ${asset.name}...`,
  });

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mausteam-gh-'));
  const zipPath = path.join(tempDir, asset.name);
  const extractDir = path.join(tempDir, 'extracted');

  try {
    const response = await fetch(asset.downloadUrl, {
      headers: { 'User-Agent': 'Mausteam-Hub/0.1.0' },
    });

    if (!response.ok || !response.body) {
      throw new Error(`Falha ao baixar arquivo (${response.status}).`);
    }

    const totalBytes = Number(response.headers.get('content-length')) || asset.size || 0;
    const reader = response.body.getReader();
    const fileStream = fs.createWriteStream(zipPath);

    let received = 0;
    let lastPercent = 10;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        fileStream.write(value);
        received += value.byteLength;
        if (totalBytes > 0) {
          const pct = Math.min(75, 10 + Math.round((received / totalBytes) * 65));
          if (pct !== lastPercent) {
            lastPercent = pct;
            const mbDone = (received / 1024 / 1024).toFixed(1);
            const mbTotal = (totalBytes / 1024 / 1024).toFixed(1);
            onProgress({
              taskId,
              gameName,
              stage: 'downloading',
              percent: pct,
              message: `Baixando ${asset.name} (${mbDone} MB / ${mbTotal} MB)...`,
            });
          }
        }
      }
    }

    await new Promise<void>((resolve, reject) => {
      fileStream.on('finish', () => resolve());
      fileStream.on('error', reject);
      fileStream.end();
    });

    onProgress({
      taskId,
      gameName,
      stage: 'extracting',
      percent: 82,
      message: 'Extraindo arquivos (preservando saves, configs e mods)...',
    });

    fs.mkdirSync(extractDir, { recursive: true });
    const zip = new AdmZip(zipPath);
    zip.extractAllTo(extractDir, true);

    // Unwrap single top-level directory if zip contains a wrapper folder
    const topEntries = fs.readdirSync(extractDir, { withFileTypes: true });
    let sourceRoot = extractDir;
    if (topEntries.length === 1 && topEntries[0].isDirectory()) {
      sourceRoot = path.join(extractDir, topEntries[0].name);
    }

    // Build set of protected paths inside installDir
    const protectedPaths = new Set<string>();
    if (existingGame) {
      const env = getDefaultPathEnv(installDir);
      for (const mapping of existingGame.paths) {
        const resolved = resolvePathTemplate(mapping.template, env);
        protectedPaths.add(path.normalize(resolved).toLowerCase());
      }
    }

    fs.mkdirSync(installDir, { recursive: true });
    copyMerged(sourceRoot, installDir, protectedPaths);

    const scan = scanGameDirectory(installDir);

    onProgress({
      taskId,
      gameName,
      stage: 'done',
      percent: 100,
      message: 'Instalação concluída com sucesso!',
    });

    return {
      installDir,
      detectedExecutables: scan.executables,
    };
  } catch (err) {
    onProgress({
      taskId,
      gameName,
      stage: 'error',
      percent: 0,
      message: (err as Error).message,
    });
    throw err;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
