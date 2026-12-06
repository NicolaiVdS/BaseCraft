// The result of Save As > Access Database (.accdb): the counts per level, the report as text, and a button to keep it in a file.
import '../import-text/import-text.css';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EXPORT_LEVEL, exportReportText } from '../../shared/access-write/model';
import type { ExportAccdbResult } from '../../shared/api';
import { api } from '../bridge';
import { errorMessage } from './Modal';

export function ExportReportDialog({ result, onClose }: { result: Extract<ExportAccdbResult, { ok: true }>; onClose(): void }) {
  const { t } = useTranslation();
  const [saveError, setSaveError] = useState<string | null>(null);
  const { report } = result;
  const text = exportReportText(report, t);
  const count = (level: string) => report.lines.filter((l) => EXPORT_LEVEL[l.code] === level).length;
  return (
    <div data-testid="export-report" className="link-dialog">
      <p className="modal-message" data-testid="export-done">{t(result.kind === 'folder' ? 'export.doneFolder' : 'export.done', { path: result.path })}</p>
      <p data-testid="export-counts">{t('export.counts', { carried: count('carried'), approximated: count('approximated'), ignored: count('ignored') })}</p>
      <pre className="link-list" data-testid="export-report-text" style={{ whiteSpace: 'pre-wrap', userSelect: 'text' }}>{text}</pre>
      {saveError && <p className="modal-error" role="alert">{saveError}</p>}
      <div className="modal-buttons">
        <button type="button" className="btn" data-testid="export-report-save" onClick={async () => {
          setSaveError(null);
          try { await api.accessImport.saveReport(text, t('export.report.fileName', { source: report.source })); } // false: cancelled, silent
          catch (e) { const m = errorMessage(e); setSaveError(t(m.key, m.params)); }
        }}>{t('import.report.save')}</button>
        <button type="button" className="btn btn-primary" data-testid="export-close" autoFocus onClick={onClose}>{t('dialog.button.ok')}</button>
      </div>
    </div>
  );
}
