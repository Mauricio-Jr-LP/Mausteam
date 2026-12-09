import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  Heart,
  RefreshCw,
  Search,
} from 'lucide-react';
import type {
  GameBananaBrowseResult,
  GameBananaGameMatch,
  GameBananaModItem,
  GameEntry,
  ModEntry,
} from '../../shared/types';

interface GameBananaBrowserProps {
  game: GameEntry;
  installedMods: ModEntry[];
  onModInstalled: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

export const GameBananaBrowser: React.FC<GameBananaBrowserProps> = ({
  game,
  installedMods,
  onModInstalled,
  onNotify,
}) => {
  const [data, setData] = useState<GameBananaBrowseResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [sort, setSort] = useState<'default' | 'new' | 'updated'>('default');
  const [page, setPage] = useState(1);
  const [installingModId, setInstallingModId] = useState<number | null>(null);

  // Manual GameBanana game switcher
  const [switchingGame, setSwitchingGame] = useState(false);
  const [gameSearchQuery, setGameSearchQuery] = useState(game.name);
  const [gameMatches, setGameMatches] = useState<GameBananaGameMatch[]>([]);
  const [searchingGames, setSearchingGames] = useState(false);

  const loadMods = useCallback(
    async (opts?: {
      page?: number;
      query?: string;
      sort?: 'default' | 'new' | 'updated';
      overrideGameId?: number;
      overrideGameName?: string;
    }) => {
      setLoading(true);
      try {
        const res = await window.mausteam.browseGameBananaMods(game.id, {
          page: opts?.page ?? page,
          searchQuery: opts?.query ?? activeQuery,
          sort: opts?.sort ?? sort,
          overrideGameId: opts?.overrideGameId,
          overrideGameName: opts?.overrideGameName,
        });
        setData(res);
      } catch (err) {
        onNotify('error', (err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [game.id, page, activeQuery, sort, onNotify]
  );

  useEffect(() => {
    void loadMods({ page: 1, query: activeQuery, sort });
  }, [game.id, activeQuery, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setActiveQuery(searchInput.trim());
  };

  const handleInstallMod = async (mod: GameBananaModItem) => {
    setInstallingModId(mod.id);
    try {
      const res = await window.mausteam.installModFromUrl(game.id, mod.profileUrl);
      await onModInstalled();
      onNotify('success', `Mod "${res.installedName}" instalado e ativado direto do GameBanana!`);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setInstallingModId(null);
    }
  };

  const handleSearchGbGames = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gameSearchQuery.trim()) return;
    setSearchingGames(true);
    try {
      const matches = await window.mausteam.searchGameBananaGames(gameSearchQuery);
      setGameMatches(matches);
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSearchingGames(false);
    }
  };

  const handlePickGbGame = async (match: GameBananaGameMatch) => {
    setSwitchingGame(false);
    setPage(1);
    setActiveQuery('');
    setSearchInput('');
    await loadMods({
      page: 1,
      query: '',
      sort,
      overrideGameId: match.id,
      overrideGameName: match.name,
    });
    onNotify('success', `Vinculado ao catálogo GameBanana: ${match.name} (#${match.id})`);
  };

  const isModAlreadyInstalled = (mod: GameBananaModItem) => {
    const idToken = `/mods/${mod.id}`;
    return installedMods.some(
      (m) =>
        (m.sourceUrl && m.sourceUrl.includes(idToken)) ||
        m.name.toLowerCase() === mod.name.toLowerCase()
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* GameBanana header & game linker */}
      <div
        className="list-row"
        style={{ background: 'rgba(245, 158, 11, 0.08)', borderColor: 'rgba(245, 158, 11, 0.28)', flexWrap: 'wrap' }}
      >
        <div className="list-row-main">
          <div className="list-row-title">
            🍌 Catálogo GameBanana:
            {data?.game ? (
              <span className="tag tag-warning">
                {data.game.name} (#{data.game.id})
              </span>
            ) : (
              <span className="tag">Jogo não encontrado automaticamente</span>
            )}
            {data && data.totalCount > 0 && (
              <span style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 400 }}>
                • {data.totalCount.toLocaleString('pt-BR')} mod(s)
              </span>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {data?.game && (
            <button
              className="btn btn-sm"
              onClick={() => window.mausteam.openExternal(`https://gamebanana.com/games/${data.game!.id}`)}
            >
              <ExternalLink size={13} /> Abrir no Site
            </button>
          )}
          <button className="btn btn-sm" onClick={() => setSwitchingGame((v) => !v)}>
            {switchingGame ? 'Fechar' : 'Trocar Jogo no GameBanana'}
          </button>
        </div>
      </div>

      {/* Switch GameBanana Game panel */}
      {switchingGame && (
        <div className="panel" style={{ background: 'rgba(11, 15, 23, 0.65)', padding: 14 }}>
          <form onSubmit={handleSearchGbGames} style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            <input
              className="input"
              value={gameSearchQuery}
              onChange={(e) => setGameSearchQuery(e.target.value)}
              placeholder="Buscar nome do jogo no GameBanana..."
            />
            <button className="btn btn-primary btn-sm" type="submit" disabled={searchingGames}>
              <Search size={14} /> {searchingGames ? 'Buscando...' : 'Buscar Jogo'}
            </button>
          </form>
          {gameMatches.length > 0 && (
            <div className="list-stack">
              {gameMatches.map((m) => (
                <div key={m.id} className="list-row" style={{ padding: '8px 12px' }}>
                  <div>
                    <strong>{m.name}</strong> <span className="tag">#{m.id}</span>
                    {m.submissionCount !== undefined && (
                      <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 8 }}>
                        {m.submissionCount} arquivos
                      </span>
                    )}
                  </div>
                  <button className="btn btn-primary btn-sm" onClick={() => handlePickGbGame(m)}>
                    Usar este jogo
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Search & Sort Controls */}
      <form onSubmit={handleSearchSubmit} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <div className="search-box" style={{ flex: 1, minWidth: 220, width: 'auto' }}>
          <Search size={15} />
          <input
            className="input"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Buscar mods no GameBanana (ex.: Super Sonic, Shadow, HUD, 60fps)..."
          />
        </div>
        <button className="btn btn-primary btn-sm" type="submit" disabled={loading}>
          Buscar
        </button>
        {activeQuery && (
          <button
            className="btn btn-sm"
            type="button"
            onClick={() => {
              setSearchInput('');
              setActiveQuery('');
              setPage(1);
            }}
          >
            Limpar
          </button>
        )}
        {!activeQuery && (
          <select
            className="select"
            style={{ width: 170 }}
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as 'default' | 'new' | 'updated');
              setPage(1);
            }}
          >
            <option value="default">Destaques / Populares</option>
            <option value="new">Mais Novos</option>
            <option value="updated">Atualizados Recentemente</option>
          </select>
        )}
        <button
          className="btn btn-sm"
          type="button"
          disabled={loading}
          onClick={() => loadMods({ page, query: activeQuery, sort })}
        >
          <RefreshCw size={14} />
        </button>
      </form>

      {/* Mods Grid */}
      {loading ? (
        <div className="empty-state" style={{ padding: 36 }}>
          Carregando mods do GameBanana...
        </div>
      ) : !data?.game ? (
        <div className="empty-state" style={{ padding: 32 }}>
          <h3>Jogo não encontrado automaticamente no GameBanana</h3>
          <p style={{ marginBottom: 12 }}>
            Clique em <strong>Trocar Jogo no GameBanana</strong> acima para buscar manualmente pelo nome do jogo.
          </p>
        </div>
      ) : data.mods.length === 0 ? (
        <div className="empty-state" style={{ padding: 32 }}>
          <h3>Nenhum mod encontrado</h3>
          <p>Tente outro termo de busca ou mude o filtro de ordenação.</p>
        </div>
      ) : (
        <>
          <div className="games-grid">
            {data.mods.map((mod) => {
              const installed = isModAlreadyInstalled(mod);
              const isInstalling = installingModId === mod.id;
              return (
                <div key={mod.id} className="game-card" style={{ cursor: 'default' }}>
                  <div
                    className="game-card-cover"
                    style={
                      mod.thumbUrl
                        ? {
                            backgroundImage: `url("${mod.thumbUrl}")`,
                            backgroundSize: 'cover',
                            backgroundPosition: 'center',
                            height: 124,
                          }
                        : {
                            background: 'linear-gradient(135deg, #1e293b 0%, #334155 100%)',
                            height: 124,
                          }
                    }
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      {mod.category ? (
                        <span className="tag" style={{ background: 'rgba(15,23,42,0.7)', color: '#f8fafc' }}>
                          {mod.category}
                        </span>
                      ) : (
                        <span />
                      )}
                      {installed && <span className="tag tag-success">Instalado</span>}
                    </div>
                    <div className="game-card-title" style={{ fontSize: 14.5 }}>
                      {mod.name}
                    </div>
                  </div>

                  <div className="game-card-body" style={{ padding: 12, gap: 8 }}>
                    <div className="game-card-meta">
                      <span>por <strong>{mod.author}</strong></span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <Heart size={12} color="#f43f5e" /> {mod.likesCount}
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <Eye size={12} /> {mod.viewsCount}
                        </span>
                      </span>
                    </div>

                    <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                      <button
                        className={`btn btn-sm ${installed ? '' : 'btn-primary'}`}
                        style={{ flex: 1 }}
                        disabled={installingModId !== null}
                        onClick={() => handleInstallMod(mod)}
                      >
                        {isInstalling ? (
                          'Instalando...'
                        ) : installed ? (
                          <>
                            <CheckCircle2 size={13} color="#10b981" /> Reinstalar
                          </>
                        ) : (
                          <>
                            <Download size={13} /> Instalar
                          </>
                        )}
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => window.mausteam.openExternal(mod.profileUrl)}
                        title="Ver página do mod no GameBanana"
                      >
                        <ExternalLink size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 12, marginTop: 6 }}>
            <button
              className="btn btn-sm"
              disabled={page <= 1 || loading}
              onClick={() => {
                const next = Math.max(1, page - 1);
                setPage(next);
                void loadMods({ page: next, query: activeQuery, sort });
              }}
            >
              <ChevronLeft size={14} /> Anterior
            </button>
            <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Página {page}</span>
            <button
              className="btn btn-sm"
              disabled={data.isComplete || loading}
              onClick={() => {
                const next = page + 1;
                setPage(next);
                void loadMods({ page: next, query: activeQuery, sort });
              }}
            >
              Próxima <ChevronRight size={14} />
            </button>
          </div>
        </>
      )}
    </div>
  );
};
