import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Sparkles,
  Star,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  AppUpdateInfo,
  CatalogManifest,
  GameEntry,
  InstallProgressEvent,
  SaveConflictInfo,
  SnapshotMeta,
} from '../shared/types';
import { CatalogView } from './components/CatalogView';
import { GameDetail } from './components/GameDetail';
import { GameModal } from './components/GameModal';
import { SaveConflictModal } from './components/SaveConflictModal';
import { SettingsView } from './components/SettingsView';
import { VaultView } from './components/VaultView';
import { formatDateTime, formatPlaytime, getCoverStyle } from './utils/format';

type NavTab = 'library' | 'catalog' | 'vault' | 'settings';
type SortMode = 'lastPlayed' | 'name' | 'playtime' | 'recent';

interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

const NAV_ORDER: NavTab[] = ['library', 'catalog', 'vault', 'settings'];

export default function App() {
  const [nav, setNav] = useState<NavTab>('library');
  const [games, setGames] = useState<GameEntry[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [catalog, setCatalog] = useState<CatalogManifest[]>([]);
  const [runningIds, setRunningIds] = useState<Set<string>>(new Set());
  const [pendingSyncByGameId, setPendingSyncByGameId] = useState<Record<string, SnapshotMeta>>({});
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);

  // Library filters & sorting
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCollection, setActiveCollection] = useState<string>('all'); // 'all' | 'favorites' | collection name
  const [sortMode, setSortMode] = useState<SortMode>('lastPlayed');

  // Modals & updates
  const [modalInitial, setModalInitial] = useState<Partial<GameEntry> | null>(null);
  const [saveConflict, setSaveConflict] = useState<{
    info: SaveConflictInfo;
    game: GameEntry;
  } | null>(null);
  const [resolvingConflict, setResolvingConflict] = useState(false);
  const [installProgress, setInstallProgress] = useState<InstallProgressEvent | null>(null);
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [incomingHedgeUri, setIncomingHedgeUri] = useState<string | null>(null);
  const [incomingTargetGameId, setIncomingTargetGameId] = useState<string>('');
  const [installingHedgeUri, setInstallingHedgeUri] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Gamepad / Big Picture Mode
  const [bigPictureMode, setBigPictureMode] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [gamepadConnected, setGamepadConnected] = useState(false);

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
      window.mausteam.getCatalog(false),
    ]);
    setSettings(state.settings);
    setGames(state.games);
    setRunningIds(new Set(state.runningGameIds));
    setPendingSyncByGameId(state.pendingSyncByGameId || {});
    setCatalog(cat);
  }, []);

  useEffect(() => {
    refreshState();

    // Silent background check for MauSteam app updates
    window.mausteam
      .checkAppUpdate()
      .then((info) => {
        if (info.hasUpdate) setAppUpdate(info);
      })
      .catch(() => {});

    // Handle pending hedgemm:// 1-click GameBanana protocol URI
    window.mausteam
      .consumePendingHedgeMmUri()
      .then((uri) => {
        if (uri) setIncomingHedgeUri(uri);
      })
      .catch(() => {});

    const offHedgeUri = window.mausteam.onHedgeMmProtocolUri((uri) => {
      setIncomingHedgeUri(uri);
    });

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
        } else if (ev.backupSkippedDuplicate) {
          notify('info', 'Jogo encerrado — saves sem alterações desde o último snapshot (backup duplicado evitado).');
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
      offHedgeUri();
    };
  }, [refreshState, notify]);

  const selectedGame = useMemo(
    () => games.find((g) => g.id === selectedGameId) || null,
    [games, selectedGameId]
  );

  const allCollections = useMemo(() => {
    const set = new Set<string>();
    for (const g of games) {
      for (const c of g.collections || []) {
        if (c.trim()) set.add(c.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [games]);

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = games.filter((g) => {
      if (activeCollection === 'favorites' && !g.favorite) return false;
      if (
        activeCollection !== 'all' &&
        activeCollection !== 'favorites' &&
        !(g.collections || []).includes(activeCollection)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        (g.subtitle || '').toLowerCase().includes(q) ||
        g.tags.some((t) => t.toLowerCase().includes(q)) ||
        (g.collections || []).some((c) => c.toLowerCase().includes(q))
      );
    });

    list.sort((a, b) => {
      if (sortMode === 'name') return a.name.localeCompare(b.name);
      if (sortMode === 'playtime') return (b.playtimeSeconds || 0) - (a.playtimeSeconds || 0);
      if (sortMode === 'recent') return (b.createdAt || '').localeCompare(a.createdAt || '');
      // lastPlayed: favorites & recently played first
      const lp = (b.lastPlayedAt || '').localeCompare(a.lastPlayedAt || '');
      if (lp !== 0) return lp;
      return a.name.localeCompare(b.name);
    });

    return list;
  }, [games, searchQuery, activeCollection, sortMode]);

  const installedIds = useMemo(() => new Set(games.map((g) => g.id)), [games]);

  const executeLaunch = useCallback(
    async (game: GameEntry, skipAutoRestore = false) => {
      try {
        if (!game.executable?.trim()) {
          const snap = await window.mausteam.createSnapshot(game.id, 'manual', 'Backup rápido pela Biblioteca');
          await refreshState();
          notify('success', `Backup de "${game.name}" salvo no Cofre (${snap.filesCount} arquivo(s))!`);
          return;
        }
        const res = await window.mausteam.launchGame(game.id, { skipAutoRestore });
        if (res.autoRestoredFromMachine) {
          await refreshState();
          notify(
            'success',
            `Save mais recente de ${res.autoRestoredFromMachine} sincronizado automaticamente! Iniciando ${game.name}...`
          );
        } else if (res.watchingProcess) {
          notify('info', `Abrindo ${game.name} (monitorando ${res.watchingProcess} para auto-backup ao fechar)...`);
        } else {
          notify('info', `Iniciando ${game.name}...`);
        }
      } catch (err) {
        notify('error', (err as Error).message);
      }
    },
    [notify, refreshState]
  );

  const handleLaunchWithConflictCheck = useCallback(
    async (game: GameEntry) => {
      if (game.executable?.trim() && settings?.autoRestoreOnLaunch) {
        try {
          const conflict = await window.mausteam.checkSaveConflict(game.id);
          if (conflict) {
            setSaveConflict({ info: conflict, game });
            return;
          }
        } catch {
          // ignore and proceed
        }
      }
      await executeLaunch(game, false);
    },
    [executeLaunch, settings?.autoRestoreOnLaunch]
  );

  const handleResolveConflict = async (choice: 'local' | 'remote') => {
    if (!saveConflict) return;
    setResolvingConflict(true);
    try {
      await window.mausteam.resolveSaveConflict(saveConflict.game.id, choice);
      const targetGame = saveConflict.game;
      setSaveConflict(null);
      await refreshState();
      notify(
        'success',
        choice === 'local'
          ? 'Save local mantido e enviado para o Cofre!'
          : 'Save do Cofre restaurado! Iniciando o jogo...'
      );
      await executeLaunch(targetGame, true);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setResolvingConflict(false);
    }
  };

  const handleToggleFavorite = async (game: GameEntry) => {
    await window.mausteam.upsertGame({ ...game, favorite: !game.favorite });
    await refreshState();
  };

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

  // Gamepad / Big Picture Navigation Loop
  const navRef = useRef({ nav, selectedGameId, filteredGames, focusedIndex, bigPictureMode });
  navRef.current = { nav, selectedGameId, filteredGames, focusedIndex, bigPictureMode };

  useEffect(() => {
    const onConnect = () => setGamepadConnected(true);
    const onDisconnect = () => setGamepadConnected(false);
    window.addEventListener('gamepadconnected', onConnect);
    window.addEventListener('gamepaddisconnected', onDisconnect);

    let rafId = 0;
    let lastActionAt = 0;

    const poll = () => {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const pad = Array.from(pads).find((p): p is Gamepad => Boolean(p && p.connected));
      if (pad) {
        if (!gamepadConnected) setGamepadConnected(true);
        const now = performance.now();
        if (now - lastActionAt > 210) {
          const state = navRef.current;
          const axX = pad.axes[0] || 0;
          const axY = pad.axes[1] || 0;
          const right = pad.buttons[15]?.pressed || axX > 0.55;
          const left = pad.buttons[14]?.pressed || axX < -0.55;
          const down = pad.buttons[13]?.pressed || axY > 0.55;
          const up = pad.buttons[12]?.pressed || axY < -0.55;
          const btnA = pad.buttons[0]?.pressed;
          const btnB = pad.buttons[1]?.pressed;
          const btnLB = pad.buttons[4]?.pressed;
          const btnRB = pad.buttons[5]?.pressed;

          if (btnLB || btnRB) {
            const idx = NAV_ORDER.indexOf(state.nav);
            const nextIdx = (idx + (btnRB ? 1 : -1) + NAV_ORDER.length) % NAV_ORDER.length;
            setNav(NAV_ORDER[nextIdx]);
            setSelectedGameId(null);
            lastActionAt = now;
          } else if (state.nav === 'library' && !state.selectedGameId && state.filteredGames.length > 0) {
            if (right || down) {
              setFocusedIndex((i) => (i + 1) % state.filteredGames.length);
              if (!state.bigPictureMode) setBigPictureMode(true);
              lastActionAt = now;
            } else if (left || up) {
              setFocusedIndex((i) => (i - 1 + state.filteredGames.length) % state.filteredGames.length);
              if (!state.bigPictureMode) setBigPictureMode(true);
              lastActionAt = now;
            } else if (btnA) {
              const target = state.filteredGames[state.focusedIndex];
              if (target) setSelectedGameId(target.id);
              lastActionAt = now + 120;
            }
          } else if (state.selectedGameId && btnB) {
            setSelectedGameId(null);
            lastActionAt = now + 100;
          } else if (state.selectedGameId && btnA) {
            const target = state.filteredGames.find((g) => g.id === state.selectedGameId);
            if (target) void handleLaunchWithConflictCheck(target);
            lastActionAt = now + 350;
          }
        }
      }
      rafId = requestAnimationFrame(poll);
    };

    rafId = requestAnimationFrame(poll);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('gamepadconnected', onConnect);
      window.removeEventListener('gamepaddisconnected', onDisconnect);
    };
  }, [gamepadConnected, handleLaunchWithConflictCheck]);

  if (!settings) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', height: '100vh', color: 'var(--text-secondary)' }}>
        Carregando MauSteam...
      </div>
    );
  }

  return (
    <div className={`app-shell ${bigPictureMode ? 'big-picture' : ''}`}>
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
            {appUpdate?.hasUpdate && <span className="tag tag-success" style={{ marginLeft: 'auto' }}>Novo</span>}
          </button>
        </nav>

        {appUpdate?.hasUpdate && (
          <button
            className="btn btn-primary btn-sm"
            style={{ width: '100%' }}
            onClick={() => {
              setNav('settings');
              setSelectedGameId(null);
            }}
          >
            <Sparkles size={14} /> Atualizar para {appUpdate.latestVersion}
          </button>
        )}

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
      <main className="main-area" style={{ paddingBottom: bigPictureMode || gamepadConnected ? 68 : 28 }}>
        {nav === 'library' && selectedGame && (
          <GameDetail
            game={selectedGame}
            isRunning={runningIds.has(selectedGame.id)}
            pendingRemoteSnapshot={pendingSyncByGameId[selectedGame.id]}
            onBack={() => setSelectedGameId(null)}
            onEdit={() => setModalInitial(selectedGame)}
            onDelete={() => handleDeleteGame(selectedGame.id)}
            onLaunchRequest={handleLaunchWithConflictCheck}
            onToggleFavorite={handleToggleFavorite}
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
                  Seus jogos fan-made, PC ports e backups Steam com sincronização automática de saves, configs e mods.
                </p>
              </div>
              <div className="toolbar">
                <div className="search-box">
                  <Search size={15} />
                  <input
                    className="input"
                    placeholder="Filtrar jogos, coleções ou tags..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
                <select
                  className="select"
                  style={{ width: 165 }}
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                >
                  <option value="lastPlayed">Último jogado</option>
                  <option value="name">Nome (A–Z)</option>
                  <option value="playtime">Tempo jogado</option>
                  <option value="recent">Mais recentes</option>
                </select>
                <button
                  className={`btn ${bigPictureMode ? 'btn-primary' : ''}`}
                  onClick={() => setBigPictureMode((v) => !v)}
                  title="Alternar Modo Big Picture / Controle"
                >
                  <Gamepad2 size={16} /> {bigPictureMode ? 'Big Picture ON' : 'Modo Controle'}
                </button>
                <button className="btn btn-primary" onClick={() => setModalInitial({})}>
                  <Plus size={16} /> Adicionar Jogo
                </button>
              </div>
            </div>

            {/* Favorites & Collections Filter Bar */}
            {games.length > 0 && (
              <div className="filter-pills">
                <button
                  className={`filter-pill ${activeCollection === 'all' ? 'active' : ''}`}
                  onClick={() => setActiveCollection('all')}
                >
                  Todos ({games.length})
                </button>
                <button
                  className={`filter-pill ${activeCollection === 'favorites' ? 'active' : ''}`}
                  onClick={() => setActiveCollection('favorites')}
                >
                  <Star size={13} fill={activeCollection === 'favorites' ? 'currentColor' : 'none'} />
                  Favoritos ({games.filter((g) => g.favorite).length})
                </button>
                {allCollections.map((col) => (
                  <button
                    key={col}
                    className={`filter-pill ${activeCollection === col ? 'active' : ''}`}
                    onClick={() => setActiveCollection(col)}
                  >
                    {col}
                  </button>
                ))}
              </div>
            )}

            {games.length === 0 ? (
              <div className="empty-state">
                <Gamepad2 size={44} color="#60a5fa" />
                <h3>Nenhum jogo na sua biblioteca ainda</h3>
                <p style={{ maxWidth: 520, margin: '0 auto 20px' }}>
                  Adicione uma pasta local (como <span className="mono">C:\Jogos\Sonic Dream Team</span>), um jogo da Steam no modo <strong>Saves & Mods</strong> ou instale direto do catálogo GitHub.
                </p>
                <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
                  <button className="btn btn-primary" onClick={() => setModalInitial({})}>
                    <Plus size={16} /> Adicionar Jogo
                  </button>
                  <button className="btn" onClick={() => setNav('catalog')}>
                    <Compass size={16} /> Explorar Catálogo & GitHub
                  </button>
                </div>
              </div>
            ) : (
              <div className="games-grid">
                {filteredGames.map((game, idx) => {
                  const isRunning = runningIds.has(game.id);
                  const pendingRemote = pendingSyncByGameId[game.id];
                  const isSyncOnly = game.managementMode === 'sync-only';
                  const hasExe = Boolean(game.executable?.trim());
                  const isFocused = (bigPictureMode || gamepadConnected) && idx === focusedIndex;
                  return (
                    <div
                      key={game.id}
                      className={`game-card ${isFocused ? 'gamepad-focused' : ''}`}
                      onClick={() => setSelectedGameId(game.id)}
                    >
                      <div className="game-card-cover" style={getCoverStyle(game.coverColor, game.coverUrl)}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <div className="tags-row">
                            {isSyncOnly && <span className="tag tag-accent">Backup & Mods</span>}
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
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            {isRunning ? (
                              <span className="tag tag-success">Rodando</span>
                            ) : pendingRemote ? (
                              <span className="tag tag-success" title={`Save mais recente de ${pendingRemote.machineName}`}>
                                Novo save ({pendingRemote.machineName})
                              </span>
                            ) : null}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleToggleFavorite(game);
                              }}
                              style={{
                                border: 'none',
                                background: 'rgba(15,23,42,0.6)',
                                borderRadius: 99,
                                width: 26,
                                height: 26,
                                display: 'grid',
                                placeItems: 'center',
                              }}
                              title={game.favorite ? 'Remover dos favoritos' : 'Favoritar'}
                            >
                              <Star
                                size={13}
                                color={game.favorite ? '#fbbf24' : '#cbd5e1'}
                                fill={game.favorite ? '#fbbf24' : 'none'}
                              />
                            </button>
                          </div>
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
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleLaunchWithConflictCheck(game);
                            }}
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
            onRefreshCatalog={async () => {
              const refreshed = await window.mausteam.getCatalog(true);
              setCatalog(refreshed);
            }}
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

      {/* Gamepad / Big Picture Bottom Legend Bar */}
      {(bigPictureMode || gamepadConnected) && (
        <div className="gamepad-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Gamepad2 size={16} color="#38bdf8" />
            <strong>{gamepadConnected ? 'Controle conectado' : 'Modo Big Picture ativo'}</strong>
          </div>
          <div style={{ display: 'flex', gap: 16 }}>
            <span><strong>D-Pad / Analógico</strong> Navegar</span>
            <span><strong>A / ✕</strong> {selectedGame ? 'Jogar' : 'Abrir Jogo'}</span>
            <span><strong>B / ○</strong> Voltar</span>
            <span><strong>LB / RB</strong> Trocar Aba</span>
          </div>
        </div>
      )}

      {/* Add / Edit Modal */}
      {modalInitial && (
        <GameModal
          initial={modalInitial}
          defaultInstallDir={settings.defaultInstallDir}
          onClose={() => setModalInitial(null)}
          onSave={handleSaveGame}
        />
      )}

      {/* Steam Cloud-style Save Conflict Modal */}
      {saveConflict && (
        <SaveConflictModal
          conflict={saveConflict.info}
          busy={resolvingConflict}
          onChoose={handleResolveConflict}
          onClose={() => setSaveConflict(null)}
        />
      )}

      {/* Incoming hedgemm:// 1-Click GameBanana Install Modal */}
      {incomingHedgeUri && (
        <div className="modal-backdrop" onClick={() => setIncomingHedgeUri(null)}>
          <div className="modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">Instalação 1-Click do GameBanana (hedgemm://)</h2>
            </div>
            <p style={{ color: 'var(--text-secondary)', fontSize: 13, marginBottom: 12 }}>
              Escolha em qual jogo da sua biblioteca deseja instalar este mod:
            </p>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 14, wordBreak: 'break-all' }}>
              {incomingHedgeUri}
            </div>
            <select
              className="select"
              style={{ marginBottom: 16 }}
              value={incomingTargetGameId || games[0]?.id || ''}
              onChange={(e) => setIncomingTargetGameId(e.target.value)}
            >
              {games.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button className="btn" onClick={() => setIncomingHedgeUri(null)}>
                Cancelar
              </button>
              <button
                className="btn btn-primary"
                disabled={installingHedgeUri || games.length === 0}
                onClick={async () => {
                  const targetId = incomingTargetGameId || games[0]?.id;
                  if (!targetId) return;
                  setInstallingHedgeUri(true);
                  try {
                    const res = await window.mausteam.installModFromUrl(targetId, incomingHedgeUri);
                    setIncomingHedgeUri(null);
                    setSelectedGameId(targetId);
                    setNav('library');
                    notify('success', `Mod "${res.installedName}" instalado via GameBanana 1-Click!`);
                  } catch (err) {
                    notify('error', (err as Error).message);
                  } finally {
                    setInstallingHedgeUri(false);
                  }
                }}
              >
                {installingHedgeUri ? 'Instalando...' : 'Instalar Mod'}
              </button>
            </div>
          </div>
        </div>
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
