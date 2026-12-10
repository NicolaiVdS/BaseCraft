// Saved Exports (F4): the exports kept in the base, each to run or delete (contenu de useModal().custom). Closes with the name to
// run, or null.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SavedExport } from '../../shared/exchange';
import { api } from '../bridge';
import { useErrorDialog } from '../shell/Modal';
import { SavedList } from './SavedList';

const FORMAT_KEY = { text: 'fmtText', excel: 'fmtExcel', xml: 'fmtXml', html: 'fmtHtml', rtf: 'fmtRtf', pdf: 'fmtPdf', dbf: 'fmtDbf', merge: 'fmtMerge' } as const;

export function SavedExportsDialog({ onClose }: { onClose(v: string | null): void }) {
  const { t } = useTranslation();
  const showError = useErrorDialog();
  const [list, setList] = useState<Record<string, SavedExport> | null>(null);
  const load = () => api.exchange.savedList().then(setList, (e: unknown) => { void showError(e); });
  useEffect(() => { void load(); }, []);
  const remove = (name: string) => api.exchange.deleteSaved(name).then(load, (e: unknown) => { void showError(e); });
  const names = Object.keys(list ?? {});
  /** Rename and describe: saved under the new name, the old one removed (nothing is lost if the second step fails). */
  const edit = async (name: string, next: { name: string; description: string }): Promise<string | null> => {
    const cur = list![name]!;
    if (next.name !== name && names.some((k) => k !== name && k.toLowerCase() === next.name.toLowerCase())) return 'exchange.savedExists';
    const { description: _old, ...rest } = cur;
    try {
      await api.exchange.saveSaved(next.name, { ...rest, ...(next.description ? { description: next.description } : {}) });
      if (next.name !== name) await api.exchange.deleteSaved(name);
    } catch (e) { await showError(e); return null; }
    await load();
    return null;
  };
  return (
    <div>
      {list !== null && names.length === 0 && <p className="dialog-empty" data-testid="saved-empty">{t('exchange.savedEmpty')}</p>}
      <SavedList prefix="saved" onRun={onClose} onDelete={(n) => void remove(n)} onEdit={edit}
        items={names.map((n) => { const v = list![n]!; return { name: n, ...(v.description ? { description: v.description } : {}), detail: `${t(`exchange.${FORMAT_KEY[v.format]}`)}: ${v.name}` }; })} />
      <div className="modal-buttons">
        <button type="button" className="btn btn-primary" data-testid="saved-close" onClick={() => onClose(null)}>{t('dialog.button.ok')}</button>
      </div>
    </div>
  );
}
