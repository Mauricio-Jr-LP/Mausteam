import type {
  GameBananaBrowseResult,
  GameBananaGameMatch,
  GameBananaModItem,
  GameEntry,
} from '../../shared/types';

const KNOWN_GAME_ID_HINTS: Array<{ match: RegExp; id: number; name: string }> = [
  { match: /unleashed\s*recomp/i, id: 21975, name: 'Unleashed Recompiled' },
  { match: /sonic\s*dream\s*team|project\s*dream/i, id: 19659, name: 'Sonic Dream Team (Project Dream)' },
  { match: /project\s*hero/i, id: 25566, name: 'Sonic - Project Hero Rewired' },
  { match: /sonic\s*frontiers/i, id: 15779, name: 'Sonic Frontiers' },
];

interface GbRawImage {
  _sBaseUrl?: string;
  _sFile530?: string;
  _sFile220?: string;
  _sFile?: string;
}

interface GbRawRecord {
  _idRow: number;
  _sModelName?: string;
  _sName?: string;
  _sProfileUrl?: string;
  _sIconUrl?: string;
  _nSubmissionCount?: number;
  _nLikeCount?: number;
  _nViewCount?: number;
  _tsDateAdded?: number;
  _aSubmitter?: { _sName?: string };
  _aRootCategory?: { _sName?: string };
  _aPreviewMedia?: { _aImages?: GbRawImage[] };
}

function buildThumbUrl(record: GbRawRecord): string | undefined {
  const img = record._aPreviewMedia?._aImages?.[0];
  if (!img?._sBaseUrl) return undefined;
  const file = img._sFile530 || img._sFile220 || img._sFile;
  return file ? `${img._sBaseUrl}/${file}` : undefined;
}

function mapModRecord(record: GbRawRecord): GameBananaModItem {
  return {
    id: record._idRow,
    name: record._sName || `Mod #${record._idRow}`,
    profileUrl: record._sProfileUrl || `https://gamebanana.com/mods/${record._idRow}`,
    author: record._aSubmitter?._sName || 'Comunidade',
    thumbUrl: buildThumbUrl(record),
    likesCount: record._nLikeCount || 0,
    viewsCount: record._nViewCount || 0,
    category: record._aRootCategory?._sName,
    dateAdded: record._tsDateAdded,
  };
}

export async function searchGameBananaGames(query: string): Promise<GameBananaGameMatch[]> {
  const q = query.trim();
  if (!q) return [];

  const url = `https://gamebanana.com/apiv11/Util/Search/Results?_sSearchString=${encodeURIComponent(
    q
  )}&_sModelName=Game&_nPage=1`;
  const res = await fetch(url, { headers: { 'User-Agent': 'MauSteam-Hub' } });
  if (!res.ok) {
    throw new Error(`Erro ao buscar jogos no GameBanana (${res.status}).`);
  }

  const json = (await res.json()) as { _aRecords?: GbRawRecord[] };
  return (json._aRecords || [])
    .filter((r) => r._sModelName === 'Game' && r._idRow)
    .slice(0, 8)
    .map((r) => ({
      id: r._idRow,
      name: r._sName || `Game #${r._idRow}`,
      iconUrl: r._sIconUrl,
      submissionCount: r._nSubmissionCount,
    }));
}

export async function resolveGameBananaGame(game: GameEntry): Promise<{
  match: GameBananaGameMatch | null;
  candidates: GameBananaGameMatch[];
}> {
  if (game.gameBananaGameId) {
    return {
      match: {
        id: game.gameBananaGameId,
        name: game.gameBananaGameName || game.name,
      },
      candidates: [],
    };
  }

  const combinedText = `${game.name} ${game.subtitle || ''} ${game.id}`;
  for (const hint of KNOWN_GAME_ID_HINTS) {
    if (hint.match.test(combinedText)) {
      return {
        match: { id: hint.id, name: hint.name },
        candidates: [{ id: hint.id, name: hint.name }],
      };
    }
  }

  // Strip parenthetical suffixes like "(Fan PC Port)" for cleaner search
  const cleanedName = game.name.replace(/\([^)]*\)/g, '').trim();
  const candidates = await searchGameBananaGames(cleanedName || game.name);
  return {
    match: candidates[0] || null,
    candidates,
  };
}

export async function browseGameBananaMods(params: {
  game: GameEntry;
  overrideGameId?: number;
  overrideGameName?: string;
  searchQuery?: string;
  sort?: 'default' | 'new' | 'updated';
  page?: number;
}): Promise<GameBananaBrowseResult> {
  const page = Math.max(1, params.page || 1);
  const sort = params.sort || 'default';

  let resolvedGame: GameBananaGameMatch | null = params.overrideGameId
    ? { id: params.overrideGameId, name: params.overrideGameName || params.game.name }
    : null;
  let candidates: GameBananaGameMatch[] = [];

  if (!resolvedGame) {
    const resolved = await resolveGameBananaGame(params.game);
    resolvedGame = resolved.match;
    candidates = resolved.candidates;
  }

  if (!resolvedGame) {
    return {
      game: null,
      candidates,
      mods: [],
      page,
      totalCount: 0,
      isComplete: true,
    };
  }

  const q = (params.searchQuery || '').trim();
  const url =
    q.length >= 2
      ? `https://gamebanana.com/apiv11/Util/Search/Results?_sSearchString=${encodeURIComponent(
          q
        )}&_sModelName=Mod&_idGameRow=${resolvedGame.id}&_nPage=${page}`
      : `https://gamebanana.com/apiv11/Game/${resolvedGame.id}/Subfeed?_nPage=${page}&_sSort=${encodeURIComponent(
          sort
        )}&_csvModelInclusions=Mod`;

  const res = await fetch(url, { headers: { 'User-Agent': 'MauSteam-Hub' } });
  if (!res.ok) {
    throw new Error(`Erro ao carregar mods do GameBanana (${res.status}).`);
  }

  const json = (await res.json()) as {
    _aMetadata?: { _nRecordCount?: number; _bIsComplete?: boolean };
    _aRecords?: GbRawRecord[];
  };

  const mods = (json._aRecords || [])
    .filter((r) => !r._sModelName || r._sModelName === 'Mod')
    .map(mapModRecord);

  return {
    game: resolvedGame,
    candidates,
    mods,
    page,
    totalCount: json._aMetadata?._nRecordCount ?? mods.length,
    isComplete: Boolean(json._aMetadata?._bIsComplete),
  };
}
