import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AppUpdateInfo,
  CatalogManifest,
  CoverSearchResult,
  InstallProgressEvent,
} from '../../shared/types';
import { fetchLatestGitHubRelease, pickRecommendedWindowsAsset } from './github';
import { loadCatalogManifests } from './store';

function compareSemver(a: string, b: string): number {
  const clean = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = clean(a);
  const pb = clean(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Fetches the remote community catalog from GitHub (with local cache & bundled fallback).
 */
export async function fetchRemoteCatalog(params: {
  catalogUrl?: string;
  cacheFilePath: string;
  bundledCatalogPath: string;
  forceRefresh?: boolean;
}): Promise<{ manifests: CatalogManifest[]; source: 'remote' | 'cache' | 'bundled' }> {
  const { catalogUrl, cacheFilePath, bundledCatalogPath } = params;

  if (catalogUrl && /^https?:\/\//i.test(catalogUrl.trim())) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);
      const res = await fetch(catalogUrl.trim(), {
        headers: { 'User-Agent': 'MauSteam-Hub' },
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (res.ok) {
        const parsed = (await res.json()) as CatalogManifest[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          fs.mkdirSync(path.dirname(cacheFilePath), { recursive: true });
          fs.writeFileSync(cacheFilePath, JSON.stringify(parsed, null, 2), 'utf-8');
          return { manifests: parsed, source: 'remote' };
        }
      }
    } catch {
      // fall through to cache/bundled
    }
  }

  if (fs.existsSync(cacheFilePath)) {
    const cached = loadCatalogManifests(cacheFilePath);
    if (cached.length > 0) {
      return { manifests: cached, source: 'cache' };
    }
  }

  return { manifests: loadCatalogManifests(bundledCatalogPath), source: 'bundled' };
}

/**
 * Checks GitHub Releases of MauSteam itself for a newer version.
 * Returns `hasUpdate: false` cleanly if no release has been published yet (404).
 */
export async function checkAppUpdate(repo: string, currentVersion: string): Promise<AppUpdateInfo> {
  const cleanedRepo = repo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
  try {
    const release = await fetchLatestGitHubRelease(cleanedRepo);
    const hasUpdate = compareSemver(release.tagName, currentVersion) > 0;
    const setupAsset =
      release.assets.find((a) => /setup.*\.exe$/i.test(a.name)) ||
      release.assets.find((a) => /portable.*\.exe$/i.test(a.name)) ||
      pickRecommendedWindowsAsset(release.assets);

    return {
      currentVersion,
      latestVersion: release.tagName,
      hasUpdate,
      releaseUrl: release.htmlUrl,
      downloadUrl: setupAsset?.downloadUrl,
      assetName: setupAsset?.name,
      notes: release.body,
    };
  } catch (err) {
    const msg = (err as Error).message || '';
    if (msg.includes('Nenhuma release encontrada') || msg.includes('404')) {
      return {
        currentVersion,
        latestVersion: currentVersion,
        hasUpdate: false,
        releaseUrl: `https://github.com/${cleanedRepo}/releases`,
      };
    }
    throw err;
  }
}

export async function downloadFileStreaming(
  url: string,
  destPath: string,
  taskLabel: string,
  onProgress?: (event: InstallProgressEvent) => void
): Promise<string> {
  const taskId = `dl-${Date.now()}`;
  const emit = (stage: InstallProgressEvent['stage'], percent: number, message: string) => {
    onProgress?.({ taskId, gameName: taskLabel, stage, percent, message });
  };

  emit('downloading', 5, `Baixando ${path.basename(destPath)}...`);
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'MauSteam-Hub' },
  });
  if (!res.ok || !res.body) {
    throw new Error(`Erro ao baixar (${res.status} ${res.statusText}).`);
  }

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const totalBytes = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const writer = fs.createWriteStream(destPath);

  let received = 0;
  let lastEmit = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      if (!writer.write(value)) {
        await new Promise<void>((resolve) => writer.once('drain', () => resolve()));
      }
      received += value.byteLength;
      const now = Date.now();
      if (now - lastEmit > 350) {
        lastEmit = now;
        const pct = totalBytes > 0 ? Math.min(95, 5 + Math.round((received / totalBytes) * 90)) : 50;
        const mb = (received / 1024 / 1024).toFixed(1);
        emit('downloading', pct, `Baixando ${path.basename(destPath)} (${mb} MB)...`);
      }
    }
  }

  await new Promise<void>((resolve, reject) => {
    writer.on('finish', () => resolve());
    writer.on('error', reject);
    writer.end();
  });

  emit('done', 100, `Download concluído: ${path.basename(destPath)}`);
  return destPath;
}

