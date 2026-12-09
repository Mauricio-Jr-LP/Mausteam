import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Clock,
  CloudUpload,
  Download,
  Edit3,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  GitBranch,
  HardDrive,
  History,
  Image,
  Package,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Save,
  Sliders,
  Star,
  Trash2,
  Wrench,
} from 'lucide-react';
import type {
  GameBuildMeta,
  GameEntry,
  GitHubReleaseInfo,
  HedgeModEnvironmentStatus,
  ModConfigLoaded,
  ModEntry,
  ModManagerMode,
  ModPreset,
  ModUpdateCheckResult,
  ResolvedPathStatus,
  SnapshotMeta,
} from '../../shared/types';
import { formatBytes, formatDateTime, formatPlaytime, getCoverStyle } from '../utils/format';
import { GameBananaBrowser } from './GameBananaBrowser';
import { ModConfigModal } from './ModConfigModal';

interface GameDetailProps {
  game: GameEntry;
  isRunning: boolean;
  pendingRemoteSnapshot?: SnapshotMeta;
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => Promise<void>;
  onLaunchRequest: (game: GameEntry) => Promise<void>;
  onToggleFavorite: (game: GameEntry) => Promise<void>;
  onRefreshState: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

type DetailTab = 'saves' | 'mods' | 'updates' | 'info';

export const GameDetail: React.FC<GameDetailProps> = ({
  game,
  isRunning,
  pendingRemoteSnapshot,
  onBack,
  onEdit,
  onDelete,
  onLaunchRequest,
  onToggleFavorite,
  onRefreshState,
  onNotify,
}) => {
  const [tab, setTab] = useState<DetailTab>('saves');
  const [modsSubTab, setModsSubTab] = useState<'installed' | 'browse'>('installed');
  const [pathStatuses, setPathStatuses] = useState<ResolvedPathStatus[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  const [modsState, setModsState] = useState<{
    modsDir: string | null;
    exists: boolean;
    mode: ModManagerMode;
    mods: ModEntry[];
  }>({
    modsDir: null,
    exists: false,
    mode: 'standard',
    mods: [],
  });
  const [modPresets, setModPresets] = useState<ModPreset[]>([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [hedgeEnv, setHedgeEnv] = useState<HedgeModEnvironmentStatus | null>(null);
  const [modUrlInput, setModUrlInput] = useState('');
  const [modUpdates, setModUpdates] = useState<Record<string, ModUpdateCheckResult>>({});
  const [checkingModUpdates, setCheckingModUpdates] = useState(false);
  const [activeModConfig, setActiveModConfig] = useState<ModConfigLoaded | null>(null);
  const [editingMod, setEditingMod] = useState<string | null>(null);
  const [modUrlDraft, setModUrlDraft] = useState('');
  const [modVersionDraft, setModVersionDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const [releaseInfo, setReleaseInfo] = useState<GitHubReleaseInfo | null>(null);
  const [checkingRelease, setCheckingRelease] = useState(false);
  const [selectedAssetName, setSelectedAssetName] = useState('');
  const [includeModsOnExport, setIncludeModsOnExport] = useState(false);
  const [buildInfo, setBuildInfo] = useState<{
    installSizeBytes: number;
    installFilesCount: number;
    buildMeta: GameBuildMeta | null;
  } | null>(null);
  const [archivingBuild, setArchivingBuild] = useState(false);
  const [backupUrlDraft, setBackupUrlDraft] = useState(game.backupUrl || '');

  useEffect(() => {
    setBackupUrlDraft(game.backupUrl || '');
  }, [game.id, game.backupUrl]);

  const loadDetails = useCallback(async () => {
    try {
      const [pathsRes, snapsRes, modsRes, buildRes, presetsRes, hedgeRes] = await Promise.all([
        window.mausteam.inspectPaths(game.id),
        window.mausteam.listSnapshots(game.id),
        window.mausteam.listMods(game.id),
        window.mausteam.getGameBuildInfo(game.id),
        window.mausteam.listModPresets(game.id),
        window.mausteam.getHedgeModEnvStatus(game.id),
      ]);
      setPathStatuses(pathsRes);
      setSnapshots(snapsRes);
      setModsState(modsRes);
      setBuildInfo(buildRes);
      setModPresets(presetsRes);
      setHedgeEnv(hedgeRes);
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  }, [game.id, onNotify]);

  useEffect(() => {
    loadDetails();
  }, [loadDetails, game]);

  const handleLaunch = async () => {
    await onLaunchRequest(game);
    await loadDetails();
  };

  const handleBackupNow = async () => {
    setBusy(true);
    try {
      const snap = await window.mausteam.createSnapshot(game.id, 'manual', 'Backup manual pelo Hub');
      await Promise.all([loadDetails(), onRefreshState()]);
      onNotify(
        'success',
        `Backup criado no cofre (${snap.filesCount} arquivo(s), ${formatBytes(snap.totalBytes)}).`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async (snapshotId: string) => {
    setBusy(true);
    try {
      const res = await window.mausteam.restoreSnapshot(game.id, snapshotId);
      await Promise.all([loadDetails(), onRefreshState()]);
      onNotify(
        'success',
        `Snapshot restaurado (${res.restoredEntries} destino(s) atualizados). Um backup de segurança foi salvo antes.`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSnapshot = async (snapshotId: string) => {
    try {
      await window.mausteam.deleteSnapshot(game.id, snapshotId);
      await loadDetails();
      onNotify('info', 'Snapshot removido do cofre.');
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleExportMaupack = async () => {
    const outPath = await window.mausteam.pickSaveFile(`${game.id}.maupack`, [
      { name: 'Pacote Portátil Mausteam (.maupack)', extensions: ['maupack', 'zip'] },
    ]);
    if (!outPath) return;

    setBusy(true);
    try {
      const res = await window.mausteam.exportMaupack(game.id, outPath, includeModsOnExport);
      onNotify('success', `Pacote exportado com ${res.filesCount} arquivo(s) para ${res.outputPath}`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveBuild = async () => {
    setArchivingBuild(true);
    try {
      const meta = await window.mausteam.archiveGameBuild(game.id);
      await loadDetails();
      onNotify(
        'success',
        `Jogo completo salvo no Cofre (${formatBytes(meta.archiveBytes)} compactados)! No outro PC basta clicar em "Instalar do Cofre".`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setArchivingBuild(false);
    }
  };

  const handleDeleteBuild = async () => {
    if (!window.confirm('Remover a cópia compactada do jogo do Cofre? (O jogo local e os saves NÃO serão apagados)')) {
      return;
    }
    try {
      await window.mausteam.deleteGameBuild(game.id);
      await loadDetails();
      onNotify('info', 'Build completa removida do Cofre.');
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleSaveBackupUrl = async () => {
    try {
      await window.mausteam.upsertGame({
        ...game,
        backupUrl: backupUrlDraft.trim() || undefined,
      });
      await onRefreshState();
      onNotify('success', 'URL do backup externo salva no perfil portável do Cofre!');
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleToggleMod = async (mod: ModEntry) => {
    if (mod.enabled && mod.fileName.toLowerCase() === 'gamepatches.dll') {
      if (!window.confirm('ATENÇÃO: "GamePatches.dll" geralmente faz parte do próprio port (ex.: Sonic Dream Team). Deseja realmente desativar?')) {
        return;
      }
    }
    try {
      const updated = await window.mausteam.toggleMod(game.id, mod.fileName, !mod.enabled);
      setModsState((prev) => ({ ...prev, mods: updated }));
      onNotify(
        'info',
        `Mod "${mod.name}" ${!mod.enabled ? 'ativado' : 'desativado'}${
          modsState.mode === 'hedgemod' ? ' (ModsDB.ini atualizado!)' : '.'
        }`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleInstallModFile = async () => {
    const picked = await window.mausteam.pickFile([
      { name: 'Mods (.zip, .rar, .7z, .dll, .lua, .otr, .o2r, .pak)', extensions: ['zip', 'rar', '7z', 'dll', 'lua', 'otr', 'o2r', 'pak'] },
    ]);
    if (!picked) return;
    setBusy(true);
    try {
      const res = await window.mausteam.installMod(game.id, picked);
      setModsState((prev) => ({ ...prev, exists: true, mode: res.mode, mods: res.mods }));
      onNotify(
        'success',
        `Mod "${res.installedName}" instalado e ativado${
          res.mode === 'hedgemod' ? ' (ModsDB.ini e cpkredir.ini atualizados)!' : '!'
        }`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleInstallModFolder = async () => {
    const picked = await window.mausteam.pickDirectory();
    if (!picked) return;
    setBusy(true);
    try {
      const res = await window.mausteam.installMod(game.id, picked);
      setModsState((prev) => ({ ...prev, exists: true, mode: res.mode, mods: res.mods }));
      onNotify(
        'success',
        `Pasta de mod "${res.installedName}" instalada e ativada${
          res.mode === 'hedgemod' ? ' (ModsDB.ini atualizado)!' : '!'
        }`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleReorderMod = async (fileName: string, direction: 'up' | 'down') => {
    try {
      const updated = await window.mausteam.reorderMod(game.id, fileName, direction);
      setModsState((prev) => ({ ...prev, mods: updated }));
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleDeleteMod = async (mod: ModEntry) => {
    if (!window.confirm(`Remover definitivamente o mod "${mod.name}" (${mod.fileName}) da pasta do jogo?`)) {
      return;
    }
    try {
      const updated = await window.mausteam.deleteMod(game.id, mod.fileName);
      setModsState((prev) => ({ ...prev, mods: updated }));
      onNotify('info', `Mod "${mod.name}" removido.`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleSavePreset = async () => {
    if (!newPresetName.trim()) return;
    try {
      const next = await window.mausteam.saveModPreset(game.id, newPresetName.trim());
      setModPresets(next);
      setNewPresetName('');
      onNotify('success', 'Preset de mods salvo (e sincronizado com o Cofre)!');
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleApplyPreset = async (preset: ModPreset) => {
    setBusy(true);
    try {
      const updated = await window.mausteam.applyModPreset(game.id, preset.id);
      setModsState((prev) => ({ ...prev, mods: updated }));
      onNotify('success', `Preset "${preset.name}" aplicado!`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePreset = async (presetId: string) => {
    try {
      const next = await window.mausteam.deleteModPreset(game.id, presetId);
      setModPresets(next);
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleReinstallFromLockfile = async () => {
    setBusy(true);
    try {
      const res = await window.mausteam.reinstallModsFromLockfile(game.id);
      await loadDetails();
      const summary = `${res.installed.length} baixado(s), ${res.skipped.length} já instalado(s)${
        res.failed.length > 0 ? `, ${res.failed.length} com erro` : ''
      }.`;
      onNotify(res.failed.length > 0 ? 'info' : 'success', `Lockfile processado: ${summary}`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleInstallModFromUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modUrlInput.trim()) return;
    setBusy(true);
    try {
      const res = await window.mausteam.installModFromUrl(game.id, modUrlInput.trim());
      setModUrlInput('');
      setModsState((prev) => ({ ...prev, exists: true, mode: res.mode, mods: res.mods }));
      await loadDetails();
      onNotify('success', `Mod "${res.installedName}" baixado, instalado e ativado!`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleOpenModConfig = async (fileName: string) => {
    try {
      const loaded = await window.mausteam.loadModConfig(game.id, fileName);
      setActiveModConfig(loaded);
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleSaveModConfig = async (
    values: Record<string, Record<string, string | number | boolean>>
  ) => {
    if (!activeModConfig) return;
    await window.mausteam.saveModConfig(game.id, activeModConfig.modFileName, values);
    onNotify('success', `Configurações de "${activeModConfig.modName}" salvas em ${activeModConfig.iniFile}!`);
  };

  const handleCheckModUpdates = async () => {
    setCheckingModUpdates(true);
    try {
      const list = await window.mausteam.checkModUpdates(game.id);
      const map: Record<string, ModUpdateCheckResult> = {};
      for (const item of list) map[item.fileName] = item;
      setModUpdates(map);
      const count = list.filter((i) => i.hasUpdate).length;
      onNotify(
        count > 0 ? 'info' : 'success',
        count > 0
          ? `${count} atualização(ões) de mod disponível(is)!`
          : list.length === 0
            ? 'Nenhum mod com UpdateServer configurado.'
            : 'Todos os mods com UpdateServer estão atualizados!'
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setCheckingModUpdates(false);
    }
  };

  const handleUpdateModFromServer = async (fileName: string) => {
    setBusy(true);
    try {
      const res = await window.mausteam.updateModFromServer(game.id, fileName);
      await loadDetails();
      setModUpdates((prev) => {
        const next = { ...prev };
        delete next[fileName];
        return next;
      });
      onNotify('success', `Mod atualizado (${res.updatedFiles} arquivo(s) baixado(s))!`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSaveRedirection = async () => {
    if (!hedgeEnv) return;
    try {
      const next = await window.mausteam.setSaveRedirection(game.id, !hedgeEnv.saveRedirectionEnabled);
      setHedgeEnv((prev) => (prev ? { ...prev, saveRedirectionEnabled: next } : prev));
      onNotify('info', `Save Redirection ${next ? 'ativado' : 'desativado'} no cpkredir.ini.`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleInstallHe2Loader = async () => {
    setBusy(true);
    try {
      const res = await window.mausteam.installHe2ModLoader(game.id);
      await loadDetails();
      onNotify('success', `HE2ModLoader (${res.version}) instalado em ${res.dllPath}!`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveHe2Loader = async () => {
    if (!window.confirm('Remover d3d11.dll (HE2ModLoader) da pasta do jogo?')) return;
    try {
      await window.mausteam.removeHe2ModLoader(game.id);
      await loadDetails();
      onNotify('info', 'HE2ModLoader removido — jogo voltou ao modo vanilla.');
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleToggleProtocol = async () => {
    if (!hedgeEnv) return;
    try {
      const ok = await window.mausteam.registerHedgeMmProtocol(!hedgeEnv.protocolRegistered);
      await loadDetails();
      onNotify(
        ok ? 'success' : 'info',
        !hedgeEnv.protocolRegistered
          ? 'Protocolo hedgemm:// registrado! Botões "1-Click Install" do GameBanana agora abrem no MauSteam.'
          : 'Protocolo hedgemm:// desregistrado.'
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleOpenHmm = async () => {
    setBusy(true);
    try {
      const res = await window.mausteam.openOrDownloadHmm();
      await loadDetails();
      onNotify(
        'success',
        res.downloaded
          ? `HedgeModManager (${res.version}) baixado e aberto para editar Codes!`
          : 'Abrindo HedgeModManager (Codes / Codes.dll)...'
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveModMeta = async (fileName: string) => {
    try {
      const updated = await window.mausteam.updateModMetadata(game.id, fileName, {
        sourceUrl: modUrlDraft,
        version: modVersionDraft,
      });
      setModsState((prev) => ({ ...prev, mods: updated }));
      setEditingMod(null);
      onNotify('success', 'Metadados salvos em mods.lock.json.');
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleOpenModsDir = async () => {
    try {
      const dir = await window.mausteam.ensureModsDir(game.id);
      await window.mausteam.openPath(dir);
      await loadDetails();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleCheckGitHub = async () => {
    if (!game.github?.repo) return;
    setCheckingRelease(true);
    try {
      const info = await window.mausteam.fetchGitHubRelease(game.github.repo);
      setReleaseInfo(info);
      const firstZip = info.assets.find((a) => a.name.toLowerCase().endsWith('.zip'));
      setSelectedAssetName(firstZip?.name || info.assets[0]?.name || '');
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setCheckingRelease(false);
    }
  };

  const handleUpdateFromGitHub = async () => {
    setBusy(true);
    try {
      const res = await window.mausteam.updateGameFromGitHub(game.id, selectedAssetName || undefined);
      await Promise.all([loadDetails(), onRefreshState()]);
      onNotify(
        'success',
        `${game.name} atualizado para ${res.release.tagName}! Saves, configs e mods foram preservados.`
      );
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleChangeCoverPhoto = async () => {
    const picked = await window.mausteam.pickFile([
      { name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'] },
    ]);
    if (!picked) return;
    try {
      await window.mausteam.setGameCoverFromFile(game.id, picked);
      await onRefreshState();
      onNotify('success', 'Foto de capa atualizada e salva no Cofre!');
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const reasonLabel: Record<SnapshotMeta['reason'], string> = {
    manual: 'Manual',
    'auto-exit': 'Auto (ao fechar)',
    'pre-update': 'Pré-atualização',
    'pre-restore': 'Segurança pré-restauro',
    import: 'Importado',
  };

  const isSyncOnly = game.managementMode === 'sync-only';
  const hasExecutable = Boolean(game.executable && game.executable.trim());
  const isExternalUri = /^(steam|com\.epicgames\.launcher):\/\//i.test(game.executable || '');

  return (
    <div>
      <div style={{ marginBottom: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <button className="btn btn-ghost btn-sm" onClick={onBack}>
          <ArrowLeft size={16} /> Voltar para Biblioteca
        </button>
        <div className="toolbar">
          <button
            className="btn btn-sm"
            onClick={() => onToggleFavorite(game)}
            title={game.favorite ? 'Remover dos favoritos' : 'Marcar como favorito'}
          >
            <Star
              size={14}
              color={game.favorite ? '#fbbf24' : 'currentColor'}
              fill={game.favorite ? '#fbbf24' : 'none'}
            />{' '}
            {game.favorite ? 'Favorito' : 'Favoritar'}
          </button>
          <button className="btn btn-sm" onClick={handleChangeCoverPhoto}>
            <Image size={14} /> Alterar Foto
          </button>
          {game.installDir && (
            <button className="btn btn-sm" onClick={() => window.mausteam.openPath(game.installDir)}>
              <FolderOpen size={14} /> Abrir Pasta do Jogo
            </button>
          )}
          <button className="btn btn-sm" onClick={onEdit}>
            <Edit3 size={14} /> Editar
          </button>
          <button
            className="btn btn-danger btn-sm"
            onClick={async () => {
              if (window.confirm(`Remover "${game.name}" da biblioteca? (Os arquivos do jogo e backups no cofre NÃO serão apagados)`)) {
                await onDelete();
              }
            }}
          >
            <Trash2 size={14} /> Remover
          </button>
        </div>
      </div>

      {/* Hero Banner */}
      <div className="hero-banner" style={getCoverStyle(game.coverColor, game.coverUrl)}>
        <div className="hero-content">
          <div>
            <div className="tags-row" style={{ marginBottom: 10 }}>
              {isSyncOnly && <span className="tag tag-accent">Saves, Configs & Mods</span>}
              {game.tags.map((t) => (
                <span key={t} className="tag" style={{ background: 'rgba(15, 23, 42, 0.55)', color: '#f8fafc' }}>
                  {t}
                </span>
              ))}
              {game.github?.installedVersion && (
                <span className="tag tag-accent">{game.github.installedVersion}</span>
              )}
            </div>
            <h1 className="hero-title">{game.name}</h1>
            {game.subtitle && <p className="hero-sub">{game.subtitle}</p>}

            <div className="hero-stats">
              {!isSyncOnly && (
                <span className="hero-stat">
                  <Clock size={14} /> Tempo jogado: <strong>{formatPlaytime(game.playtimeSeconds)}</strong>
                </span>
              )}
              <span className="hero-stat">
                <CloudUpload size={14} /> Último backup: <strong>{formatDateTime(game.lastBackupAt)}</strong>
              </span>
              {game.installDir && (
                <span className="hero-stat">
                  <HardDrive size={14} /> <span className="mono">{game.installDir}</span>
                </span>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {hasExecutable && (
              <button className="btn btn-play" disabled={isRunning} onClick={handleLaunch}>
                <Play size={18} fill="currentColor" />
                {isRunning ? 'Em execução...' : isExternalUri ? 'Abrir pela Steam' : 'Jogar'}
              </button>
            )}
            <button
              className={hasExecutable ? 'btn' : 'btn btn-play'}
              disabled={busy}
              onClick={handleBackupNow}
            >
              <CloudUpload size={16} /> Backup Agora
            </button>
          </div>
        </div>
      </div>

      {/* Pending newer snapshot from another PC */}
      {pendingRemoteSnapshot && (
        <div
          className="panel"
          style={{
            marginBottom: 18,
            padding: '13px 18px',
            borderColor: 'rgba(16, 185, 129, 0.55)',
            background: 'rgba(16, 185, 129, 0.1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 14,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ fontSize: 13 }}>
            <strong style={{ color: '#6ee7b7' }}>
              Novo save disponível de {pendingRemoteSnapshot.machineName}!
            </strong>{' '}
            Salvo em {formatDateTime(pendingRemoteSnapshot.createdAt)} ({pendingRemoteSnapshot.filesCount}{' '}
            arquivo(s)).{' '}
            {hasExecutable && 'Ao clicar em Jogar ele será restaurado automaticamente (ou clique ao lado).'}
          </div>
          <button
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={() => handleRestore(pendingRemoteSnapshot.id)}
          >
            <RotateCcw size={14} /> Restaurar Agora
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="tabs">
        <button className={`tab-btn ${tab === 'saves' ? 'active' : ''}`} onClick={() => setTab('saves')}>
          <Save size={15} /> Saves & Configs ({snapshots.length})
        </button>
        <button className={`tab-btn ${tab === 'mods' ? 'active' : ''}`} onClick={() => setTab('mods')}>
          <Puzzle size={15} /> Mods ({modsState.mods.length})
        </button>
        <button className={`tab-btn ${tab === 'updates' ? 'active' : ''}`} onClick={() => setTab('updates')}>
          <GitBranch size={15} /> Atualizações GitHub
        </button>
        <button className={`tab-btn ${tab === 'info' ? 'active' : ''}`} onClick={() => setTab('info')}>
          <Package size={15} /> Portabilidade & Notas
        </button>
      </div>

      {/* TAB: SAVES & CONFIGS */}
      {tab === 'saves' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.15fr', gap: 18 }}>
          <div className="panel">
            <div className="panel-header">
              <h3 className="panel-title">
                <HardDrive size={16} /> Caminhos Monitorados Neste PC
              </h3>
              <button className="btn btn-sm" onClick={loadDetails}>
                <RefreshCw size={13} /> Atualizar
              </button>
            </div>

            {pathStatuses.length === 0 ? (
              <p style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
                Nenhum caminho de save/config configurado. Clique em <strong>Editar</strong> para mapear.
              </p>
            ) : (
              <div className="list-stack">
                {pathStatuses.map((st) => (
                  <div key={st.mapping.id} className="list-row">
                    <div className="list-row-main">
                      <div className="list-row-title">
                        <span
                          className={`tag ${
                            st.mapping.kind === 'save'
                              ? 'tag-success'
                              : st.mapping.kind === 'config'
                                ? 'tag-accent'
                                : 'tag-warning'
                          }`}
                        >
                          {st.mapping.kind.toUpperCase()}
                        </span>
                        {st.mapping.label}
                      </div>
                      <div className="list-row-sub mono">{st.resolvedPath}</div>
                      <div className="list-row-sub">
                        {st.exists ? (
                          <span style={{ color: '#6ee7b7' }}>
                            Encontrado • {st.filesCount} arquivo(s) • {formatBytes(st.totalBytes)}
                          </span>
                        ) : (
                          <span style={{ color: '#fbbf24' }}>
                            Ainda não existe neste PC (criado ao abrir o jogo ou restaurar um backup)
                          </span>
                        )}
                      </div>
                    </div>
                    {st.exists && st.mapping.kind !== 'registry' && (
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          window.mausteam.openPath(
                            st.isDirectory
                              ? st.resolvedPath
                              : st.resolvedPath.replace(/[\\/][^\\/]+$/, '')
                          )
                        }
                        title="Abrir no Explorer"
                      >
                        <FolderOpen size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="panel">
            <div className="panel-header">
              <h3 className="panel-title">
                <History size={16} /> Snapshots no Cofre (Sync entre PCs)
              </h3>
              <button className="btn btn-primary btn-sm" disabled={busy} onClick={handleBackupNow}>
                <CloudUpload size={13} /> Novo Snapshot
              </button>
            </div>

            {snapshots.length === 0 ? (
              <div style={{ color: 'var(--text-secondary)', fontSize: 13, padding: '12px 0' }}>
                Nenhum snapshot salvo ainda. Clique em <strong>Novo Snapshot</strong> ou feche o jogo após jogar para salvar automaticamente no seu Cofre.
              </div>
            ) : (
              <div className="list-stack">
                {snapshots.map((snap) => (
                  <div key={snap.id} className="list-row">
                    <div className="list-row-main">
                      <div className="list-row-title">
                        <CheckCircle2 size={15} color="#10b981" />
                        {formatDateTime(snap.createdAt)}
                        <span className="tag">{reasonLabel[snap.reason]}</span>
                      </div>
                      <div className="list-row-sub">
                        PC: <strong>{snap.machineName}</strong> • {snap.filesCount} arquivo(s) •{' '}
                        {formatBytes(snap.totalBytes)}
                      </div>
                      {snap.note && <div className="list-row-sub">{snap.note}</div>}
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() => handleRestore(snap.id)}
                        title="Restaurar este snapshot neste PC"
                      >
                        <RotateCcw size={13} /> Restaurar
                      </button>
                      <button
                        className="btn btn-danger btn-sm"
                        disabled={busy}
                        onClick={() => handleDeleteSnapshot(snap.id)}
                        title="Excluir snapshot"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: MODS */}
      {tab === 'mods' && (
        <div className="panel">
          <div className="panel-header" style={{ flexWrap: 'wrap' }}>
            <div>
              <h3 className="panel-title">
                <Puzzle size={16} /> Gerenciador de Mods
                <span className={`tag ${modsState.mode === 'hedgemod' ? 'tag-success' : 'tag-accent'}`}>
                  {modsState.mode === 'hedgemod'
                    ? 'HedgeMod (ModsDB.ini + cpkredir.ini automáticos)'
                    : 'Modo Direto (Pasta de Mods)'}
                </span>
              </h3>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                {modsState.modsDir ? (
                  <span className="mono">{modsState.modsDir}</span>
                ) : (
                  'Nenhuma pasta de mods mapeada neste jogo.'
                )}
              </div>
            </div>
            <div className="toolbar">
              <div style={{ display: 'inline-flex', gap: 4, background: 'rgba(11,15,23,0.65)', padding: 3, borderRadius: 10, border: '1px solid var(--border)' }}>
                <button
                  className={`btn btn-sm ${modsSubTab === 'installed' ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setModsSubTab('installed')}
                >
                  Instalados ({modsState.mods.length})
                </button>
                <button
                  className={`btn btn-sm ${modsSubTab === 'browse' ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setModsSubTab('browse')}
                >
                  🍌 Explorar GameBanana
                </button>
              </div>
              {modsSubTab === 'installed' && modsState.modsDir && (
                <>
                  <button className="btn btn-primary btn-sm" disabled={busy} onClick={handleInstallModFile}>
                    <Plus size={14} /> Adicionar Mod (.zip/.rar/.dll)
                  </button>
                  <button className="btn btn-sm" disabled={busy} onClick={handleInstallModFolder}>
                    <FolderPlus size={14} /> Adicionar Pasta
                  </button>
                  <button className="btn btn-sm" disabled={busy} onClick={handleReinstallFromLockfile}>
                    <Download size={14} /> Baixar do Lockfile
                  </button>
                  <button className="btn btn-sm" onClick={handleOpenModsDir}>
                    <FolderOpen size={14} /> Abrir Pasta
                  </button>
                </>
              )}
              {modsSubTab === 'installed' && (
                <button className="btn btn-sm" onClick={loadDetails}>
                  <RefreshCw size={14} /> Re-escanear
                </button>
              )}
            </div>
          </div>

          {modsSubTab === 'browse' ? (
            !modsState.modsDir ? (
              <p style={{ color: 'var(--text-secondary)' }}>
                Configure primeiro um caminho do tipo <strong>Mods</strong> clicando em <strong>Editar</strong> para poder instalar mods direto do GameBanana.
              </p>
            ) : (
              <GameBananaBrowser
                game={game}
                installedMods={modsState.mods}
                onModInstalled={async () => {
                  await Promise.all([loadDetails(), onRefreshState()]);
                }}
                onNotify={onNotify}
              />
            )
          ) : (
          <>

          {modsState.mode === 'hedgemod' && hedgeEnv && (
            <div
              style={{
                background: 'rgba(16, 185, 129, 0.08)',
                border: '1px solid rgba(16, 185, 129, 0.28)',
                borderRadius: 12,
                padding: '12px 14px',
                marginBottom: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 12.5, color: '#a7f3d0' }}>
                  <strong>Integração HedgeMod ativa</strong> — gera <span className="mono">ModsDB.ini</span> +{' '}
                  <span className="mono">cpkredir.ini</span> automaticamente.
                  {hedgeEnv.loaderType === 'embedded' && (
                    <span className="tag tag-success" style={{ marginLeft: 8 }}>Loader Embutido</span>
                  )}
                  {hedgeEnv.loaderType === 'he2-d3d11' && (
                    <span className={`tag ${hedgeEnv.loaderInstalled ? 'tag-success' : 'tag-warning'}`} style={{ marginLeft: 8 }}>
                      {hedgeEnv.loaderInstalled ? 'HE2ModLoader (d3d11.dll) Instalado' : 'HE2ModLoader Não Instalado'}
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {hedgeEnv.loaderType === 'he2-d3d11' && (
                    hedgeEnv.loaderInstalled ? (
                      <button className="btn btn-danger btn-sm" disabled={busy} onClick={handleRemoveHe2Loader}>
                        Remover Loader
                      </button>
                    ) : (
                      <button className="btn btn-primary btn-sm" disabled={busy} onClick={handleInstallHe2Loader}>
                        <Download size={13} /> Instalar HE2ModLoader (d3d11.dll)
                      </button>
                    )
                  )}
                  <button className="btn btn-sm" disabled={checkingModUpdates} onClick={handleCheckModUpdates}>
                    <RefreshCw size={13} /> {checkingModUpdates ? 'Checando...' : 'Atualizar Mods (UpdateServer)'}
                  </button>
                  <button className="btn btn-sm" onClick={handleToggleSaveRedirection}>
                    Save Redirection: <strong>{hedgeEnv.saveRedirectionEnabled ? 'ON' : 'OFF'}</strong>
                  </button>
                  <button className="btn btn-sm" onClick={handleToggleProtocol}>
                    1-Click GameBanana: <strong>{hedgeEnv.protocolRegistered ? 'ON' : 'OFF'}</strong>
                  </button>
                  <button className="btn btn-sm" disabled={busy} onClick={handleOpenHmm} title="Abre o HedgeModManager para compilar Codes C# (Codes.dll)">
                    <Wrench size={13} /> {hedgeEnv.hmmExecutablePath ? 'Abrir HMM (Codes)' : 'Baixar HMM (Codes)'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Install Mod via URL (GameBanana / GitHub / Direct) */}
          {modsState.modsDir && (
            <form
              onSubmit={handleInstallModFromUrl}
              style={{ display: 'flex', gap: 8, marginBottom: 14 }}
            >
              <input
                className="input"
                value={modUrlInput}
                onChange={(e) => setModUrlInput(e.target.value)}
                placeholder="Instalar mod via URL — cole link do GameBanana (https://gamebanana.com/mods/...), GitHub ou .zip direto"
              />
              <button className="btn btn-primary btn-sm" type="submit" disabled={busy || !modUrlInput.trim()}>
                <Download size={14} /> Instalar da URL
              </button>
            </form>
          )}

          {/* Mod Presets Bar */}
          {modsState.modsDir && (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 12,
                background: 'rgba(11, 15, 23, 0.55)',
                border: '1px solid var(--border)',
                marginBottom: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 13 }}>Presets de Mods (troque combinações em 1 clique)</strong>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    style={{ width: 210, padding: '5px 10px', fontSize: 12.5 }}
                    placeholder="Nome do preset (ex.: Super Sonic)"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                  />
                  <button
                    className="btn btn-sm"
                    disabled={!newPresetName.trim()}
                    onClick={handleSavePreset}
                  >
                    <Save size={13} /> Salvar Atual
                  </button>
                </div>
              </div>
              {modPresets.length > 0 && (
                <div className="tags-row">
                  {modPresets.map((preset) => (
                    <div
                      key={preset.id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        background: 'rgba(59, 130, 246, 0.14)',
                        border: '1px solid rgba(59, 130, 246, 0.3)',
                        borderRadius: 99,
                        padding: '3px 8px',
                      }}
                    >
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ border: 'none', background: 'transparent', color: '#93c5fd', fontSize: 12, fontWeight: 600 }}
                        disabled={busy}
                        onClick={() => handleApplyPreset(preset)}
                        title={`Aplicar preset (${preset.enabledFileNames.length} mods ativos)`}
                      >
                        {preset.name} ({preset.enabledFileNames.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePreset(preset.id)}
                        style={{ border: 'none', background: 'transparent', color: '#94a3b8', fontSize: 11 }}
                        title="Excluir preset"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {!modsState.modsDir ? (
            <p style={{ color: 'var(--text-secondary)' }}>
              Adicione um caminho do tipo <strong>Mods</strong> clicando em <strong>Editar</strong>.
            </p>
          ) : modsState.mods.length === 0 ? (
            <div className="empty-state" style={{ padding: 32 }}>
              <Puzzle size={32} />
              <h3>Nenhum mod instalado ainda</h3>
              <p style={{ marginBottom: 14 }}>
                Clique em <strong>Adicionar Mod (.zip/.rar/.dll)</strong> ou <strong>Adicionar Pasta</strong> para instalar direto pelo MauSteam.
              </p>
              <button className="btn btn-primary btn-sm" disabled={busy} onClick={handleInstallModFile}>
                <Plus size={14} /> Adicionar Primeiro Mod
              </button>
            </div>
          ) : (
            <div className="list-stack">
              {modsState.mods.map((mod, idx) => {
                const isEditing = editingMod === mod.fileName;
                return (
                  <div key={mod.fileName} className="list-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                        <button
                          type="button"
                          className={`switch ${mod.enabled ? 'on' : ''}`}
                          onClick={() => handleToggleMod(mod)}
                          title={mod.enabled ? 'Desativar mod' : 'Ativar mod'}
                        >
                          <span className="switch-thumb" />
                        </button>
                        <div style={{ minWidth: 0 }}>
                          <div className="list-row-title" style={{ flexWrap: 'wrap' }}>
                            <span style={{ opacity: mod.enabled ? 1 : 0.55 }}>{mod.name}</span>
                            {mod.hasModIni ? (
                              <span className="tag tag-success">mod.ini</span>
                            ) : (
                              <span className="tag">{mod.isDirectory ? 'Pasta' : 'Arquivo'}</span>
                            )}
                            {mod.version && <span className="tag tag-accent">v{mod.version}</span>}
                            {mod.author && <span className="tag">por {mod.author}</span>}
                          </div>
                          {mod.description && (
                            <div className="list-row-sub" style={{ color: 'var(--text-secondary)' }}>
                              {mod.description}
                            </div>
                          )}
                          <div className="list-row-sub">
                            {formatBytes(mod.sizeBytes)}
                            {mod.sourceUrl && (
                              <>
                                {' • '}
                                <a
                                  href={mod.sourceUrl}
                                  onClick={(e) => {
                                    e.preventDefault();
                                    window.mausteam.openExternal(mod.sourceUrl!);
                                  }}
                                  style={{ color: '#60a5fa', textDecoration: 'none' }}
                                >
                                  Link de origem <ExternalLink size={11} style={{ verticalAlign: 'middle' }} />
                                </a>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                        {modUpdates[mod.fileName]?.hasUpdate && (
                          <button
                            className="btn btn-primary btn-sm"
                            disabled={busy}
                            onClick={() => handleUpdateModFromServer(mod.fileName)}
                            title={`Atualizar para v${modUpdates[mod.fileName].latestVersion}`}
                          >
                            <Download size={13} /> v{modUpdates[mod.fileName].latestVersion}
                          </button>
                        )}
                        {mod.configSchemaFile && (
                          <button
                            className="btn btn-sm"
                            onClick={() => handleOpenModConfig(mod.fileName)}
                            title="Configurar opções deste mod (ConfigSchema)"
                          >
                            <Sliders size={13} /> Configurar
                          </button>
                        )}
                        <button
                          className="btn btn-sm"
                          disabled={idx === 0}
                          onClick={() => handleReorderMod(mod.fileName, 'up')}
                          title="Subir prioridade"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          className="btn btn-sm"
                          disabled={idx === modsState.mods.length - 1}
                          onClick={() => handleReorderMod(mod.fileName, 'down')}
                          title="Descer prioridade"
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={() => {
                            if (isEditing) {
                              setEditingMod(null);
                            } else {
                              setEditingMod(mod.fileName);
                              setModUrlDraft(mod.sourceUrl || '');
                              setModVersionDraft(mod.version || '');
                            }
                          }}
                        >
                          <Edit3 size={13} /> Link
                        </button>
                        <button
                          className="btn btn-danger btn-sm"
                          onClick={() => handleDeleteMod(mod)}
                          title="Remover mod"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <div
                        style={{
                          marginTop: 10,
                          paddingTop: 10,
                          borderTop: '1px solid var(--border)',
                          display: 'grid',
                          gridTemplateColumns: '1fr 140px auto',
                          gap: 8,
                        }}
                      >
                        <input
                          className="input"
                          placeholder="URL do mod (GameBanana, GitHub, etc.) para o lockfile"
                          value={modUrlDraft}
                          onChange={(e) => setModUrlDraft(e.target.value)}
                        />
                        <input
                          className="input"
                          placeholder="Versão (ex.: 1.2)"
                          value={modVersionDraft}
                          onChange={(e) => setModVersionDraft(e.target.value)}
                        />
                        <button className="btn btn-primary btn-sm" onClick={() => handleSaveModMeta(mod.fileName)}>
                          Salvar
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          </>
          )}
        </div>
      )}

      {/* TAB: GITHUB UPDATES */}
      {tab === 'updates' && (
        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">
              <GitBranch size={16} /> Atualizações via GitHub Releases
            </h3>
            {game.github?.repo && (
              <div className="toolbar">
                <button
                  className="btn btn-sm"
                  onClick={() => window.mausteam.openExternal(`https://github.com/${game.github!.repo}/releases`)}
                >
                  <ExternalLink size={13} /> Abrir GitHub
                </button>
                <button className="btn btn-primary btn-sm" disabled={checkingRelease} onClick={handleCheckGitHub}>
                  <RefreshCw size={13} /> {checkingRelease ? 'Consultando...' : 'Verificar Última Release'}
                </button>
              </div>
            )}
          </div>

          {!game.github?.repo ? (
            <p style={{ color: 'var(--text-secondary)' }}>
              Este jogo ainda não está vinculado a um repositório GitHub. Clique em <strong>Editar</strong> e informe{' '}
              <span className="mono">dono/repositorio</span> (ex.: <span className="mono">hedge-dev/UnleashedRecomp</span>) para receber atualizações seguras que preservam seus saves.
            </p>
          ) : (
            <div className="list-stack">
              <div className="list-row">
                <div>
                  <div className="list-row-title">Repositório vinculado: {game.github.repo}</div>
                  <div className="list-row-sub">
                    Versão instalada: <strong>{game.github.installedVersion || 'Desconhecida (importado localmente)'}</strong>
                  </div>
                </div>
              </div>

              {releaseInfo && (
                <div className="panel" style={{ background: 'rgba(11, 15, 23, 0.55)' }}>
                  <div className="panel-header">
                    <div>
                      <div className="list-row-title">
                        Última Release: {releaseInfo.name} <span className="tag tag-accent">{releaseInfo.tagName}</span>
                      </div>
                      <div className="list-row-sub">Publicada em {formatDateTime(releaseInfo.publishedAt)}</div>
                    </div>
                  </div>

                  <div style={{ marginBottom: 12 }}>
                    <label className="field-label">Pacote (.zip) para baixar e extrair</label>
                    <select
                      className="select"
                      value={selectedAssetName}
                      onChange={(e) => setSelectedAssetName(e.target.value)}
                    >
                      {releaseInfo.assets.map((asset) => (
                        <option key={asset.name} value={asset.name}>
                          {asset.name} ({formatBytes(asset.size)})
                        </option>
                      ))}
                    </select>
                  </div>

                  <button className="btn btn-primary" disabled={busy || !selectedAssetName} onClick={handleUpdateFromGitHub}>
                    <Download size={15} /> Atualizar Jogo (Preservando Saves & Configs)
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB: PORTABILIDADE & NOTAS */}
      {tab === 'info' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* External Backup URL Card (ideal for 9GB+ games) */}
          <div className="panel" style={{ borderColor: 'rgba(16, 185, 129, 0.35)' }}>
            <div className="panel-header">
              <h3 className="panel-title">
                <ExternalLink size={16} color="#10b981" /> Link de Backup Externo (Ideal para Jogos Grandes 5 GB+)
              </h3>
              {game.backupUrl && <span className="tag tag-success">Link salvo no Cofre</span>}
            </div>
            <p style={{ color: 'var(--text-secondary)', fontSize: 13, marginBottom: 12 }}>
              Para jogos pesados (como <strong>Sonic Unleashed Recompiled ~9 GB</strong>), suba o <span className="mono">.zip</span> pronto no Google Drive, MEGA, Dropbox, Cloudflare R2 ou servidor próprio e salve o link aqui. Ele sincroniza no <span className="mono">profile.json</span> do Cofre sem ocupar espaço no GitHub/OneDrive.
            </p>
            <div className="input-with-btn" style={{ marginBottom: 10 }}>
              <input
                className="input mono"
                value={backupUrlDraft}
                onChange={(e) => setBackupUrlDraft(e.target.value)}
                placeholder="https://drive.google.com/file/d/... ou link direto .zip"
              />
              <button className="btn btn-primary" onClick={handleSaveBackupUrl}>
                <Save size={14} /> Salvar Link
              </button>
              {game.backupUrl && (
                <button
                  className="btn"
                  onClick={() => window.mausteam.openExternal(game.backupUrl!)}
                >
                  <ExternalLink size={14} /> Abrir Link
                </button>
              )}
            </div>
          </div>

          {!isSyncOnly && game.installDir && (
          <div className="panel" style={{ borderColor: 'rgba(59, 130, 246, 0.35)' }}>
            <div className="panel-header">
              <h3 className="panel-title">
                <HardDrive size={16} color="#60a5fa" /> Salvar Jogo Completo no Cofre (Build Portátil)
              </h3>
              {buildInfo?.buildMeta && (
                <span className="tag tag-success">
                  No Cofre ({formatBytes(buildInfo.buildMeta.archiveBytes)})
                </span>
              )}
            </div>

            <p style={{ color: 'var(--text-secondary)', fontSize: 13, marginBottom: 14 }}>
              Compacta a pasta inteira do jogo (<span className="mono">{game.installDir}</span> —{' '}
              <strong>{formatBytes(buildInfo?.installSizeBytes || 0)}</strong> em{' '}
              {buildInfo?.installFilesCount || 0} arquivo(s)) dentro do Cofre como{' '}
              <span className="mono">game-build.zip</span> (streaming ZIP64, suporta jogos acima de 2 GB). Assim, ao trocar de PC, você instala o jogo pronto + saves com 1 clique, sem precisar procurar links ou refazer patchers!
            </p>

            {buildInfo?.buildMeta && (
              <div className="list-row" style={{ marginBottom: 14 }}>
                <div className="list-row-main">
                  <div className="list-row-title">
                    <CheckCircle2 size={15} color="#10b981" /> Build salva em{' '}
                    {formatDateTime(buildInfo.buildMeta.createdAt)}
                  </div>
                  <div className="list-row-sub">
                    PC: <strong>{buildInfo.buildMeta.machineName}</strong> • Original:{' '}
                    {formatBytes(buildInfo.buildMeta.originalBytes)} → Compactado:{' '}
                    <strong>{formatBytes(buildInfo.buildMeta.archiveBytes)}</strong>
                  </div>
                </div>
                <button className="btn btn-danger btn-sm" disabled={archivingBuild} onClick={handleDeleteBuild}>
                  <Trash2 size={13} /> Remover do Cofre
                </button>
              </div>
            )}

            <button
              className="btn btn-primary"
              disabled={archivingBuild || busy}
              onClick={handleArchiveBuild}
            >
              <CloudUpload size={15} />
              {archivingBuild
                ? 'Compactando jogo para o Cofre...'
                : buildInfo?.buildMeta
                  ? 'Atualizar Build Completa no Cofre'
                  : 'Salvar Jogo Completo no Cofre'}
            </button>
          </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
            <div className="panel">
              <div className="panel-header">
                <h3 className="panel-title">
                  <Archive size={16} /> Exportar Pacote Portátil (.maupack)
                </h3>
              </div>
              <p style={{ color: 'var(--text-secondary)', fontSize: 13, marginBottom: 14 }}>
                Gera um arquivo único (<span className="mono">.maupack</span> / zip) com os saves, configs, perfil do jogo e{' '}
                <span className="mono">mods.lock.json</span>. Ideal para levar num pendrive ou enviar para outro PC e importar com 1 clique.
              </p>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginBottom: 16,
                  fontSize: 13,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={includeModsOnExport}
                  onChange={(e) => setIncludeModsOnExport(e.target.checked)}
                />
                Incluir também os arquivos físicos da pasta de mods (pode deixar o pacote grande)
              </label>

              <button className="btn btn-primary" disabled={busy} onClick={handleExportMaupack}>
                <Archive size={15} /> Exportar .maupack
              </button>
            </div>

            <div className="panel">
              <div className="panel-header">
                <h3 className="panel-title">Detalhes & Notas do Port</h3>
              </div>
              <div className="list-stack" style={{ fontSize: 13 }}>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Executável: </span>
                  <span className="mono">{game.executable}</span>
                </div>
                {game.launchArgs && (
                  <div>
                    <span style={{ color: 'var(--text-muted)' }}>Argumentos: </span>
                    <span className="mono">{game.launchArgs}</span>
                  </div>
                )}
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Última vez jogado: </span>
                  {formatDateTime(game.lastPlayedAt)}
                </div>
                {game.notes && (
                  <div
                    style={{
                      marginTop: 6,
                      padding: 12,
                      borderRadius: 10,
                      background: 'rgba(11, 15, 23, 0.55)',
                      border: '1px solid var(--border)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {game.notes}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Mod ConfigSchema Visual Modal */}
      {activeModConfig && (
        <ModConfigModal
          config={activeModConfig}
          onSave={handleSaveModConfig}
          onClose={() => setActiveModConfig(null)}
        />
      )}
    </div>
  );
};
