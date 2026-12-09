import React, { useEffect, useState } from 'react';
import { FolderOpen, Image, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import type {
  CoverSearchResult,
  GameEntry,
  GameManagementMode,
  PathKind,
  PathMapping,
} from '../../shared/types';
import { COVER_PRESETS, getCoverStyle, slugify } from '../utils/format';

interface GameModalProps {
  initial?: Partial<GameEntry>;
  defaultInstallDir: string;
  onClose: () => void;
  onSave: (game: GameEntry) => Promise<void>;
}

const PLACEHOLDERS = ['{GAME_DIR}', '{APPDATA}', '{LOCALAPPDATA}', '{LOCALLOW}', '{DOCUMENTS}'];

export const GameModal: React.FC<GameModalProps> = ({
  initial,
  defaultInstallDir,
  onClose,
  onSave,
}) => {
  const [managementMode, setManagementMode] = useState<GameManagementMode>(
    initial?.managementMode || 'full'
  );
  const [name, setName] = useState(initial?.name || '');
  const [subtitle, setSubtitle] = useState(initial?.subtitle || '');
  const [installDir, setInstallDir] = useState(initial?.installDir || '');
  const [executable, setExecutable] = useState(initial?.executable || '');
  const [processName, setProcessName] = useState(initial?.processName || '');
  const [launchArgs, setLaunchArgs] = useState(initial?.launchArgs || '');
  const [githubRepo, setGithubRepo] = useState(initial?.github?.repo || '');
  const [backupUrl, setBackupUrl] = useState(initial?.backupUrl || '');
  const [tagsText, setTagsText] = useState((initial?.tags || ['Fan Port']).join(', '));
  const [collectionsText, setCollectionsText] = useState((initial?.collections || []).join(', '));
  const [coverColor, setCoverColor] = useState(initial?.coverColor || COVER_PRESETS[0]);
  const [coverUrl, setCoverUrl] = useState(initial?.coverUrl || '');
  const [coverQuery, setCoverQuery] = useState(initial?.name || '');
  const [coverResults, setCoverResults] = useState<CoverSearchResult[]>([]);
  const [searchingCovers, setSearchingCovers] = useState(false);
  const [notes, setNotes] = useState(initial?.notes || '');
  const [paths, setPaths] = useState<PathMapping[]>(initial?.paths || []);
  const [detectedExes, setDetectedExes] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!initial?.installDir) return;
    window.mausteam
      .scanDirectory(initial.installDir)
      .then((scan) => setDetectedExes(scan.executables))
      .catch(() => {});
  }, [initial?.installDir]);

  const handlePickInstallDir = async () => {
    const picked = await window.mausteam.pickDirectory(installDir || defaultInstallDir);
    if (!picked) return;
    setInstallDir(picked);

    const folderName = picked.split(/[\\/]/).filter(Boolean).pop() || '';
    if (!name && folderName) {
      setName(folderName);
    }

    const scan = await window.mausteam.scanDirectory(picked);
    setDetectedExes(scan.executables);
    if (scan.executables.length > 0) {
      const currentExists = scan.executables.some(
        (exe) => exe.toLowerCase() === executable.trim().toLowerCase()
      );
      if (!executable || !currentExists) {
        setExecutable(scan.executables[0]);
      }
    }
    if (paths.length === 0 && scan.suggestedPaths.length > 0) {
      setPaths(scan.suggestedPaths);
    }
  };

  const handlePickExe = async () => {
    const picked = await window.mausteam.pickFile(
      [{ name: 'Executável', extensions: ['exe', 'bat', 'cmd'] }],
      installDir || defaultInstallDir
    );
    if (!picked) return;
    if (installDir && picked.toLowerCase().startsWith(installDir.toLowerCase())) {
      const rel = picked.slice(installDir.length).replace(/^[\\/]+/, '');
      setExecutable(rel);
    } else {
      setExecutable(picked);
    }
  };

  const handlePickCoverImage = async () => {
    const picked = await window.mausteam.pickFile([
      { name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'] },
    ]);
    if (!picked) return;
    const gameId = initial?.id || slugify(name || 'jogo');
    try {
      const savedUrl = await window.mausteam.setGameCoverFromFile(gameId, picked);
      setCoverUrl(savedUrl);
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleRemoveCover = async () => {
    if (initial?.id && coverUrl.startsWith('mausteam-media://')) {
      try {
        await window.mausteam.removeGameCover(initial.id);
      } catch {
        // ignore
      }
    }
    setCoverUrl('');
  };

  const handleSearchOnlineCovers = async () => {
    const q = (coverQuery || name).trim();
    if (!q) return;
    setSearchingCovers(true);
    setError('');
    try {
      const res = await window.mausteam.searchOnlineCovers(q);
      setCoverResults(res);
      if (res.length === 0) {
        setError('Nenhuma capa encontrada online para esse termo. Tente outro nome ou configure a chave SteamGridDB em Configurações.');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSearchingCovers(false);
    }
  };

  const handleSelectOnlineCover = async (imageUrl: string) => {
    const gameId = initial?.id || slugify(name || 'jogo');
    try {
      const savedUrl = await window.mausteam.setGameCoverFromUrl(gameId, imageUrl);
      setCoverUrl(savedUrl);
      setCoverResults([]);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const addPathRow = (kind: PathKind) => {
    const defaultTpl =
      kind === 'save'
        ? '{GAME_DIR}/SaveData'
        : kind === 'config'
          ? '{GAME_DIR}/config.ini'
          : kind === 'registry'
            ? 'HKCU\\Software\\MeuDev\\MeuJogo'
            : '{GAME_DIR}/mods';
    const defaultLabel =
      kind === 'save'
        ? 'Saves'
        : kind === 'config'
          ? 'Configurações'
          : kind === 'registry'
            ? 'Registro Windows'
            : 'Pasta de Mods';

    setPaths((prev) => [
      ...prev,
      {
        id: `${kind}-${Date.now()}-${prev.length}`,
        label: defaultLabel,
        kind,
        template: defaultTpl,
      },
    ]);
  };

  const updatePathRow = (index: number, patch: Partial<PathMapping>) => {
    setPaths((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  const removePathRow = (index: number) => {
    setPaths((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Informe o nome do jogo.');
      return;
    }
    if (managementMode === 'full') {
      if (!installDir.trim()) {
        setError('Selecione a pasta onde o jogo está instalado (ou mude para "Apenas Saves, Configs & Mods").');
        return;
      }
      if (!executable.trim()) {
        setError('Informe o arquivo executável (.exe) do jogo.');
        return;
      }
    } else if (paths.filter((p) => p.template.trim().length > 0).length === 0) {
      setError('No modo "Apenas Saves, Configs & Mods", adicione pelo menos um caminho de Save, Config ou Mods.');
      return;
    }

    setError('');
    setSaving(true);
    try {
      const game: GameEntry = {
        id: initial?.id || slugify(name),
        name: name.trim(),
        subtitle: subtitle.trim() || undefined,
        description: initial?.description,
        tags: tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        favorite: initial?.favorite,
        collections: collectionsText
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean),
        coverColor,
        coverUrl: coverUrl.trim() || undefined,
        managementMode,
        installDir: installDir.trim(),
        executable: executable.trim(),
        processName: processName.trim() || undefined,
        launchArgs: launchArgs.trim() || undefined,
        paths: paths.filter((p) => p.template.trim().length > 0),
        github: githubRepo.trim()
          ? {
              ...(initial?.github || {}),
              repo: githubRepo.trim(),
            }
          : undefined,
        backupUrl: backupUrl.trim() || undefined,
        playtimeSeconds: initial?.playtimeSeconds || 0,
        lastPlayedAt: initial?.lastPlayedAt,
        lastBackupAt: initial?.lastBackupAt,
        createdAt: initial?.createdAt || new Date().toISOString(),
        notes: notes.trim() || undefined,
      };
      await onSave(game);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">
            {initial?.id && initial.installDir ? 'Editar Jogo' : 'Adicionar Jogo à Biblioteca'}
          </h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose} type="button">
            <X size={18} />
          </button>
        </div>

        <form className="form-grid" onSubmit={handleSubmit}>
          <div>
            <label className="field-label">Tipo de Gerenciamento</label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <button
                type="button"
                className={`btn ${managementMode === 'full' ? 'btn-primary' : ''}`}
                onClick={() => setManagementMode('full')}
                style={{ justifyContent: 'flex-start', padding: '10px 12px', textAlign: 'left' }}
              >
                <div>
                  <div style={{ fontWeight: 700 }}>Jogo Completo (Launcher + Backup)</div>
                  <div style={{ fontSize: 11.5, opacity: 0.85 }}>
                    Para ports/fan games locais com .exe
                  </div>
                </div>
              </button>
              <button
                type="button"
                className={`btn ${managementMode === 'sync-only' ? 'btn-primary' : ''}`}
                onClick={() => setManagementMode('sync-only')}
                style={{ justifyContent: 'flex-start', padding: '10px 12px', textAlign: 'left' }}
              >
                <div>
                  <div style={{ fontWeight: 700 }}>Apenas Saves, Configs & Mods</div>
                  <div style={{ fontSize: 11.5, opacity: 0.85 }}>
                    Ideal para jogos da Steam/Epic (ex.: Sonic Frontiers)
                  </div>
                </div>
              </button>
            </div>
          </div>

          <div>
            <label className="field-label">
              {managementMode === 'sync-only'
                ? 'Pasta do Jogo (opcional — útil se os mods ou saves ficarem dentro da pasta da Steam)'
                : 'Pasta do Jogo (ex.: C:\\Jogos\\Sonic Dream Team\\Project Dream PC)'}
            </label>
            <div className="input-with-btn">
              <input
                className="input"
                value={installDir}
                onChange={(e) => setInstallDir(e.target.value)}
                placeholder={
                  managementMode === 'sync-only'
                    ? 'Opcional — ex.: C:\\Program Files (x86)\\Steam\\steamapps\\common\\SonicFrontiers'
                    : 'C:\\Jogos\\Sonic Dream Team\\Project Dream PC'
                }
              />
              <button className="btn" type="button" onClick={handlePickInstallDir}>
                <FolderOpen size={15} /> Escolher & Escanear
              </button>
            </div>
          </div>

          <div className="form-row-2">
            <div>
              <label className="field-label">Nome do Jogo</label>
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Sonic Dream Team"
              />
            </div>
            <div>
              <label className="field-label">Subtítulo / Origem</label>
              <input
                className="input"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                placeholder="Fan PC Port"
              />
            </div>
          </div>

          <div className="form-row-2">
            <div>
              <label className="field-label">
                {managementMode === 'sync-only'
                  ? 'Executável ou URI Steam (opcional — ex.: steam://rungameid/1237320)'
                  : 'Executável (.exe)'}
              </label>
              <div className="input-with-btn">
                <input
                  className="input"
                  value={executable}
                  onChange={(e) => setExecutable(e.target.value)}
                  placeholder={
                    managementMode === 'sync-only'
                      ? 'Opcional (ou steam://rungameid/1237320)'
                      : 'ProjectDream.exe'
                  }
                />
                <button className="btn" type="button" onClick={handlePickExe}>
                  <Search size={15} />
                </button>
              </div>
              {detectedExes.length > 0 && (
                <div className="helper-pills">
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Detectado na pasta:</span>
                  {detectedExes.map((exe) => (
                    <button
                      key={exe}
                      type="button"
                      className="pill-btn"
                      onClick={() => setExecutable(exe)}
                    >
                      {exe}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="field-label">
                {managementMode === 'sync-only'
                  ? 'Nome do Processo para Auto-Backup (ex.: SonicFrontiers.exe)'
                  : 'Argumentos de Inicialização (opcional)'}
              </label>
              {managementMode === 'sync-only' ? (
                <input
                  className="input mono"
                  value={processName}
                  onChange={(e) => setProcessName(e.target.value)}
                  placeholder="SonicFrontiers.exe (monitora quando fechar na Steam)"
                />
              ) : (
                <input
                  className="input"
                  value={launchArgs}
                  onChange={(e) => setLaunchArgs(e.target.value)}
                  placeholder="--fullscreen"
                />
              )}
            </div>
          </div>

          <div className="form-row-2">
            <div>
              <label className="field-label">Coleções (separadas por vírgula — ex.: Sonic, Steam)</label>
              <input
                className="input"
                value={collectionsText}
                onChange={(e) => setCollectionsText(e.target.value)}
                placeholder="Sonic, Favoritos, Zerados"
              />
            </div>
            <div>
              <label className="field-label">Tags (separadas por vírgula)</label>
              <input
                className="input"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="Sonic, PC Port, Local"
              />
            </div>
          </div>

          <div className="form-row-2">
            <div>
              <label className="field-label">Repositório GitHub (opcional, para atualizações)</label>
              <input
                className="input"
                value={githubRepo}
                onChange={(e) => setGithubRepo(e.target.value)}
                placeholder="hedge-dev/UnleashedRecomp"
              />
            </div>
            <div>
              <label className="field-label">
                URL do Backup Completo (.zip / Drive / MEGA — jogos 5 GB+)
              </label>
              <input
                className="input mono"
                value={backupUrl}
                onChange={(e) => setBackupUrl(e.target.value)}
                placeholder="https://drive.google.com/file/d/..."
              />
            </div>
          </div>

          <div>
            <label className="field-label">Foto / Capa do Projeto</label>
            <div
              className="game-card-cover"
              style={{
                ...getCoverStyle(coverColor, coverUrl),
                height: 112,
                borderRadius: 12,
                marginBottom: 10,
                border: '1px solid var(--border-strong)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                {coverUrl && (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={handleRemoveCover}
                  >
                    <Trash2 size={13} /> Remover Foto
                  </button>
                )}
              </div>
              <div className="game-card-title">{name || 'Prévia da Capa'}</div>
            </div>

            <div className="input-with-btn" style={{ marginBottom: 8 }}>
              <button type="button" className="btn btn-primary" onClick={handlePickCoverImage}>
                <Image size={15} /> Foto do PC
              </button>
              <input
                className="input"
                value={coverQuery}
                onChange={(e) => setCoverQuery(e.target.value)}
                placeholder="Buscar capa online (Steam / SteamGridDB)..."
              />
              <button
                type="button"
                className="btn"
                disabled={searchingCovers}
                onClick={handleSearchOnlineCovers}
              >
                <Sparkles size={14} /> {searchingCovers ? 'Buscando...' : 'Buscar Online'}
              </button>
            </div>

            {coverResults.length > 0 && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))',
                  gap: 8,
                  marginBottom: 10,
                  padding: 10,
                  background: 'rgba(11,15,23,0.65)',
                  borderRadius: 10,
                  border: '1px solid var(--border)',
                }}
              >
                {coverResults.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectOnlineCover(item.imageUrl)}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 8,
                      overflow: 'hidden',
                      background: '#0f172a',
                      padding: 0,
                      textAlign: 'left',
                    }}
                    title={`Selecionar capa: ${item.title}`}
                  >
                    <img
                      src={item.thumbUrl || item.imageUrl}
                      alt={item.title}
                      style={{ width: '100%', height: 64, objectFit: 'cover', display: 'block' }}
                    />
                    <div
                      style={{
                        fontSize: 10.5,
                        padding: '4px 6px',
                        color: 'var(--text-secondary)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {item.title}
                    </div>
                  </button>
                ))}
              </div>
            )}

            <input
              className="input"
              style={{ marginBottom: 10 }}
              value={coverUrl.startsWith('mausteam-media://') ? '' : coverUrl}
              onChange={(e) => setCoverUrl(e.target.value)}
              placeholder="...ou cole uma URL direta de imagem (https://...)"
            />

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Cor de fundo (fallback):</span>
              {COVER_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setCoverColor(preset)}
                  style={{
                    width: 34,
                    height: 20,
                    borderRadius: 6,
                    background: preset,
                    border: coverColor === preset ? '2px solid white' : '1px solid rgba(255,255,255,0.2)',
                  }}
                />
              ))}
            </div>
          </div>

          <div>
            <div className="panel-header" style={{ marginBottom: 8 }}>
              <label className="field-label" style={{ marginBottom: 0 }}>
                Caminhos de Saves, Configs e Mods (Portáveis)
              </label>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="btn btn-sm" onClick={() => addPathRow('save')}>
                  <Plus size={13} /> Save
                </button>
                <button type="button" className="btn btn-sm" onClick={() => addPathRow('config')}>
                  <Plus size={13} /> Config
                </button>
                <button type="button" className="btn btn-sm" onClick={() => addPathRow('mod')}>
                  <Plus size={13} /> Mods
                </button>
                <button type="button" className="btn btn-sm" onClick={() => addPathRow('registry')}>
                  <Plus size={13} /> Registro
                </button>
              </div>
            </div>

            <div className="helper-pills" style={{ marginBottom: 10 }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Variáveis portáveis:</span>
              {PLACEHOLDERS.map((ph) => (
                <span key={ph} className="tag mono" style={{ fontSize: 11 }}>
                  {ph}
                </span>
              ))}
            </div>

            {paths.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', padding: '10px 0' }}>
                Nenhum caminho mapeado ainda. Adicione onde ficam os saves, configs e mods para ativar backup e portabilidade.
              </div>
            ) : (
              <div className="list-stack">
                {paths.map((item, idx) => (
                  <div
                    key={item.id}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '95px 150px 1fr 34px',
                      gap: 8,
                      alignItems: 'center',
                    }}
                  >
                    <select
                      className="select"
                      value={item.kind}
                      onChange={(e) => updatePathRow(idx, { kind: e.target.value as PathKind })}
                    >
                      <option value="save">Save</option>
                      <option value="config">Config</option>
                      <option value="mod">Mods</option>
                      <option value="registry">Registro</option>
                    </select>
                    <input
                      className="input"
                      value={item.label}
                      onChange={(e) => updatePathRow(idx, { label: e.target.value })}
                      placeholder="Rótulo"
                    />
                    <input
                      className="input mono"
                      value={item.template}
                      onChange={(e) => updatePathRow(idx, { template: e.target.value })}
                      placeholder="{APPDATA}/MeuJogo/save"
                    />
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => removePathRow(idx)}
                      title="Remover"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="field-label">Notas / Instruções do Port</label>
            <textarea
              className="textarea"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex.: Requer controle XInput ou arquivos originais na primeira execução..."
            />
          </div>

          {error && (
            <div style={{ color: '#fca5a5', fontSize: 13, background: 'rgba(239,68,68,0.12)', padding: '8px 12px', borderRadius: 8 }}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
            <button type="button" className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Salvando...' : 'Salvar Jogo'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
