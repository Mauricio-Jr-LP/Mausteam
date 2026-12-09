import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Compass,
  Gamepad2,
  HardDrive,
  Info,
  Library,
  Play,
  Plus,
  Search,
  Settings,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  CatalogManifest,
  GameEntry,
  InstallProgressEvent,
  SnapshotMeta,
} from '../shared/types';
import { CatalogView } from './components/CatalogView';
import { GameDetail } from './components/GameDetail';
import { GameModal } from './components/GameModal';
import { SettingsView } from './components/SettingsView';
import { VaultView } from './components/VaultView';
import { formatDateTime, formatPlaytime, getCoverStyle } from './utils/format';

type NavTab = 'library' | 'catalog' | 'vault' | 'settings';

interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

export default function App() {
  const [nav, setNav] = useState<NavTab>('library');
  const [games, setGames] = useState<GameEntry[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [catalog, setCatalog] = useState<CatalogManifest[]>([]);
  const [runningIds, setRunningIds] = useState<Set<string>>(new Set());
  const [pendingSyncByGameId, setPendingSyncByGameId] = useState<Record<string, SnapshotMeta>>({});
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [modalInitial, setModalInitial] = useState<Partial<GameEntry> | null>(null);
  const [installProgress, setInstallProgress] = useState<InstallProgressEvent | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((type: ToastItem['type'], message: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5200);
  }, []);

  const refreshState = useCallback(async () => {
    const [state, cat] = await Promise.all([
      window.mausteam.getState(),
      window.mausteam.getCatalog(),
    ]);
    setSettings(state.settings);
    setGames(state.games);
    setRunningIds(new Set(state.runningGameIds));
    setPendingSyncByGameId(state.pendingSyncByGameId || {});
    setCatalog(cat);
  }, []);

  useEffect(() => {
    refreshState();

    const offRunning = window.mausteam.onRunningChanged((ev) => {
      setRunningIds((prev) => {
        const next = new Set(prev);
        if (ev.running) next.add(ev.gameId);
        else next.delete(ev.gameId);
        return next;
      });
      if (!ev.running) {
        refreshState();
        if (ev.error) {
          notify('error', ev.error);
        } else if (ev.backupTriggered) {
          notify('success', 'Jogo encerrado — backup automático dos saves e configs salvo no Cofre!');
        }
      }
    });

    const offProgress = window.mausteam.onInstallProgress((ev) => {
      setInstallProgress(ev);
      if (ev.stage === 'done' || ev.stage === 'error') {
        setTimeout(() => {
          setInstallProgress((current) => (current?.taskId === ev.taskId ? null : current));
        }, 4500);
      }
    });

    return () => {
      offRunning();
      offProgress();
    };
  }, [refreshState, notify]);

  const selectedGame = useMemo(
    () => games.find((g) => g.id === selectedGameId) || null,
    [games, selectedGameId]
  );

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return games;
    return games.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        (g.subtitle || '').toLowerCase().includes(q) ||
        g.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [games, searchQuery]);

  const installedIds = useMemo(() => new Set(games.map((g) => g.id)), [games]);

  const handleSaveGame = async (game: GameEntry) => {
    await window.mausteam.upsertGame(game);
    await refreshState();
    setSelectedGameId(game.id);
    setNav('library');
    notify('success', `"${game.name}" salvo na biblioteca!`);
  };

  const handleDeleteGame = async (gameId: string) => {
    await window.mausteam.deleteGame(gameId);
    setSelectedGameId(null);
    await refreshState();
    notify('info', 'Jogo removido da biblioteca.');
  };

  const handleQuickLaunch = async (e: React.MouseEvent, game: GameEntry) => {
    e.stopPropagation();
    try {
      if (!game.executable?.trim()) {
        const snap = await window.mausteam.createSnapshot(game.id, 'manual', 'Backup rápido pela Biblioteca');
        await refreshState();
        notify('success', `Backup de "${game.name}" salvo no Cofre (${snap.filesCount} arquivo(s))!`);
        return;
      }
      const res = await window.mausteam.launchGame(game.id);
      if (res.autoRestoredFromMachine) {
        await refreshState();
        notify(
          'success',
          `Save mais recente de ${res.autoRestoredFromMachine} sincronizado automaticamente! Iniciando ${game.name}...`
        );
      } else {
        notify('info', `Iniciando ${game.name}...`);
      }
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  if (!settings) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', height: '100vh', color: 'var(--text-secondary)' }}>
        Carregando MauSteam...
      </div>
    );
  }

  return (
    <div className="app-shell">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="brand">
          <img src="./icon.png" alt="MauSteam" className="brand-logo-img" />
          <div>
            <div className="brand-title">MauSteam</div>
          </div>
        </div>

        <nav className="nav-list">
          <button
            className={`nav-item ${nav === 'library' ? 'active' : ''}`}
            onClick={() => {
              setNav('library');
              setSelectedGameId(null);
            }}
          >
            <Library size={17} />
            Biblioteca
            <span className="nav-badge">{games.length}</span>
          </button>

          <button
            className={`nav-item ${nav === 'catalog' ? 'active' : ''}`}
            onClick={() => {
              setNav('catalog');
              setSelectedGameId(null);
            }}
          >
            <Compass size={17} />
            Catálogo & GitHub
            <span className="nav-badge">{catalog.length}</span>
          </button>

          <button
            className={`nav-item ${nav === 'vault' ? 'active' : ''}`}
            onClick={() => {
              setNav('vault');
              setSelectedGameId(null);
            }}
          >
            <Cloud size={17} />
            Cofre & Sync
          </button>

          <button
            className={`nav-item ${nav === 'settings' ? 'active' : ''}`}
            onClick={() => {
              setNav('settings');
              setSelectedGameId(null);
            }}
          >
            <Settings size={17} />
            Configurações
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-footer-label">
            <HardDrive size={14} color="#60a5fa" /> Cofre Ativo
          </div>
          <div className="sidebar-footer-path" title={settings.vaultDir}>
            {settings.vaultDir}
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="main-area">
        {nav === 'library' && selectedGame && (
          <GameDetail
            game={selectedGame}
            isRunning={runningIds.has(selectedGame.id)}
            pendingRemoteSnapshot={pendingSyncByGameId[selectedGame.id]}
            onBack={() => setSelectedGameId(null)}
            onEdit={() => setModalInitial(selectedGame)}
            onDelete={() => handleDeleteGame(selectedGame.id)}
            onRefreshState={refreshState}
            onNotify={notify}
          />
        )}

        {nav === 'library' && !selectedGame && (
          <div>
            <div className="page-header">
              <div>
                <h1 className="page-title">Minha Biblioteca</h1>
                <p className="page-subtitle">
                  Seus jogos fan-made e PC ports com backup automático de saves, configs e mods portáteis.
                </p>
              </div>
              <div className="toolbar">
                <div className="search-box">
                  <Search size={15} />
                  <input
                    className="input"
                    placeholder="Filtrar jogos ou tags..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
                <button className="btn btn-primary" onClick={() => setModalInitial({})}>
                  <Plus size={16} /> Adicionar Jogo Local
                </button>
              </div>
            </div>

            {games.length === 0 ? (
              <div className="empty-state">
                <Gamepad2 size={44} color="#60a5fa" />
                <h3>Nenhum jogo na sua biblioteca ainda</h3>
                <p style={{ maxWidth: 520, margin: '0 auto 20px' }}>
                  Adicione uma pasta local que você já tem (como <span className="mono">C:\Jogos\Sonic Dream Team</span>) ou instale diretamente um PC port do catálogo via GitHub Releases.
                </p>
                <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
                  <button className="btn btn-primary" onClick={() => setModalInitial({})}>
                    <Plus size={16} /> Adicionar Pasta Local
                  </button>
                  <button className="btn" onClick={() => setNav('catalog')}>
                    <Compass size={16} /> Explorar Catálogo & GitHub
                  </button>
                </div>
              </div>
            ) : (
              <div className="games-grid">
                {filteredGames.map((game) => {
                  const isRunning = runningIds.has(game.id);
                  const pendingRemote = pendingSyncByGameId[game.id];
                  const isSyncOnly = game.managementMode === 'sync-only';
                  const hasExe = Boolean(game.executable?.trim());
                  return (
                    <div
                      key={game.id}
                      className="game-card"
                      onClick={() => setSelectedGameId(game.id)}
                    >
                      <div className="game-card-cover" style={getCoverStyle(game.coverColor, game.coverUrl)}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <div className="tags-row">
                            {isSyncOnly && (
                              <span className="tag tag-accent">Backup & Mods</span>
                            )}
                            {game.tags.slice(0, isSyncOnly ? 1 : 2).map((t) => (
                              <span
                                key={t}
                                className="tag"
                                style={{ background: 'rgba(15,23,42,0.6)', color: 'white' }}
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                          {isRunning ? (
                            <span className="tag tag-success">Rodando</span>
                          ) : pendingRemote ? (
                            <span className="tag tag-success" title={`Save mais recente de ${pendingRemote.machineName}`}>
                              Novo save ({pendingRemote.machineName})
                            </span>
                          ) : null}
                        </div>
                        <div className="game-card-title">{game.name}</div>
                      </div>

                      <div className="game-card-body">
                        <div className="game-card-meta">
                          <span>{isSyncOnly ? 'Modo Backup & Mods' : `Jogado: ${formatPlaytime(game.playtimeSeconds)}`}</span>
                          <span>{game.paths.length} caminho(s)</span>
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          Último backup: {formatDateTime(game.lastBackupAt)}
                        </div>
                        <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
                          <button
                            className="btn btn-primary btn-sm"
                            style={{ flex: 1 }}
                            disabled={isRunning}
                            onClick={(e) => handleQuickLaunch(e, game)}
                          >
                            {hasExe ? (
                              <>
                                <Play size={13} fill="currentColor" />
                                {isRunning ? 'Em execução' : 'Jogar'}
                              </>
                            ) : (
                              <>
                                <Cloud size={13} /> Backup Agora
                              </>
                            )}
                          </button>
                          <button className="btn btn-sm" onClick={() => setSelectedGameId(game.id)}>
                            Gerenciar
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {nav === 'catalog' && (
          <CatalogView
            catalog={catalog}
            installedGameIds={installedIds}
            settings={settings}
            onInstallComplete={async (game) => {
              await refreshState();
              setSelectedGameId(game.id);
              setNav('library');
            }}
            onLinkLocalFromTemplate={(tpl) => setModalInitial(tpl)}
            onNotify={notify}
          />
        )}

        {nav === 'vault' && (
          <VaultView
            settings={settings}
            games={games}
            onRefreshState={refreshState}
            onLinkFromVaultProfile={(profile) => setModalInitial(profile)}
            onGameInstalled={async (game) => {
              await refreshState();
              setSelectedGameId(game.id);
              setNav('library');
            }}
            onNotify={notify}
          />
        )}

        {nav === 'settings' && (
          <SettingsView
            settings={settings}
            onSaveSettings={async (patch) => {
              const updated = await window.mausteam.updateSettings(patch);
              setSettings(updated);
              await refreshState();
            }}
            onRefreshState={refreshState}
            onNotify={notify}
          />
        )}
      </main>

      {/* Add / Edit Modal */}
      {modalInitial && (
        <GameModal
          initial={modalInitial}
          defaultInstallDir={settings.defaultInstallDir}
          onClose={() => setModalInitial(null)}
          onSave={handleSaveGame}
        />
      )}

      {/* Toasts & Download Progress */}
      <div className="toast-container">
        {installProgress && (
          <div className="toast toast-info" style={{ flexDirection: 'column', gap: 4 }}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>
              {installProgress.gameName} ({installProgress.percent}%)
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{installProgress.message}</div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${installProgress.percent}%` }} />
            </div>
          </div>
        )}

        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.type}`}>
            {t.type === 'success' && <CheckCircle2 size={17} color="#10b981" style={{ flexShrink: 0, marginTop: 2 }} />}
            {t.type === 'error' && <XCircle size={17} color="#ef4444" style={{ flexShrink: 0, marginTop: 2 }} />}
            {t.type === 'info' && <Info size={17} color="#60a5fa" style={{ flexShrink: 0, marginTop: 2 }} />}
            <div style={{ fontSize: 13 }}>{t.message}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
