import React, { useCallback, useEffect, useState } from 'react';
import { Cloud, Download, ExternalLink, FolderOpen, HardDrive, RefreshCw, Save, Sparkles } from 'lucide-react';
import type { AppSettings, AppUpdateInfo, StorageInfo } from '../../shared/types';
import { formatDateTime } from '../utils/format';

interface SettingsViewProps {
  settings: AppSettings;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRefreshState: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onSaveSettings,
  onRefreshState,
  onNotify,
}) => {
  const [vaultDir, setVaultDir] = useState(settings.vaultDir);
  const [defaultInstallDir, setDefaultInstallDir] = useState(settings.defaultInstallDir);
  const [autoBackupOnExit, setAutoBackupOnExit] = useState(settings.autoBackupOnExit);
  const [autoRestoreOnLaunch, setAutoRestoreOnLaunch] = useState(settings.autoRestoreOnLaunch);
  const [maxSnapshotsPerGame, setMaxSnapshotsPerGame] = useState(settings.maxSnapshotsPerGame);
  const [includeModsInSnapshot, setIncludeModsInSnapshot] = useState(settings.includeModsInSnapshot);
  const [minimizeToTray, setMinimizeToTray] = useState(settings.minimizeToTray ?? true);
  const [startWithWindows, setStartWithWindows] = useState(settings.startWithWindows ?? false);
  const [catalogUrl, setCatalogUrl] = useState(
    settings.catalogUrl || 'https://raw.githubusercontent.com/Mauricio-Jr-LP/Mausteam/main/catalog/manifests.json'
  );
  const [steamGridDbApiKey, setSteamGridDbApiKey] = useState(settings.steamGridDbApiKey || '');
  const [saving, setSaving] = useState(false);
  const [syncingMeta, setSyncingMeta] = useState(false);
  const [storageInfo, setStorageInfo] = useState<StorageInfo | null>(null);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);

  const loadStorageInfo = useCallback(async () => {
    try {
      const info = await window.mausteam.getStorageInfo();
      setStorageInfo(info);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    setVaultDir(settings.vaultDir);
    setDefaultInstallDir(settings.defaultInstallDir);
    setAutoBackupOnExit(settings.autoBackupOnExit);
    setAutoRestoreOnLaunch(settings.autoRestoreOnLaunch);
    setMaxSnapshotsPerGame(settings.maxSnapshotsPerGame);
    setIncludeModsInSnapshot(settings.includeModsInSnapshot);
    setMinimizeToTray(settings.minimizeToTray ?? true);
    setStartWithWindows(settings.startWithWindows ?? false);
    setCatalogUrl(
      settings.catalogUrl || 'https://raw.githubusercontent.com/Mauricio-Jr-LP/Mausteam/main/catalog/manifests.json'
    );
    setSteamGridDbApiKey(settings.steamGridDbApiKey || '');
    loadStorageInfo();
  }, [settings, loadStorageInfo]);

  const pickVault = async () => {
    const dir = await window.mausteam.pickDirectory(vaultDir);
    if (dir) setVaultDir(dir);
  };

  const pickInstallDir = async () => {
    const dir = await window.mausteam.pickDirectory(defaultInstallDir);
    if (dir) setDefaultInstallDir(dir);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveSettings({
        vaultDir: vaultDir.trim(),
        defaultInstallDir: defaultInstallDir.trim(),
        autoBackupOnExit,
        autoRestoreOnLaunch,
        maxSnapshotsPerGame: Math.max(1, Math.min(50, Number(maxSnapshotsPerGame) || 10)),
        includeModsInSnapshot,
        minimizeToTray,
        startWithWindows,
        catalogUrl: catalogUrl.trim() || undefined,
        steamGridDbApiKey: steamGridDbApiKey.trim() || undefined,
      });
      await loadStorageInfo();
      onNotify('success', 'Configurações salvas e sincronizadas com os metadados portáteis do Cofre!');
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleSyncMetadataNow = async () => {
    setSyncingMeta(true);
    try {
      const res = await window.mausteam.syncHubMetadata();
      await Promise.all([onRefreshState(), loadStorageInfo()]);
      onNotify(
        'success',
        res.changedGamesCount > 0
          ? `Metadados portáteis sincronizados (${res.changedGamesCount} jogo(s) atualizados)!`
          : 'Metadados portáteis já estão atualizados no Cofre!'
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSyncingMeta(false);
    }
  };

  const handleCheckAppUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const info = await window.mausteam.checkAppUpdate();
      setUpdateInfo(info);
      if (info.hasUpdate) {
        onNotify('info', `Nova versão disponível: ${info.latestVersion}!`);
      } else {
        onNotify('success', `Você já está na versão mais recente (${info.currentVersion}).`);
      }
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleDownloadUpdate = async () => {
    if (!updateInfo?.downloadUrl) return;
    setDownloadingUpdate(true);
    try {
      const saved = await window.mausteam.downloadAppUpdate(
        updateInfo.downloadUrl,
        updateInfo.assetName || `MauSteam-${updateInfo.latestVersion}.exe`
      );
      onNotify('success', `Atualização baixada e aberta: ${saved}`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setDownloadingUpdate(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Configurações</h1>
          <p className="page-subtitle">
            Personalize o Cofre sincronizado, System Tray, catálogo remoto, busca de capas e atualizações do MauSteam.
          </p>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 840 }}>
        <form className="panel form-grid" onSubmit={handleSubmit}>
          <div>
            <label className="field-label">Pasta do Cofre de Saves, Configs & Metadados Portáteis (Vault)</label>
            <div className="input-with-btn">
              <input className="input mono" value={vaultDir} onChange={(e) => setVaultDir(e.target.value)} />
              <button type="button" className="btn" onClick={pickVault}>
                <FolderOpen size={15} /> Escolher
              </button>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
              Para sincronizar automaticamente entre vários PCs, escolha uma pasta no Google Drive, OneDrive, Dropbox ou Syncthing — ou use a aba <strong>Sincronia via GitHub</strong>.
            </div>
          </div>

          <div className="form-row-2">
            <div>
              <label className="field-label">Pasta Padrão para Instalar Jogos neste PC</label>
              <div className="input-with-btn">
                <input
                  className="input mono"
                  value={defaultInstallDir}
                  onChange={(e) => setDefaultInstallDir(e.target.value)}
                />
                <button type="button" className="btn" onClick={pickInstallDir}>
                  <FolderOpen size={15} />
                </button>
              </div>
            </div>
            <div>
              <label className="field-label">Máximo de Snapshots por jogo (portável)</label>
              <input
                type="number"
                min={1}
                max={50}
                className="input"
                value={maxSnapshotsPerGame}
                onChange={(e) => setMaxSnapshotsPerGame(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="form-row-2">
            <div>
              <label className="field-label">URL do Catálogo Remoto (manifests.json)</label>
              <input
                className="input mono"
                value={catalogUrl}
                onChange={(e) => setCatalogUrl(e.target.value)}
                placeholder="https://raw.githubusercontent.com/.../manifests.json"
              />
            </div>
            <div>
              <label className="field-label">Chave API SteamGridDB (opcional — busca de capas fan-made)</label>
              <input
                className="input mono"
                type="password"
                value={steamGridDbApiKey}
                onChange={(e) => setSteamGridDbApiKey(e.target.value)}
                placeholder="Opcional (busca Steam já funciona sem chave)"
              />
            </div>
          </div>

          <div className="list-stack" style={{ marginTop: 4 }}>
            <label className="list-row" style={{ cursor: 'pointer' }}>
              <div>
                <div className="list-row-title">Sincronizar automaticamente save mais novo de outro PC ao abrir (Steam Cloud)</div>
                <div className="list-row-sub">
                  Restaura automaticamente o progresso mais recente de outro PC (com aviso se houver conflito entre os dois PCs).
                </div>
              </div>
              <input
                type="checkbox"
                checked={autoRestoreOnLaunch}
                onChange={(e) => setAutoRestoreOnLaunch(e.target.checked)}
              />
            </label>

            <label className="list-row" style={{ cursor: 'pointer' }}>
              <div>
                <div className="list-row-title">Backup automático ao fechar o jogo (com deduplicação SHA-256)</div>
                <div className="list-row-sub">
                  Salva um novo snapshot no Cofre automaticamente apenas se os arquivos realmente mudaram.
                </div>
              </div>
              <input
                type="checkbox"
                checked={autoBackupOnExit}
                onChange={(e) => setAutoBackupOnExit(e.target.checked)}
              />
            </label>

            <label className="list-row" style={{ cursor: 'pointer' }}>
              <div>
                <div className="list-row-title">Minimizar para a Bandeja do Sistema (System Tray) ao fechar janela</div>
                <div className="list-row-sub">
                  Mantém o MauSteam ao lado do relógio com atalho rápido para jogos recentes e sync do Cofre.
                </div>
              </div>
              <input
                type="checkbox"
                checked={minimizeToTray}
                onChange={(e) => setMinimizeToTray(e.target.checked)}
              />
            </label>

            <label className="list-row" style={{ cursor: 'pointer' }}>
              <div>
                <div className="list-row-title">Iniciar MauSteam com o Windows</div>
                <div className="list-row-sub">Abre automaticamente ao fazer login no Windows.</div>
              </div>
              <input
                type="checkbox"
                checked={startWithWindows}
                onChange={(e) => setStartWithWindows(e.target.checked)}
              />
            </label>

            <label className="list-row" style={{ cursor: 'pointer' }}>
              <div>
                <div className="list-row-title">Incluir arquivos físicos de mods nos snapshots automáticos</div>
                <div className="list-row-sub">
                  Desativado por padrão para economizar espaço (o <span className="mono">mods.lock.json</span> já vai sempre salvo).
                </div>
              </div>
              <input
                type="checkbox"
                checked={includeModsInSnapshot}
                onChange={(e) => setIncludeModsInSnapshot(e.target.checked)}
              />
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Save size={15} /> {saving ? 'Salvando...' : 'Salvar Configurações'}
            </button>
          </div>
        </form>

        {/* Auto-Updater Panel */}
        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">
              <Sparkles size={16} color="#60a5fa" /> Atualizações do MauSteam (GitHub Releases)
            </h3>
            <button className="btn btn-sm" disabled={checkingUpdate} onClick={handleCheckAppUpdate}>
              <RefreshCw size={13} /> {checkingUpdate ? 'Verificando...' : 'Verificar Atualizações'}
            </button>
          </div>
          {updateInfo ? (
            <div className="list-row">
              <div className="list-row-main">
                <div className="list-row-title">
                  {updateInfo.hasUpdate
                    ? `Nova versão disponível: ${updateInfo.latestVersion} (atual: v${updateInfo.currentVersion})`
                    : `MauSteam está atualizado (v${updateInfo.currentVersion})`}
                </div>
                {updateInfo.notes && (
                  <div className="list-row-sub">{updateInfo.notes.slice(0, 180)}</div>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {updateInfo.hasUpdate && updateInfo.downloadUrl && (
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={downloadingUpdate}
                    onClick={handleDownloadUpdate}
                  >
                    <Download size={13} /> {downloadingUpdate ? 'Baixando...' : 'Baixar e Instalar'}
                  </button>
                )}
                <button
                  className="btn btn-sm"
                  onClick={() => window.mausteam.openExternal(updateInfo.releaseUrl)}
                >
                  <ExternalLink size={13} /> Ver no GitHub
                </button>
              </div>
            </div>
          ) : (
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Clique em <strong>Verificar Atualizações</strong> para consultar novas releases no GitHub.
            </div>
          )}
        </div>

        {/* Storage & Portable Metadata Panel */}
        {storageInfo && (
          <div className="panel">
            <div className="panel-header">
              <h3 className="panel-title">
                <HardDrive size={16} color="#60a5fa" /> Armazenamento & Metadados Portáteis
              </h3>
              <span className={`tag ${storageInfo.portableMode ? 'tag-success' : 'tag-accent'}`}>
                {storageInfo.portableMode ? 'Modo Portátil (portable.txt)' : 'Modo Padrão (AppData)'}
              </span>
            </div>

            <div className="list-stack">
              <div className="list-row">
                <div className="list-row-main">
                  <div className="list-row-title">
                    <Cloud size={15} color="#10b981" /> Metadados Portáteis do Hub (Cofre)
                  </div>
                  <div className="list-row-sub mono">{storageInfo.hubMetaFile}</div>
                  <div className="list-row-sub">
                    Tempo jogado, coleções, favoritos, capas e preferências.{' '}
                    {storageInfo.hubMetaUpdatedAt
                      ? `Última sincronização: ${formatDateTime(storageInfo.hubMetaUpdatedAt)}`
                      : 'Será criado automaticamente ao salvar.'}
                  </div>
                </div>
                <button className="btn btn-sm" disabled={syncingMeta} onClick={handleSyncMetadataNow}>
                  <RefreshCw size={13} /> {syncingMeta ? 'Mesclando...' : 'Sincronizar Agora'}
                </button>
              </div>

              <div className="list-row">
                <div className="list-row-main">
                  <div className="list-row-title">
                    <HardDrive size={15} color="#94a3b8" /> Estado Local desta Máquina
                  </div>
                  <div className="list-row-sub mono">{storageInfo.localStateFile}</div>
                  <div className="list-row-sub">
                    Guarda os caminhos específicos deste PC. Para modo portátil em pendrive/HD externo, crie um arquivo vazio <span className="mono">portable.txt</span> ao lado do executável.
                  </div>
                </div>
                <button
                  className="btn btn-sm"
                  onClick={() => window.mausteam.openPath(storageInfo.localDataDir)}
                >
                  <FolderOpen size={13} /> Abrir Pasta Local
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