/**
 * Searches online cover art using SteamGridDB (if API key provided) + Steam Store public API (no key needed!).
 */
export async function searchOnlineCovers(
  query: string,
  steamGridDbApiKey?: string
): Promise<CoverSearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  const results: CoverSearchResult[] = [];

  // 1. Optional SteamGridDB API v2 (great for fan games & custom artwork!)
  if (steamGridDbApiKey && steamGridDbApiKey.trim()) {
    try {
      const headers = {
        Authorization: `Bearer ${steamGridDbApiKey.trim()}`,
        'User-Agent': 'MauSteam-Hub',
      };
      const searchRes = await fetch(
        `https://www.steamgriddb.com/api/v2/search/autocomplete/${encodeURIComponent(q)}`,
        { headers }
      );
      if (searchRes.ok) {
        const json = (await searchRes.json()) as {
          data?: Array<{ id: number; name: string }>;
        };
        const topGames = (json.data || []).slice(0, 3);
        for (const g of topGames) {
          const heroRes = await fetch(
            `https://www.steamgriddb.com/api/v2/heroes/game/${g.id}?limit=4`,
            { headers }
          );
          if (heroRes.ok) {
            const heroJson = (await heroRes.json()) as {
              data?: Array<{ id: number; url: string; thumb: string }>;
            };
            for (const h of (heroJson.data || []).slice(0, 4)) {
              results.push({
                id: `sgdb-hero-${h.id}`,
                title: `${g.name} (Hero)`,
                imageUrl: h.url,
                thumbUrl: h.thumb || h.url,
                source: 'steamgriddb',
              });
            }
          }
          const gridRes = await fetch(
            `https://www.steamgriddb.com/api/v2/grids/game/${g.id}?limit=3`,
            { headers }
          );
          if (gridRes.ok) {
            const gridJson = (await gridRes.json()) as {
              data?: Array<{ id: number; url: string; thumb: string }>;
            };
            for (const gr of (gridJson.data || []).slice(0, 3)) {
              results.push({
                id: `sgdb-grid-${gr.id}`,
                title: `${g.name} (Capa)`,
                imageUrl: gr.url,
                thumbUrl: gr.thumb || gr.url,
                source: 'steamgriddb',
              });
            }
          }
        }
      }
    } catch {
      // ignore SteamGridDB error and fall back to Steam Store
    }
  }

  // 2. Steam Store Public Search API (zero API key required!)
  try {
    const steamRes = await fetch(
      `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(q)}&l=portuguese&cc=BR`,
      { headers: { 'User-Agent': 'MauSteam-Hub' } }
    );
    if (steamRes.ok) {
      const json = (await steamRes.json()) as {
        items?: Array<{ id: number; name: string; tiny_image?: string }>;
      };
      for (const item of (json.items || []).slice(0, 8)) {
        const headerUrl = `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${item.id}/header.jpg`;
        results.push({
          id: `steam-${item.id}`,
          title: item.name,
          imageUrl: headerUrl,
          thumbUrl: item.tiny_image || headerUrl,
          source: 'steam',
        });
      }
    }
  } catch {
    // ignore network errors
  }

  return results;
}

export async function downloadRemoteCoverToTemp(imageUrl: string): Promise<string> {
  const res = await fetch(imageUrl, {
    redirect: 'follow',
    headers: { 'User-Agent': 'MauSteam-Hub' },
  });
  if (!res.ok) {
    throw new Error(`Não foi possível baixar a capa (${res.status}).`);
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  let ext = '.jpg';
  if (ct.includes('png')) ext = '.png';
  else if (ct.includes('webp')) ext = '.webp';
  else if (ct.includes('gif')) ext = '.gif';

  const buf = Buffer.from(await res.arrayBuffer());
  const tmpFile = path.join(os.tmpdir(), `mausteam-cover-${Date.now()}${ext}`);
  fs.writeFileSync(tmpFile, buf);
  return tmpFile;
}
