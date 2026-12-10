// The rows a paste could not write (Access's Paste Errors table): which pasted row, which field, why. The others are saved.
import { useTranslation } from 'react-i18next';

export interface PasteError { row: number; field: string; message: string }

export function PasteErrors({ pasted, errors, close, undo }: { pasted: number; errors: PasteError[]; close(v: true): void; undo?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="paste-errors" data-testid="paste-errors">
      <p>{t(undo ? 'datasheet.paste.undoSummary' : 'datasheet.paste.summary', { count: pasted, failed: errors.length })}</p>
      <div className="paste-errors-scroll">
        <table>
          <thead><tr><th>{t('datasheet.paste.colRow')}</th><th>{t('datasheet.paste.colField')}</th><th>{t('datasheet.paste.colReason')}</th></tr></thead>
          <tbody>
            {errors.map((e, i) => <tr key={i}><td>{e.row || ''}</td><td>{e.field}</td><td>{e.message}</td></tr>)}
          </tbody>
        </table>
      </div>
      <div className="modal-buttons">
        <button className="btn btn-primary" data-autofocus data-testid="paste-errors-ok" onClick={() => close(true)}>{t('dialog.button.ok')}</button>
      </div>
    </div>
  );
}
