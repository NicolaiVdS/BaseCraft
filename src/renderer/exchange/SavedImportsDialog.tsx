// Saved Imports: the imports kept in the base, each to run or delete (contenu de useModal().custom). Closes with the name to run,
// or null.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SavedImport } from '../../shared/exchange';
import { api } from '../bridge';
import { useErrorDialog } from '../shell/Modal';
import { SavedList } from './SavedList';

const SOURCE_KEY = { text: 'fmtText', excel: 'fmtExcel', xml: 'fmtXml' } as const;

export function SavedImportsDialog({ onClose }: { onClose(v: string | null): void }) {
  const { t } = useTranslation();
  const showError = useErrorDialog();
  const [list, setList] = useState<Record<string, SavedImport> | null>(null);
  const load = () => api.exchange.savedImportList().then(setList, (e: unknown) => { void showError(e); });
  useEffect(() => { void load(); }, []);
  const remove = (name: string) => api.exchange.deleteSavedImport(name).then(load, (e: unknown) => { void showError(e); });
  const names = Object.keys(list ?? {});
  /** Rename and describe: saved under the new name, the old one removed (nothing is lost if the second step fails). */
  const edit = async (name: string, next: { name: string; description: string }): Promise<string | null> => {
    const cur = list![name]!;
    if (next.name !== name && names.some((k) => k !== name && k.toLowerCase() === next.name.toLowerCase())) return 'exchange.savedExists';
    const { description: _old, ...rest } = cur;
    try {
      await api.exchange.saveSavedImport(next.name, { ...rest, ...(next.description ? { description: next.description } : {}) });
      if (next.name !== name) await api.exchange.deleteSavedImport(name);
    } catch (e) { await showError(e); return null; }
    await load();
    return null;
  };
  return (
    <div>
      {list !== null && names.length === 0 && <p className="dialog-empty" data-testid="saved-import-empty">{t('exchange.savedImportEmpty')}</p>}
      <SavedList prefix="saved-import" onRun={onClose} onDelete={(n) => void remove(n)} onEdit={edit}
        items={names.map((n) => { const v = list![n]!; return { name: n, ...(v.description ? { description: v.description } : {}), detail: `${t(`exchange.${SOURCE_KEY[v.source]}`)}: ${v.plan.target.table}` }; })} />
      <div className="modal-buttons">
        <button type="button" className="btn btn-primary" data-testid="saved-import-close" onClick={() => onClose(null)}>{t('dialog.button.ok')}</button>
      </div>
    </div>
  );
}
