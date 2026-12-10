// What Repair did, as Access's report of Compact and Repair does: the new file, a line per table (rows saved, rows lost), what else was lost.
// Never says « repaired » when something is missing. The same lines are in the table « Recovery Errors » of the new base.
import { useEffect, useRef, useState } from 'react';
import { api } from '../bridge';
import { useTranslation } from 'react-i18next';
import type { LostRange, RepairResult, RepairTable } from '../../shared/repair';
import { recoveryEntries } from '../../shared/repair';

const range = (r: LostRange): string => (r.to === null ? `${r.from}…` : r.from === r.to ? `${r.from}` : `${r.from}–${r.to}`);
/** The « Rows lost » cell: none, the exact number, or what is known of it (the row numbers). */
export function lostCell(t: RepairTable, unknown: (where: string) => string): string {
  if (t.unreadable) return '—';
  const where = [...t.lostRanges.map(range), ...t.lostRows.slice(0, 20).map(String)].slice(0, 6).join(', ');
  if (t.lostCount !== null) return String(t.lostCount + t.refused);
  if (t.lostRanges.length || t.lostRows.length) return unknown(where);
  return String(t.refused);
}

export function RepairReportDialog({ result, onClose }: { result: RepairResult; onClose(openIt: boolean): void }) {
  const { t } = useTranslation();
  const { report, target } = result;
  const lines = recoveryEntries(report);
  return (
    <div data-testid="repair-report" className="link-dialog repair-dialog" style={{ overflowWrap: 'anywhere' }}>
      <p className="modal-message" data-testid="repair-summary">{t(report.complete ? 'repair.doneComplete' : report.dataLost ? 'repair.doneLost' : 'repair.doneRebuilt', { target })}</p>
      <p data-testid="repair-objects">{t('repair.objects', { objects: report.objectsSaved, pictures: report.picturesSaved })}</p>
      <div className="link-list" data-testid="repair-tables" style={{ userSelect: 'text' }}>
        <table style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead>
            <tr>{['repair.colTable', 'repair.colSaved', 'repair.colLost'].map((k) => <th key={k} style={{ textAlign: 'left', padding: '2px 8px', borderBottom: '1px solid var(--border, #888)' }}>{t(k)}</th>)}</tr>
          </thead>
          <tbody>
            {report.tables.map((x) => (
              <tr key={x.name} data-testid={`repair-table-${x.name}`}>
                <td style={{ padding: '2px 8px' }}>{x.name}</td>
                <td style={{ padding: '2px 8px' }}>{x.saved}</td>
                <td style={{ padding: '2px 8px', fontWeight: lostCell(x, () => '?') === '0' ? 'normal' : 'bold' }}>{lostCell(x, (where) => t('repair.lostUnknown', { where }))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lines.length > 0 && (
        <>
          <p style={{ marginBottom: 2 }}><b>{t('repair.problems')}</b></p>
          <ul className="link-list" data-testid="repair-problems" style={{ userSelect: 'text', margin: 0, paddingLeft: 18 }}>
            {lines.map((e, i) => <li key={i}>{t(`repair.entry.${e.code}`, { name: e.name, kind: t(`repair.kind.${e.kind}`, { defaultValue: e.kind }), ...e.params })}</li>)}
          </ul>
        </>
      )}
      <p>{t('repair.openNow')}</p>
      <div className="modal-buttons">
        <button type="button" className="btn btn-primary" data-testid="repair-open" autoFocus onClick={() => onClose(true)}>{t('dialog.button.yes')}</button>
        <button type="button" className="btn" data-testid="repair-close" onClick={() => onClose(false)}>{t('dialog.button.no')}</button>
      </div>
    </div>
  );
}

/** The wait while the repair runs: starts it as it appears, shows where it is, lets it be cancelled (it leaves nothing), reports its end to the modal queue. */
export function RepairRunning({ path, run, onDone }: { path: string | undefined; run(path: string | undefined): Promise<RepairResult>; onDone(v: { result?: RepairResult; error?: unknown }): void }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<{ done: number; total: number; label?: string } | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; // the modal queue may render again: the repair runs once
    started.current = true;
    const off = api.base.onRepairProgress(setStep);
    run(path).then((result) => onDone({ result }), (error) => onDone({ error })).finally(off);
  }, [path, run, onDone]);
  return (
    <div data-testid="repair-working">
      <p className="modal-message" role="status">{t('repair.working')}{step?.label ? ` ${step.label}` : ''}{step && step.total > 0 ? ` (${step.done}/${step.total})` : ''}</p>
      <div className="modal-buttons"><button type="button" className="btn" data-testid="repair-cancel" onClick={() => void api.base.repairCancel()}>{t('dialog.button.cancel')}</button></div>
    </div>
  );
}
