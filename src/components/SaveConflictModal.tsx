import React from 'react';
import { AlertTriangle, Cloud, HardDrive, X } from 'lucide-react';
import type { SaveConflictInfo } from '../../shared/types';
import { formatBytes, formatDateTime } from '../utils/format';

interface SaveConflictModalProps {
  conflict: SaveConflictInfo;
  busy: boolean;
  onChoose: (choice: 'local' | 'remote') => Promise<void>;
  onClose: () => void;
}

export const SaveConflictModal: React.FC<SaveConflictModalProps> = ({
  conflict,
  busy,
  onChoose,
  onClose,
}) => {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 620 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={20} color="#f59e0b" /> Conflito de Saves — {conflict.gameName}
          </h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose} type="button">
            <X size={18} />
          </button>
        </div>

        <p style={{ color: 'var(--text-secondary)', fontSize: 13.5, marginBottom: 18 }}>
          Tanto <strong>este PC</strong> quanto <strong>{conflict.remoteSnapshot.machineName}</strong> modificaram os saves desde a última sincronização. Escolha qual versão você quer manter antes de abrir o jogo (um backup de segurança será guardado automaticamente):
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 16 }}>
          <div className="panel" style={{ background: 'rgba(11, 15, 23, 0.65)', padding: 16 }}>
            <div className="list-row-title" style={{ marginBottom: 8 }}>
              <HardDrive size={16} color="#60a5fa" /> Save Local (Este PC)
            </div>
            <div className="list-row-sub" style={{ marginBottom: 14 }}>
              Modificado em: <strong>{formatDateTime(conflict.localLatestMtime)}</strong>
              <br />
              Arquivos: {conflict.localFilesCount} ({formatBytes(conflict.localTotalBytes)})
            </div>
            <button
              className="btn btn-primary"
              style={{ width: '100%' }}
              disabled={busy}
              onClick={() => onChoose('local')}
            >
              Manter Local e Enviar
            </button>
          </div>

          <div className="panel" style={{ background: 'rgba(11, 15, 23, 0.65)', padding: 16, borderColor: 'rgba(16,185,129,0.4)' }}>
            <div className="list-row-title" style={{ marginBottom: 8 }}>
              <Cloud size={16} color="#10b981" /> Save do Cofre ({conflict.remoteSnapshot.machineName})
            </div>
            <div className="list-row-sub" style={{ marginBottom: 14 }}>
              Salvo em: <strong>{formatDateTime(conflict.remoteSnapshot.createdAt)}</strong>
              <br />
              Arquivos: {conflict.remoteSnapshot.filesCount} ({formatBytes(conflict.remoteSnapshot.totalBytes)})
            </div>
            <button
              className="btn btn-primary"
              style={{ width: '100%', background: '#10b981', borderColor: '#10b981' }}
              disabled={busy}
              onClick={() => onChoose('remote')}
            >
              Usar Save do Cofre
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
