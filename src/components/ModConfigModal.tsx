import React, { useState } from 'react';
import { Save, Sliders, X } from 'lucide-react';
import type { ModConfigLoaded, ModConfigSchemaElement } from '../../shared/types';

interface ModConfigModalProps {
  config: ModConfigLoaded;
  onSave: (values: Record<string, Record<string, string | number | boolean>>) => Promise<void>;
  onClose: () => void;
}

export const ModConfigModal: React.FC<ModConfigModalProps> = ({ config, onSave, onClose }) => {
  const [values, setValues] = useState<Record<string, Record<string, string | number | boolean>>>(
    () => JSON.parse(JSON.stringify(config.values))
  );
  const [saving, setSaving] = useState(false);

  const setField = (groupName: string, fieldName: string, val: string | number | boolean) => {
    setValues((prev) => ({
      ...prev,
      [groupName]: {
        ...(prev[groupName] || {}),
        [fieldName]: val,
      },
    }));
  };

  const renderControl = (groupName: string, el: ModConfigSchemaElement) => {
    const val = values[groupName]?.[el.Name];
    const typeLower = (el.Type || 'string').toLowerCase();

    // Root-level Enum type match
    const rootEnumOptions = config.enums[el.Type];
    if (rootEnumOptions && rootEnumOptions.length > 0) {
      return (
        <select
          className="select"
          style={{ maxWidth: 260 }}
          value={String(val ?? '')}
          onChange={(e) => {
            const matched = rootEnumOptions.find((o) => String(o.Value) === e.target.value);
            setField(groupName, el.Name, matched ? matched.Value : e.target.value);
          }}
        >
          {rootEnumOptions.map((opt) => (
            <option key={String(opt.Value)} value={String(opt.Value)}>
              {opt.DisplayName}
            </option>
          ))}
        </select>
      );
    }

    // Inline Enum object match
    if (el.Enum && Object.keys(el.Enum).length > 0) {
      return (
        <select
          className="select"
          style={{ maxWidth: 260 }}
          value={String(val ?? '')}
          onChange={(e) => setField(groupName, el.Name, e.target.value)}
        >
          {Object.entries(el.Enum).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      );
    }

    if (typeLower === 'bool') {
      const checked = Boolean(val);
      return (
        <button
          type="button"
          className={`switch ${checked ? 'on' : ''}`}
          onClick={() => setField(groupName, el.Name, !checked)}
        >
          <span className="switch-thumb" />
        </button>
      );
    }

    if (typeLower === 'int' || typeLower === 'float' || typeLower === 'double') {
      return (
        <input
          type="number"
          step={typeLower === 'int' ? 1 : 'any'}
          min={el.MinValue}
          max={el.MaxValue}
          className="input"
          style={{ maxWidth: 150 }}
          value={Number(val ?? 0)}
          onChange={(e) =>
            setField(
              groupName,
              el.Name,
              typeLower === 'int' ? Number.parseInt(e.target.value, 10) || 0 : Number.parseFloat(e.target.value) || 0
            )
          }
        />
      );
    }

    return (
      <input
        className="input"
        style={{ maxWidth: 260 }}
        value={String(val ?? '')}
        onChange={(e) => setField(groupName, el.Name, e.target.value)}
      />
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(values);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sliders size={18} color="#60a5fa" /> Configurar Mod: {config.modName}
          </h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose} type="button">
            <X size={18} />
          </button>
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 14 }}>
          Arquivo de destino: <span className="mono">{config.iniFile}</span>
        </div>

        <form onSubmit={handleSubmit} className="form-grid">
          {config.groups.map((group) => (
            <div key={group.Name} className="panel" style={{ background: 'rgba(11,15,23,0.55)', padding: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>
                {group.DisplayName || group.Name}
              </div>
              <div className="list-stack">
                {group.Elements.map((el) => (
                  <div key={el.Name} className="list-row">
                    <div className="list-row-main">
                      <div className="list-row-title">{el.DisplayName || el.Name}</div>
                      {el.Description && el.Description.length > 0 && (
                        <div className="list-row-sub">{el.Description.join(' ')}</div>
                      )}
                    </div>
                    {renderControl(group.Name, el)}
                  </div>
                ))}
              </div>
            </div>
          ))}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
            <button type="button" className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Save size={15} /> {saving ? 'Salvando...' : 'Salvar Configurações'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
