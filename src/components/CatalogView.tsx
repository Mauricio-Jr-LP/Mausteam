import React, { useState } from 'react';
import { Download, FolderPlus, GitBranch, RefreshCw, Search, Sparkles } from 'lucide-react';
import type { AppSettings, CatalogManifest, GameEntry, GitHubReleaseInfo } from '../../shared/types';
import { formatBytes, slugify } from '../utils/format';

interface CatalogViewProps {
  catalog: CatalogManifest[];
  installedGameIds: Set<string>;
  settings: AppSettings;
  onInstallComplete: (game: GameEntry) => Promise<void>;
  onLinkLocalFromTemplate: (template: Partial<GameEntry>) => void;
  onRefreshCatalog: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

export const CatalogView: React.FC<CatalogViewProps> = ({
  catalog,
  installedGameIds,
  settings,
  onInstallComplete,
  onLinkLocalFromTemplate,
  onRefreshCatalog,
  onNotify,
}) => {
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);
  const [customRepo, setCustomRepo] = useState('');
  const [customRelease, setCustomRelease] = useState<GitHubReleaseInfo | null>(null);
  const [customAsset, setCustomAsset] = useState('');
  const [customName, setCustomName] = useState('');
  const [loadingRepo, setLoadingRepo] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);

  const handleInstallManifest = async (item: CatalogManifest) => {
    if (!item.githubRepo) return;
    setInstallingId(item.id);
    try {
      const targetDir = `${settings.defaultInstallDir.replace(/[\\/]+$/, '')}\\${item.defaultFolderName}`;
      const res = await window.mausteam.installFromGitHub({
        id: item.id,
        name: item.name,
        subtitle: item.subtitle,
        description: item.description,
        tags: item.tags,
        coverColor: item.coverColor,
        repo: item.githubRepo,
        assetPattern: item.assetPattern,
        installDir: targetDir,
        defaultExecutable: item.defaultExecutable,
        paths: item.paths,
        notes: item.setupNotes,
      });
      await onInstallComplete(res.game);
      onNotify('success', `${item.name} (${res.release.tagName}) instalado em ${res.game.installDir}!`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setInstallingId(null);
    }
  };

  const handleLookupCustomRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customRepo.trim()) return;
    setLoadingRepo(true);
    try {
      const info = await window.mausteam.fetchGitHubRelease(customRepo);
      setCustomRelease(info);
      const repoName = info.repo.split('/')[1] || info.repo;
      setCustomName(repoName);
      const zip = info.assets.find((a) => a.name.toLowerCase().endsWith('.zip'));
      setCustomAsset(zip?.name || info.assets[0]?.name || '');
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setLoadingRepo(false);
    }
  };

  const handleInstallCustomRepo = async () => {
    if (!customRelease) return;
    const gameName = customName.trim() || customRelease.repo.split('/')[1];
    const id = slugify(gameName);
    setInstallingId('custom');
    try {
      const targetDir = `${settings.defaultInstallDir.replace(/[\\/]+$/, '')}\\${gameName}`;
      const res = await window.mausteam.installFromGitHub({
        id,
        name: gameName,
        subtitle: `GitHub (${customRelease.repo})`,
        repo: customRelease.repo,
        assetName: customAsset || undefined,
        installDir: targetDir,
      });
      await onInstallComplete(res.game);
      setCustomRelease(null);
      setCustomRepo('');
      onNotify('success', `${gameName} instalado via GitHub Releases!`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setInstallingId(null);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Catálogo & Instalador GitHub</h1>
          <p className="page-subtitle">
            Instale PC ports diretamente das GitHub Releases ou vincule uma pasta local com caminhos de save e mods já configurados (catálogo atualizado online pelo GitHub).
          </p>
        </div>
        <button
          className="btn"
          disabled={refreshingCatalog}
          onClick={async () => {
            setRefreshingCatalog(true);
            try {
              await onRefreshCatalog();
              onNotify('success', 'Catálogo atualizado a partir do GitHub!');
            } catch (err) {
              onNotify('error', (err as Error).message);
            } finally {
              setRefreshingCatalog(false);
            }
          }}
        >
          <RefreshCw size={15} /> {refreshingCatalog ? 'Atualizando...' : 'Atualizar Catálogo Online'}
        </button>
      </div>

      {/* Custom GitHub Repo Installer */}
      <div className="panel" style={{ marginBottom: 24 }}>
        <div className="panel-header">
          <h3 className="panel-title">
            <GitBranch size={16} /> Instalar de qualquer repositório GitHub
          </h3>
        </div>
        <form onSubmit={handleLookupCustomRepo} style={{ display: 'flex', gap: 10 }}>
          <input
            className="input"
            value={customRepo}
            onChange={(e) => setCustomRepo(e.target.value)}
            placeholder="Ex.: hedge-dev/UnleashedRecomp ou https://github.com/dono/repo"
          />
          <button className="btn btn-primary" type="submit" disabled={loadingRepo}>
            <Search size={15} /> {loadingRepo ? 'Buscando...' : 'Buscar Release'}
          </button>
        </form>

        {customRelease && (
          <div
            style={{
              marginTop: 14,
              padding: 14,
              borderRadius: 12,
              background: 'rgba(11, 15, 23, 0.55)',
              border: '1px solid var(--border)',
              display: 'grid',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <strong>{customRelease.repo}</strong>{' '}
                <span className="tag tag-accent">{customRelease.tagName}</span>
              </div>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Pasta destino: <span className="mono">{settings.defaultInstallDir}\{customName}</span>
              </span>
            </div>

            <div className="form-row-2">
              <div>
                <label className="field-label">Nome na Biblioteca</label>
                <input className="input" value={customName} onChange={(e) => setCustomName(e.target.value)} />
              </div>
              <div>
                <label className="field-label">Arquivo da Release (.zip)</label>
                <select className="select" value={customAsset} onChange={(e) => setCustomAsset(e.target.value)}>
                  {customRelease.assets.map((a) => (
                    <option key={a.name} value={a.name}>
                      {a.name} ({formatBytes(a.size)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <button
                className="btn btn-primary"
                disabled={installingId !== null || !customAsset}
                onClick={handleInstallCustomRepo}
              >
                <Download size={15} />{' '}
                {installingId === 'custom' ? 'Instalando...' : 'Baixar e Instalar no Hub'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Curated Fan Ports Catalog */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
        <Sparkles size={16} color="#60a5fa" />
        <h2 style={{ fontSize: 16, fontWeight: 700 }}>Perfis Prontos de Fan Ports</h2>
      </div>

      <div className="games-grid">
        {catalog.map((item) => {
          const isInstalled = installedGameIds.has(item.id);
          const isBusy = installingId === item.id;
          return (
            <div key={item.id} className="game-card" style={{ cursor: 'default' }}>
              <div className="game-card-cover" style={{ background: item.coverColor }}>
                <div className="tags-row">
                  {item.tags.map((t) => (
                    <span key={t} className="tag" style={{ background: 'rgba(15,23,42,0.6)', color: 'white' }}>
                      {t}
                    </span>
                  ))}
                </div>
                <div className="game-card-title">{item.name}</div>
              </div>

              <div className="game-card-body">
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', flex: 1 }}>
                  <div style={{ color: 'var(--text-primary)', fontWeight: 600, marginBottom: 4 }}>
                    {item.subtitle}
                  </div>
                  {item.description}
                </div>

                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  {item.paths.length} caminho(s) de save/config/mod pré-mapeados
                </div>

                <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                  {item.githubRepo && (
                    <button
                      className="btn btn-primary btn-sm"
                      style={{ flex: 1 }}
                      disabled={installingId !== null}
                      onClick={() => handleInstallManifest(item)}
                    >
                      <Download size={14} />
                      {isBusy ? 'Instalando...' : isInstalled ? 'Reinstalar / Atualizar' : 'Instalar (GitHub)'}
                    </button>
                  )}
                  <button
                    className="btn btn-sm"
                    style={{ flex: item.githubRepo ? undefined : 1 }}
                    onClick={() =>
                      onLinkLocalFromTemplate({
                        id: item.id,
                        name: item.name,
                        subtitle: item.subtitle,
                        description: item.description,
                        tags: item.tags,
                        coverColor: item.coverColor,
                        managementMode: item.managementMode,
                        executable: item.defaultExecutable || '',
                        processName: item.defaultProcessName,
                        paths: item.paths,
                        github: item.githubRepo
                          ? { repo: item.githubRepo, assetPattern: item.assetPattern }
                          : undefined,
                        gameBananaGameId: item.gameBananaGameId,
                        notes: item.setupNotes,
                      })
                    }
                  >
                    <FolderPlus size={14} />{' '}
                    {item.managementMode === 'sync-only' ? 'Configurar Backup & Mods' : 'Vincular Local'}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
