import React, { useCallback, useEffect, useState } from 'react';
import { Cloud, FolderOpen, HardDrive, RefreshCw, Save } from 'lucide-react';
import type { AppSettings, StorageInfo } from '../../shared/types';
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
  const [saving, setSaving] = useState(false);
  const [syncingMeta, setSyncingMeta] = useState(false);
  const [storageInfo, setStorageInfo] = useState<StorageInfo | null>(null);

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
          ? `Metadados portáteis sincronizados (${res.changedGamesCount} jogo(s) atualizados com tempo jogado/capa do Cofre)!`
          : 'Metadados portáteis já estão atualizados no Cofre!'
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSyncingMeta(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Configurações</h1>
          <p className="page-subtitle">
            Personalize o local do Cofre sincronizado, pasta padrão de instalação e políticas de backup.
          </p>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 820 }}>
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
              Para sincronizar automaticamente entre vários PCs, escolha uma pasta dentro do seu Google Drive, OneDrive, Dropbox ou Syncthing — ou use a aba <strong>Sincronia via GitHub</strong>.
            </div>
          </div>

          <div>
            <label className="field-label">Pasta Padrão para Instalar Novos Jogos neste PC (ex.: C:\Jogos)</label>
            <div className="input-with-btn">
              <input
                className="input mono"
                value={defaultInstallDir}
                onChange={(e) => setDefaultInstallDir(e.target.value)}
              />
              <button type="button" className="btn" onClick={pickInstallDir}>
                <FolderOpen size={15} /> Escolher
              </button>
            </div>
          </div>

          <div className="form-row-2">
            <div>
              <label className="field-label">Máximo de Snapshots mantidos por jogo (portável)</label>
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

          <div className="list-stack" style={{ marginTop: 4 }}>
            <label className="list-row" style={{ cursor: 'pointer' }}>
              <div>
                <div className="list-row-title">Sincronizar automaticamente save mais novo de outro PC ao abrir o jogo (Steam Cloud)</div>
                <div className="list-row-sub">
                  Antes de iniciar o jogo, se houver um snapshot mais recente vindo de outro PC no Cofre, o MauSteam cria um backup de segurança local e restaura o progresso mais novo automaticamente.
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
                <div className="list-row-title">Backup automático ao fechar o jogo</div>
                <div className="list-row-sub">
                  Assim que o executável do jogo encerra, o Mausteam cria um snapshot novo no Cofre e atualiza o tempo jogado portável automaticamente.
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
                <div className="list-row-title">Incluir arquivos físicos de mods nos snapshots automáticos</div>
                <div className="list-row-sub">
                  Desativado por padrão para economizar espaço (o Mausteam sempre salva o <span className="mono">mods.lock.json</span> com a lista, ordem e links dos mods).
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
                    <Cloud size={15} color="#10b981" /> Metadados Portáteis do Hub (Sincronizados no Cofre)
                  </div>
                  <div className="list-row-sub mono">{storageInfo.hubMetaFile}</div>
                  <div className="list-row-sub">
                    Guarda tempo jogado, última sessão, capas, perfis e preferências do Hub.{' '}
                    {storageInfo.hubMetaUpdatedAt
                      ? `Última sincronização: ${formatDateTime(storageInfo.hubMetaUpdatedAt)}`
                      : 'Será criado automaticamente ao salvar um jogo ou configuração.'}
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
                    Guarda apenas os caminhos específicos deste PC (<span className="mono">vaultDir</span>,{' '}
                    <span className="mono">defaultInstallDir</span> e onde cada jogo está instalado localmente). Para usar em pendrive/HD externo, crie um arquivo vazio <span className="mono">portable.txt</span> na pasta do Mausteam.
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
