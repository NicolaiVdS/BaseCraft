// The list of Saved Imports / Saved Exports (Access's Manage Data Tasks): one row per task, sorted by name, with its description (or
// what it does), Run, Edit (name and description) and Delete. Columns keep their place whatever the names are.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { validSavedName } from '../../shared/exchange';

export interface SavedItem { name: string; description?: string; detail: string }
const MAX_DESCRIPTION = 255;

export function SavedList({ items, prefix, onRun, onDelete, onEdit }: {
  items: SavedItem[]; prefix: string;
  onRun(name: string): void; onDelete(name: string): void;
  /** Rename and/or describe: resolves with an error message key, or null once saved. */
  onEdit(name: string, next: { name: string; description: string }): Promise<string | null>;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const edit = (it: SavedItem) => { setEditing(it.name); setName(it.name); setDescription(it.description ?? ''); setError(null); };
  const save = async () => {
    if (!validSavedName(name.trim())) { setError('exchange.savedName'); return; }
    const key = await onEdit(editing!, { name: name.trim(), description: description.trim().slice(0, MAX_DESCRIPTION) });
    if (key) setError(key); else setEditing(null);
  };
  return (
    <ul className="modal-list" data-testid={`${prefix}-list`} style={{ listStyle: 'none', padding: 0, margin: 0 }}>
      {sorted.map((it) => (
        <li key={it.name} data-testid={`${prefix}-${it.name}`} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto auto auto', gap: 6, alignItems: 'center', padding: '4px 0' }}>
          {editing === it.name ? (
            <form style={{ gridColumn: '1 / -1', display: 'grid', gap: 4 }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <label className="modal-field"><span>{t('exchange.savedName')}</span>
                <input data-testid={`${prefix}-name`} value={name} maxLength={64} onChange={(e) => setName(e.target.value)} autoFocus /></label>
              <label className="modal-field"><span>{t('exchange.savedDescription')}</span>
                <input data-testid={`${prefix}-description`} value={description} maxLength={MAX_DESCRIPTION} onChange={(e) => setDescription(e.target.value)} /></label>
              {error && <p role="alert" className="muted" data-testid={`${prefix}-error`}>{t(error)}</p>}
              <div className="modal-buttons">
                <button type="submit" className="btn btn-primary" data-testid={`${prefix}-save`}>{t('exchange.savedSave')}</button>
                <button type="button" className="btn" data-testid={`${prefix}-cancel`} onClick={() => setEditing(null)}>{t('dialog.button.cancel')}</button>
              </div>
            </form>
          ) : (
            <>
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{it.name}<br /><em className="muted">{it.description || it.detail}</em></span>
              <button type="button" className="btn" data-testid={`${prefix}-run-${it.name}`} onClick={() => onRun(it.name)}>{t('exchange.savedRun')}</button>
              <button type="button" className="btn" data-testid={`${prefix}-edit-${it.name}`} onClick={() => edit(it)}>{t('exchange.savedEdit')}</button>
              <button type="button" className="btn" data-testid={`${prefix}-delete-${it.name}`} onClick={() => onDelete(it.name)}>{t('exchange.savedDelete')}</button>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
