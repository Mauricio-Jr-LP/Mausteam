import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Download,
  ExternalLink,
  FolderOpen,
  GitBranch,
  HardDrive,
  Link2,
  Package,
  RefreshCw,
  RotateCcw,
  Upload,
} from 'lucide-react';
import type {
  AppSettings,
  GameEntry,
  GitSyncStatus,
  InstalledGamesBundlePreview,
  MaupackPreview,
  VaultGameSummary,
} from '../../shared/types';
import { formatBytes, formatDateTime } from '../utils/format';

interface VaultViewProps {
  settings: AppSettings;
  games: GameEntry[];
  onRefreshState: () => Promise<void>;
  onLinkFromVaultProfile: (profile: Partial<GameEntry>) => void;
  onGameInstalled: (game: GameEntry) => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

type VaultTab = 'overview' | 'zips' | 'github';

export const VaultView: React.FC<VaultViewProps> = ({
  settings,
  games,
  onRefreshState,
  onLinkFromVaultProfile,
  onGameInstalled,
  onNotify,
}) => {
  const [tab, setTab] = useState<VaultTab>('overview');
  const [vaultGames, setVaultGames] = useState<VaultGameSummary[]>([]);
  const [busy, setBusy] = useState(false);

  // Batch restore selection (for games from another PC)
  const [selectedBatchIds, setSelectedBatchIds] = useState<Set<string>>(new Set());

  // .maupack single-game import
  const [packPreview, setPackPreview] = useState<MaupackPreview | null>(null);
  const [targetGameId, setTargetGameId] = useState('');

  // ZIP Geral & Jogos Instalados
  const [includeBuildsInGeneralZip, setIncludeBuildsInGeneralZip] = useState(true);
  const [selectedInstalledIds, setSelectedInstalledIds] = useState<Set<string>>(new Set());
  const [includeSavesInGamesZip, setIncludeSavesInGamesZip] = useState(true);
  const [installedSizes, setInstalledSizes] = useState<
    Record<string, { exists: boolean; totalBytes: number; filesCount: number }>
  >({});
  const [bundlePreview, setBundlePreview] = useState<InstalledGamesBundlePreview | null>(null);
  const [bundleImportDir, setBundleImportDir] = useState(settings.defaultInstallDir);

  // GitHub Git Sync
  const [gitStatus, setGitStatus] = useState<GitSyncStatus | null>(null);
  const [gitRepoUrl, setGitRepoUrl] = useState(settings.gitSync?.repoUrl || '');
  const [gitBranch, setGitBranch] = useState(settings.gitSync?.branch || 'main');
  const [gitBackupBeforePush, setGitBackupBeforePush] = useState(true);
  const [gitCommitMsg, setGitCommitMsg] = useState('');

  const loadVault = useCallback(async () => {
    try {
      const [list, sizes, gStatus] = await Promise.all([
        window.mausteam.listVaultGames(),
        window.mausteam.getInstalledGamesSizes(),
        window.mausteam.getGitSyncStatus(),
      ]);
      setVaultGames(list);
      const map: Record<string, { exists: boolean; totalBytes: number; filesCount: number }> = {};
      for (const s of sizes) {
        map[s.gameId] = { exists: s.exists, totalBytes: s.totalBytes, filesCount: s.filesCount };
      }
      setInstalledSizes(map);
      setGitStatus(gStatus);
      if (!gitRepoUrl && gStatus.repoUrl) {
        setGitRepoUrl(gStatus.repoUrl);
      }
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  }, [onNotify, gitRepoUrl]);

  useEffect(() => {
    loadVault();
  }, [loadVault, settings.vaultDir, games]);

  useEffect(() => {
    // Select all installed games by default when list loads and nothing selected
    if (games.length > 0 && selectedInstalledIds.size === 0) {
      setSelectedInstalledIds(new Set(games.map((g) => g.id)));
    }
  }, [games, selectedInstalledIds.size]);

  const selectedTotalBytes = useMemo(() => {
    let total = 0;
    for (const id of selectedInstalledIds) {
      total += installedSizes[id]?.totalBytes || 0;
    }
    return total;
  }, [selectedInstalledIds, installedSizes]);

  // --- Overview actions ---
  const handleBackupAll = async () => {
    setBusy(true);
    try {
      const res = await window.mausteam.backupAllGames();
      await Promise.all([loadVault(), onRefreshState()]);
      if (res.errors.length > 0) {
        onNotify('error', `Sincronizados ${res.backedUp} jogo(s), mas houve erro em: ${res.errors.join('; ')}`);
      } else {
        onNotify('success', `Cofre atualizado! ${res.backedUp} jogo(s) sincronizados.`);
      }
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreLatest = async (summary: VaultGameSummary) => {
    if (!summary.latestSnapshot) return;
    setBusy(true);
    try {
      const res = await window.mausteam.restoreSnapshot(summary.gameId, summary.latestSnapshot.id);
      onNotify(
        'success',
        `Último snapshot de "${summary.gameName}" restaurado (${res.restoredEntries} destino(s)).`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleLinkVaultGame = async (gameId: string) => {
    const profile = await window.mausteam.getVaultProfile(gameId);
    onLinkFromVaultProfile(profile || { id: gameId, name: gameId });
  };

  const handleInstallFromVaultBuild = async (summary: VaultGameSummary) => {
    setBusy(true);
    try {
      const res = await window.mausteam.installFromVaultBuild(summary.gameId, undefined, true);
      await Promise.all([loadVault(), onGameInstalled(res.game)]);
      onNotify(
        'success',
        `"${res.game.name}" instalado em ${res.game.installDir}${
          res.restoredEntries > 0 ? ` e ${res.restoredEntries} destino(s) de saves/configs restaurados!` : '!'
        }`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleInstallFromVaultGitHub = async (summary: VaultGameSummary) => {
    setBusy(true);
    try {
      const res = await window.mausteam.installFromVaultGitHub(summary.gameId, undefined, true);
      await Promise.all([loadVault(), onGameInstalled(res.game)]);
      onNotify(
        'success',
        `"${res.game.name}" baixado do GitHub (${summary.githubRepo}) em ${res.game.installDir}${
          res.restoredEntries > 0 ? ` + saves restaurados!` : '!'
        }`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleInstallFromBackupUrl = async (summary: VaultGameSummary) => {
    setBusy(true);
    try {
      const res = await window.mausteam.installFromVaultBackupUrl(summary.gameId, undefined, true);
      await Promise.all([loadVault(), onGameInstalled(res.game)]);
      onNotify(
        'success',
        `"${res.game.name}" baixado do link de backup e instalado em ${res.game.installDir}${
          res.restoredEntries > 0 ? ` + saves restaurados!` : '!'
        }`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleBatchSelection = (gameId: string) => {
    setSelectedBatchIds((prev) => {
      const next = new Set(prev);
      if (next.has(gameId)) next.delete(gameId);
      else next.add(gameId);
      return next;
    });
  };

  const handleBatchRestore = async () => {
    const ids = Array.from(selectedBatchIds);
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const res = await window.mausteam.installBatchFromVault(ids);
      setSelectedBatchIds(new Set());
      await Promise.all([loadVault(), onRefreshState()]);
      if (res.failed.length > 0) {
        onNotify(
          'error',
          `Instalados ${res.installed.length} jogo(s), mas falhou em: ${res.failed
            .map((f) => `${f.gameId} (${f.error})`)
            .join('; ')}`
        );
      } else {
        onNotify('success', `Restauração em lote concluída! ${res.installed.length} jogo(s) instalados + saves restaurados.`);
      }
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleInstallFromLocalZip = async (summary: VaultGameSummary) => {
    const zipPath = await window.mausteam.pickFile([
      { name: 'Backup do Jogo (.zip, .rar, .7z)', extensions: ['zip', 'rar', '7z'] },
    ]);
    if (!zipPath) return;

    setBusy(true);
    try {
      const res = await window.mausteam.installFromLocalZip(summary.gameId, zipPath, undefined, true);
      await Promise.all([loadVault(), onGameInstalled(res.game)]);
      onNotify(
        'success',
        `"${res.game.name}" extraído em ${res.game.installDir}${
          res.restoredEntries > 0 ? ` + saves e configs restaurados!` : '!'
        }`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handlePickMaupack = async () => {
    const file = await window.mausteam.pickFile([
      { name: 'Pacote Portátil Mausteam', extensions: ['maupack', 'zip'] },
    ]);
    if (!file) return;
    try {
      const preview = await window.mausteam.previewMaupack(file);
      setPackPreview(preview);
      const match = games.find((g) => g.id === preview.gameId);
      setTargetGameId(match ? match.id : games[0]?.id || '');
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleConfirmImportMaupack = async () => {
    if (!packPreview || !targetGameId) return;
    setBusy(true);
    try {
      const res = await window.mausteam.importMaupack(packPreview.filePath, targetGameId);
      setPackPreview(null);
      await loadVault();
      onNotify(
        'success',
        `Pacote importado com sucesso (${res.restoredEntries} destino(s) restaurados)!`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // --- ZIP Geral & Jogos Instalados actions ---
  const handleExportGeneralZip = async () => {
    const today = new Date().toISOString().slice(0, 10);
    const outPath = await window.mausteam.pickSaveFile(`Mausteam-Cofre-Geral-${today}.zip`, [
      { name: 'Arquivo ZIP', extensions: ['zip'] },
    ]);
    if (!outPath) return;

    setBusy(true);
    try {
      const res = await window.mausteam.exportGeneralZip(outPath, includeBuildsInGeneralZip);
      onNotify(
        'success',
        `ZIP Geral do Cofre criado (${formatBytes(res.archiveBytes)}) em ${res.outputPath}`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleImportGeneralZip = async () => {
    const zipPath = await window.mausteam.pickFile([{ name: 'Arquivo ZIP', extensions: ['zip'] }]);
    if (!zipPath) return;

    setBusy(true);
    try {
      await window.mausteam.importGeneralZip(zipPath);
      await loadVault();
      setTab('overview');
      onNotify('success', 'ZIP Geral restaurado para o seu Cofre! Seus jogos já aparecem na aba Cofre & Jogos.');
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleInstalledSelection = (id: string) => {
    setSelectedInstalledIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExportInstalledGamesZip = async () => {
    const ids = Array.from(selectedInstalledIds);
    if (ids.length === 0) {
      onNotify('error', 'Selecione pelo menos um jogo instalado.');
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    const outPath = await window.mausteam.pickSaveFile(`Mausteam-Jogos-Instalados-${today}.zip`, [
      { name: 'Arquivo ZIP', extensions: ['zip'] },
    ]);
    if (!outPath) return;

    setBusy(true);
    try {
      const res = await window.mausteam.exportInstalledGamesZip(ids, outPath, includeSavesInGamesZip);
      onNotify(
        'success',
        `ZIP criado com ${res.gamesCount} jogo(s) instalado(s) (${formatBytes(res.archiveBytes)})!`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handlePickInstalledGamesZip = async () => {
    const zipPath = await window.mausteam.pickFile([{ name: 'Arquivo ZIP', extensions: ['zip'] }]);
    if (!zipPath) return;
    try {
      const preview = await window.mausteam.previewInstalledGamesZip(zipPath);
      setBundlePreview(preview);
      setBundleImportDir(settings.defaultInstallDir);
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleConfirmImportInstalledGamesZip = async () => {
    if (!bundlePreview) return;
    setBusy(true);
    try {
      const res = await window.mausteam.importInstalledGamesZip(
        bundlePreview.filePath,
        bundleImportDir,
        true
      );
      setBundlePreview(null);
      await Promise.all([loadVault(), onRefreshState()]);
      onNotify(
        'success',
        `${res.games.length} jogo(s) instalado(s) em ${bundleImportDir}${
          res.restoredSaveEntries > 0 ? ` + ${res.restoredSaveEntries} save/config restaurado(s)!` : '!'
        }`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // --- GitHub Git Sync actions ---
  const handleConnectGit = async () => {
    setBusy(true);
    try {
      const status = await window.mausteam.connectGitSync({
        repoUrl: gitRepoUrl.trim(),
        branch: gitBranch.trim() || 'main',
      });
      setGitStatus(status);
      await onRefreshState();
      onNotify('success', 'Cofre conectado ao repositório GitHub com .gitignore configurado!');
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleGitPush = async () => {
    setBusy(true);
    try {
      const res = await window.mausteam.pushGitSync(
        { repoUrl: gitRepoUrl.trim(), branch: gitBranch.trim() || 'main' },
        gitBackupBeforePush,
        gitCommitMsg.trim() || undefined
      );
      setGitStatus(res.status);
      setGitCommitMsg('');
      await Promise.all([loadVault(), onRefreshState()]);
      onNotify('success', res.message);
    } catch (err) {
      onNotify('error', `Erro no push para o GitHub: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleGitPull = async () => {
    setBusy(true);
    try {
      const res = await window.mausteam.pullGitSync({
        repoUrl: gitRepoUrl.trim(),
        branch: gitBranch.trim() || 'main',
      });
      setGitStatus(res.status);
      await loadVault();
      onNotify('success', res.message);
    } catch (err) {
      onNotify('error', `Erro ao baixar do GitHub: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Cofre & Portabilidade</h1>
          <p className="page-subtitle">
            Sincronize saves, configs, mods e jogos inteiros via pasta na nuvem, pacotes ZIP ou repositório privado no GitHub.
          </p>
        </div>
        <div className="toolbar">
          <button className="btn" onClick={() => window.mausteam.openPath(settings.vaultDir)}>
            <FolderOpen size={15} /> Abrir Pasta do Cofre
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={handleBackupAll}>
            <RefreshCw size={15} /> {busy ? 'Processando...' : 'Sincronizar Todos Agora'}
          </button>
        </div>
      </div>

      {/* Vault Sub-Tabs */}
      <div className="tabs">
        <button className={`tab-btn ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>
          <Cloud size={15} /> Cofre & Jogos ({vaultGames.length})
        </button>
        <button className={`tab-btn ${tab === 'zips' ? 'active' : ''}`} onClick={() => setTab('zips')}>
          <Archive size={15} /> ZIP Geral & Jogos Instalados
        </button>
        <button className={`tab-btn ${tab === 'github' ? 'active' : ''}`} onClick={() => setTab('github')}>
          <GitBranch size={15} /> Sincronia via GitHub
          {gitStatus?.initialized && <span className="tag tag-success">Conectado</span>}
        </button>
      </div>

      {/* ================= TAB 1: COFRE & JOGOS ================= */}
      {tab === 'overview' && (
        <>
          <div className="panel" style={{ marginBottom: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
              <div>
                <div className="list-row-title">
                  <Cloud size={17} color="#60a5fa" /> Pasta do Cofre Ativa
                </div>
                <div className="list-row-sub mono" style={{ marginTop: 4 }}>
                  {settings.vaultDir}
                </div>
                <div className="list-row-sub" style={{ marginTop: 4 }}>
                  Aponte esta pasta em <strong>Configurações</strong> para o OneDrive, Google Drive ou Syncthing — ou use as abas <strong>ZIP Geral</strong> e <strong>Sincronia via GitHub</strong> acima.
                </div>
              </div>
              <button className="btn" onClick={handlePickMaupack}>
                <Upload size={15} /> Importar .maupack (1 jogo)
              </button>
            </div>
          </div>

          {packPreview && (
            <div className="panel" style={{ marginBottom: 20, borderColor: 'rgba(59,130,246,0.45)' }}>
              <div className="panel-header">
                <h3 className="panel-title">
                  <Archive size={16} /> Importar Pacote Portátil: {packPreview.gameName}
                </h3>
                <button className="btn btn-ghost btn-sm" onClick={() => setPackPreview(null)}>
                  Cancelar
                </button>
              </div>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 14 }}>
                Criado em <strong>{formatDateTime(packPreview.createdAt)}</strong> no PC{' '}
                <strong>{packPreview.machineName}</strong> • {packPreview.filesCount} arquivo(s) •{' '}
                {packPreview.modsCount} mod(s) no lockfile
                {packPreview.includesModsFiles ? ' (inclui arquivos de mods)' : ''}.
              </div>

              {games.length === 0 ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontSize: 13, color: '#fbbf24' }}>
                    Vincule primeiro o jogo neste PC para receber os saves e configs:
                  </span>
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => onLinkFromVaultProfile(packPreview.gameProfile)}
                  >
                    <Link2 size={14} /> Cadastrar "{packPreview.gameName}" neste PC
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    className="select"
                    style={{ maxWidth: 340 }}
                    value={targetGameId}
                    onChange={(e) => setTargetGameId(e.target.value)}
                  >
                    {games.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.installDir})
                      </option>
                    ))}
                  </select>
                  <button
                    className="btn btn-primary"
                    disabled={busy || !targetGameId}
                    onClick={handleConfirmImportMaupack}
                  >
                    <RotateCcw size={14} /> Restaurar Pacote Neste Jogo
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="panel">
            <div className="panel-header" style={{ flexWrap: 'wrap' }}>
              <h3 className="panel-title">Jogos Encontrados no Cofre ({vaultGames.length})</h3>
              <div className="toolbar">
                {vaultGames.some((g) => !g.inLocalLibrary) && (
                  <>
                    <button
                      className="btn btn-sm"
                      onClick={() =>
                        setSelectedBatchIds(
                          new Set(vaultGames.filter((g) => !g.inLocalLibrary).map((g) => g.gameId))
                        )
                      }
                    >
                      Selecionar Não Instalados
                    </button>
                    {selectedBatchIds.size > 0 && (
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={busy}
                        onClick={handleBatchRestore}
                      >
                        <Download size={13} /> Restaurar {selectedBatchIds.size} em Lote
                      </button>
                    )}
                  </>
                )}
                <button className="btn btn-sm" onClick={loadVault}>
                  <RefreshCw size={13} /> Re-escanear Cofre
                </button>
              </div>
            </div>

            {vaultGames.length === 0 ? (
              <div className="empty-state" style={{ padding: 32 }}>
                <Cloud size={32} />
                <h3>Seu cofre ainda está vazio</h3>
                <p>
                  Faça o primeiro backup em um jogo da biblioteca, importe um <strong>ZIP Geral</strong> ou baixe do seu <strong>GitHub</strong>.
                </p>
              </div>
            ) : (
              <div className="list-stack">
                {vaultGames.map((item) => (
                  <div key={item.gameId} className="list-row">
                    {!item.inLocalLibrary && (
                      <input
                        type="checkbox"
                        checked={selectedBatchIds.has(item.gameId)}
                        onChange={() => toggleBatchSelection(item.gameId)}
                        title="Selecionar para restauração em lote"
                      />
                    )}
                    <div className="list-row-main">
                      <div className="list-row-title" style={{ flexWrap: 'wrap' }}>
                        {item.inLocalLibrary ? (
                          <CheckCircle2 size={16} color="#10b981" />
                        ) : (
                          <Cloud size={16} color="#60a5fa" />
                        )}
                        {item.gameName}
                        {item.inLocalLibrary ? (
                          <span className="tag tag-success">Vinculado neste PC</span>
                        ) : (
                          <span className="tag tag-warning">Disponível de outro PC</span>
                        )}
                        {item.buildMeta && (
                          <span className="tag tag-accent">
                            <HardDrive size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                            Build no Cofre ({formatBytes(item.buildMeta.archiveBytes)})
                          </span>
                        )}
                        {item.githubRepo && (
                          <span className="tag">
                            <GitBranch size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                            {item.githubRepo}
                          </span>
                        )}
                        {item.backupUrl && (
                          <span className="tag tag-success">
                            <ExternalLink size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                            Link de Backup
                          </span>
                        )}
                      </div>
                      <div className="list-row-sub">
                        {item.snapshotsCount} snapshot(s) de saves/configs
                        {item.latestSnapshot && (
                          <>
                            {' • Último save: '}
                            {formatDateTime(item.latestSnapshot.createdAt)} ({item.latestSnapshot.machineName},{' '}
                            {formatBytes(item.latestSnapshot.totalBytes)})
                          </>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      {item.inLocalLibrary ? (
                        <>
                          {item.latestSnapshot && (
                            <button
                              className="btn btn-sm"
                              disabled={busy}
                              onClick={() => handleRestoreLatest(item)}
                            >
                              <RotateCcw size={13} /> Restaurar Último Save
                            </button>
                          )}
                          {item.backupUrl && (
                            <button
                              className="btn btn-sm"
                              onClick={() => window.mausteam.openExternal(item.backupUrl!)}
                              title="Abrir link do backup externo no navegador"
                            >
                              <ExternalLink size={13} /> Abrir Link
                            </button>
                          )}
                          {item.buildMeta && (
                            <button
                              className="btn btn-sm"
                              disabled={busy}
                              onClick={() => handleInstallFromVaultBuild(item)}
                            >
                              <Download size={13} /> Reinstalar do Cofre
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          {item.buildMeta && (
                            <button
                              className="btn btn-primary btn-sm"
                              disabled={busy}
                              onClick={() => handleInstallFromVaultBuild(item)}
                            >
                              <Download size={13} /> Instalar do Cofre + Saves
                            </button>
                          )}
                          {item.backupUrl && (
                            <>
                              <button
                                className="btn btn-primary btn-sm"
                                disabled={busy}
                                onClick={() => handleInstallFromBackupUrl(item)}
                                title="Baixa automaticamente se for link direto .zip"
                              >
                                <CloudDownload size={13} /> Baixar do Link + Saves
                              </button>
                              <button
                                className="btn btn-sm"
                                onClick={() => window.mausteam.openExternal(item.backupUrl!)}
                                title="Abrir link no navegador (Drive, MEGA, MediaFire, etc.)"
                              >
                                <ExternalLink size={13} /> Abrir Link
                              </button>
                            </>
                          )}
                          {item.githubRepo && (
                            <button
                              className="btn btn-primary btn-sm"
                              disabled={busy}
                              onClick={() => handleInstallFromVaultGitHub(item)}
                            >
                              <GitBranch size={13} /> Baixar do GitHub + Saves
                            </button>
                          )}
                          <button
                            className="btn btn-sm"
                            disabled={busy}
                            onClick={() => handleInstallFromLocalZip(item)}
                            title="Extrai um .zip, .rar ou .7z já baixado no PC e restaura seus saves automaticamente"
                          >
                            <Archive size={13} /> Instalar de .zip/.rar Local
                          </button>
                          <button
                            className="btn btn-sm"
                            disabled={busy}
                            onClick={() => handleLinkVaultGame(item.gameId)}
                          >
                            <Link2 size={13} /> Vincular Pasta Local
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* ================= TAB 2: ZIP GERAL & JOGOS INSTALADOS ================= */}
      {tab === 'zips' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* ZIP GERAL DO COFRE */}
          <div className="panel">
            <div className="panel-header">
              <h3 className="panel-title">
                <Archive size={17} color="#60a5fa" /> ZIP Geral do Cofre (Backup Total do Hub)
              </h3>
            </div>
            <p style={{ color: 'var(--text-secondary)', fontSize: 13, marginBottom: 14 }}>
              Exporta <strong>todo o conteúdo do Cofre</strong> (todos os perfis de jogos, snapshots de saves, configs e <span className="mono">mods.lock.json</span>) em um único arquivo <span className="mono">.zip</span> para levar num HD externo/pendrive ou restaurar de uma vez no outro PC.
            </p>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={includeBuildsInGeneralZip}
                onChange={(e) => setIncludeBuildsInGeneralZip(e.target.checked)}
              />
              Incluir também as builds completas dos jogos salvas no Cofre (<span className="mono">game-build.zip</span>)
            </label>

            <div className="toolbar">
              <button className="btn btn-primary" disabled={busy} onClick={handleExportGeneralZip}>
                <Download size={15} /> Exportar ZIP Geral
              </button>
              <button className="btn" disabled={busy} onClick={handleImportGeneralZip}>
                <Upload size={15} /> Importar / Restaurar ZIP Geral
              </button>
            </div>
          </div>

          {/* ZIP DE JOGOS JÁ INSTALADOS */}
          <div className="panel">
            <div className="panel-header">
              <h3 className="panel-title">
                <Package size={17} color="#10b981" /> ZIP de Jogos Já Instalados (Jogos + Saves + Mods)
              </h3>
              <button className="btn btn-sm" disabled={busy} onClick={handlePickInstalledGamesZip}>
                <Upload size={14} /> Importar ZIP de Jogos Instalados
              </button>
            </div>
            <p style={{ color: 'var(--text-secondary)', fontSize: 13, marginBottom: 14 }}>
              Empacota diretamente as pastas dos <strong>jogos já instalados neste PC</strong> junto com os saves, configs e mods em um único <span className="mono">.zip</span> (streaming ZIP64). Ao importar no PC novo, o Mausteam extrai cada jogo, cadastra na Biblioteca e restaura os saves automaticamente.
            </p>

            {bundlePreview && (
              <div
                className="panel"
                style={{
                  marginBottom: 16,
                  background: 'rgba(11, 15, 23, 0.65)',
                  borderColor: 'rgba(16, 185, 129, 0.45)',
                }}
              >
                <div className="panel-header">
                  <h4 className="panel-title">
                    <CheckCircle2 size={15} color="#10b981" /> Pacote pronto para instalar ({bundlePreview.games.length} jogo(s))
                  </h4>
                  <button className="btn btn-ghost btn-sm" onClick={() => setBundlePreview(null)}>
                    Cancelar
                  </button>
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 10 }}>
                  Gerado em {formatDateTime(bundlePreview.createdAt)} no PC <strong>{bundlePreview.machineName}</strong>
                </div>
                <div className="list-stack" style={{ marginBottom: 12 }}>
                  {bundlePreview.games.map((g) => (
                    <div key={g.gameId} className="list-row" style={{ padding: '8px 12px' }}>
                      <div>
                        <strong>{g.gameName}</strong>{' '}
                        <span className="tag">{formatBytes(g.archiveBytes)}</span>{' '}
                        {g.hasSaves && <span className="tag tag-success">Com saves/configs</span>}
                      </div>
                      <span className="mono" style={{ color: 'var(--text-muted)' }}>
                        {g.executable}
                      </span>
                    </div>
                  ))}
                </div>
                <div style={{ marginBottom: 12 }}>
                  <label className="field-label">Pasta base onde os jogos serão extraídos</label>
                  <div className="input-with-btn">
                    <input
                      className="input mono"
                      value={bundleImportDir}
                      onChange={(e) => setBundleImportDir(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn"
                      onClick={async () => {
                        const dir = await window.mausteam.pickDirectory(bundleImportDir);
                        if (dir) setBundleImportDir(dir);
                      }}
                    >
                      <FolderOpen size={14} /> Escolher
                    </button>
                  </div>
                </div>
                <button
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={handleConfirmImportInstalledGamesZip}
                >
                  <Download size={15} /> Instalar Todos os Jogos + Restaurar Saves
                </button>
              </div>
            )}

            {games.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                Nenhum jogo instalado na biblioteca ainda. Adicione seus jogos locais ou importe um ZIP acima.
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    Selecionados: <strong>{selectedInstalledIds.size}</strong> de {games.length} ({formatBytes(selectedTotalBytes)} originais)
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="btn btn-sm"
                      onClick={() => setSelectedInstalledIds(new Set(games.map((g) => g.id)))}
                    >
                      Selecionar Todos
                    </button>
                    <button className="btn btn-sm" onClick={() => setSelectedInstalledIds(new Set())}>
                      Limpar
                    </button>
                  </div>
                </div>

                <div className="list-stack" style={{ marginBottom: 14 }}>
                  {games.map((game) => {
                    const st = installedSizes[game.id];
                    const checked = selectedInstalledIds.has(game.id);
                    return (
                      <label key={game.id} className="list-row" style={{ cursor: 'pointer' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleInstalledSelection(game.id)}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div className="list-row-title">{game.name}</div>
                            <div className="list-row-sub mono">{game.installDir}</div>
                          </div>
                        </div>
                        <div style={{ textAlign: 'right', flexShrink: 0 }}>
                          <span className={`tag ${st?.exists ? 'tag-accent' : 'tag-warning'}`}>
                            {st?.exists ? formatBytes(st.totalBytes) : 'Pasta não encontrada'}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={includeSavesInGamesZip}
                    onChange={(e) => setIncludeSavesInGamesZip(e.target.checked)}
                  />
                  Incluir também saves, configs e <span className="mono">mods.lock.json</span> de cada jogo selecionado
                </label>

                <button
                  className="btn btn-primary"
                  disabled={busy || selectedInstalledIds.size === 0}
                  onClick={handleExportInstalledGamesZip}
                >
                  <Archive size={15} /> Exportar {selectedInstalledIds.size} Jogo(s) Selecionado(s) (.zip)
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 3: SINCRONIA VIA GITHUB ================= */}
      {tab === 'github' && (
        <div className="panel" style={{ maxWidth: 820 }}>
          <div className="panel-header">
            <h3 className="panel-title">
              <GitBranch size={17} color="#60a5fa" /> Sincronia do Cofre via Repositório Privado no GitHub
            </h3>
            {gitStatus && (
              <span className={`tag ${gitStatus.initialized ? 'tag-success' : 'tag-warning'}`}>
                {!gitStatus.gitAvailable
                  ? 'Git não encontrado'
                  : gitStatus.initialized
                    ? `Conectado (${gitStatus.branch})`
                    : 'Não configurado'}
              </span>
            )}
          </div>

          <p style={{ color: 'var(--text-secondary)', fontSize: 13, marginBottom: 16 }}>
            Versione seus saves, configs, perfis de jogos, links de repositórios e <span className="mono">mods.lock.json</span> em um <strong>repositório privado no GitHub</strong> — sem precisar de Google Drive ou OneDrive instalado! O Mausteam cria automaticamente um <span className="mono">.gitignore</span> ignorando <span className="mono">game-build.zip</span> (&gt;100 MB) para o GitHub nunca rejeitar o envio.
          </p>

          <div className="form-grid">
            <div className="form-row-2">
              <div>
                <label className="field-label">URL do Repositório GitHub Privado</label>
                <input
                  className="input mono"
                  value={gitRepoUrl}
                  onChange={(e) => setGitRepoUrl(e.target.value)}
                  placeholder="https://github.com/seu-usuario/mausteam-vault.git"
                />
              </div>
              <div>
                <label className="field-label">Branch</label>
                <input
                  className="input mono"
                  value={gitBranch}
                  onChange={(e) => setGitBranch(e.target.value)}
                  placeholder="main"
                />
              </div>
            </div>

            {gitStatus?.initialized && (
              <div className="list-row">
                <div className="list-row-main">
                  <div className="list-row-title">
                    Status do Cofre Git
                    {gitStatus.hasChanges ? (
                      <span className="tag tag-warning">{gitStatus.changedFilesCount} alteração(ões) pendente(s)</span>
                    ) : (
                      <span className="tag tag-success">Tudo commitado</span>
                    )}
                  </div>
                  <div className="list-row-sub">
                    {gitStatus.lastCommit ? (
                      <>
                        Último commit: <strong>{gitStatus.lastCommit}</strong> ({formatDateTime(gitStatus.lastCommitDate)})
                      </>
                    ) : (
                      'Nenhum commit enviado ainda.'
                    )}
                  </div>
                </div>
                <button className="btn btn-sm" onClick={loadVault}>
                  <RefreshCw size={13} /> Atualizar
                </button>
              </div>
            )}

            <div>
              <label className="field-label">Mensagem do commit (opcional)</label>
              <input
                className="input"
                value={gitCommitMsg}
                onChange={(e) => setGitCommitMsg(e.target.value)}
                placeholder="Ex.: Zerei o Sonic Dream Team! (vazio = data e nome do PC automáticos)"
              />
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={gitBackupBeforePush}
                onChange={(e) => setGitBackupBeforePush(e.target.checked)}
              />
              Fazer snapshot atualizado de todos os jogos antes de enviar (Push)
            </label>

            <div className="toolbar" style={{ marginTop: 4 }}>
              <button className="btn" disabled={busy || !gitRepoUrl.trim()} onClick={handleConnectGit}>
                <Link2 size={15} /> Conectar / Salvar Repo
              </button>
              <button className="btn btn-primary" disabled={busy || !gitRepoUrl.trim()} onClick={handleGitPush}>
                <CloudUpload size={15} /> Enviar para o GitHub (Push)
              </button>
              <button className="btn" disabled={busy || !gitRepoUrl.trim()} onClick={handleGitPull}>
                <CloudDownload size={15} /> Baixar do GitHub (Pull)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
