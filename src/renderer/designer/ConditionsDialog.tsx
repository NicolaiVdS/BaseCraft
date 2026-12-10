// Format › Conditional Formatting: the rules of the one selected text box or combo box (Access's Rules Manager, kept small): each is
// "Field value is between / equal to / greater than…" or "Expression is…" with a format (bold, italic, underline, colours).
// The first rule that holds applies at run time (forms: calc.ts, reports: band.ts). Rules are stored as JSON in FormatConditions.
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { colorCss } from '../../shared/design/colors';
import { useDocTheme } from '../design/doc-theme';
import { ColorPicker } from './ColorPicker';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { COND_OPS, readConditions, writeConditions, type CondOp, type FormatCondition } from '../../shared/design/format-conditions';
import { toCanonical, toDisplay, type DisplayContext } from '../../shared/expr/localize';
import { withUserFunctions } from '../../shared/expr/user-functions';
import type { ModalApi } from '../shell/Modal';
import { findControl, type DesignerAction, type DesignerState } from './designer-model';

/** The names of the selected controls when all of them take rules (text boxes and combo boxes: measured in Access, the only controls
 *  with FormatConditions), else none. */
export function conditionTargets(s: DesignerState): string[] {
  if (s.selection.kind !== 'controls' || !s.selection.names.length || s.selection.cells?.length) return [];
  const cs = s.selection.names.map((n) => findControl(s.doc, n)?.control);
  return cs.every((c) => c && (c.kind === 'textBox' || c.kind === 'comboBox')) ? cs.map((c) => c!.name) : [];
}
/** The first of them, or null: the commands are enabled when there is one. */
export const conditionTarget = (s: DesignerState): string | null => conditionTargets(s)[0] ?? null;

const show = (canonical: string | undefined, ctx: DisplayContext): string => {
  if (canonical === undefined) return '';
  try { return toDisplay(canonical, ctx, { functions: withUserFunctions() }); } catch { return canonical; }
};
/** The typed operand in canonical form; a text that does not read throws. */
const store = (text: string, ctx: DisplayContext): string => toCanonical(text.trim(), ctx, { functions: withUserFunctions(), aggregates: false });

/** A bar's limit is a number (the drawing reads it as one): an expression is refused rather than ignored. */
const plainNumber = (canonical: string): string => { if (!Number.isFinite(Number(canonical))) throw new Error('not a number'); return canonical; };

function ConditionsDialog(p: { rules: FormatCondition[]; display: DisplayContext; forms: boolean; several?: string; close(v: FormatCondition[] | null): void }) {
  const { t } = useTranslation();
  // the operands are edited in the interface language (display form) and stored canonical
  const [rows, setRows] = useState<FormatCondition[]>(() => p.rules.map((r) => ({ ...r, a: show(r.a, p.display), ...(r.b === undefined ? {} : { b: show(r.b, p.display) }) })));
  const [bad, setBad] = useState<number | null>(null);
  const [badKey, setBadKey] = useState('designer.cond.invalid');
  const set = (i: number, patch: Partial<FormatCondition>) => { setBad(null); setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r))); };
  const move = (i: number, to: number) => { const next = [...rows]; next.splice(to, 0, next.splice(i, 1)[0]!); setRows(next); };   // the first rule that holds applies: the order is the priority
  const OPS = COND_OPS.filter((o) => p.forms || o !== 'hasFocus');   // a report has no focus
  const clear = (i: number, key: 'fore' | 'back') => setRows(rows.map((r, j) => { if (j !== i) return r; const { [key]: _gone, ...rest } = r; return rest; }));
  const ok = () => {
    const out: FormatCondition[] = [];
    for (const [i, r] of rows.entries()) {
      const two = r.op === 'between' || r.op === 'notBetween';
      if (r.op === 'dataBar') {   // a limit that is not automatic needs its value; an automatic one has none
        const lim = (kind: 'short' | 'long', text: string) => (r.bar?.[kind] && !text.trim() ? null : r.bar?.[kind] ? plainNumber(store(text, p.display)) : '');
        try {
          const a = lim('short', r.a), b = lim('long', r.b ?? '');
          if (a === null || b === null) { setBad(i); setBadKey('designer.cond.incomplete'); return; }
          out.push({ ...r, a, b });
        } catch { setBad(i); setBadKey('designer.cond.invalid'); return; }
        continue;
      }
      if (r.op !== 'hasFocus' && (!r.a.trim() || (two && !r.b?.trim()))) { setBad(i); setBadKey('designer.cond.incomplete'); return; }   // an empty rule is said, not dropped
      const { b, ...rest } = r;
      try { out.push({ ...rest, a: r.op === 'hasFocus' ? '' : store(r.a, p.display), ...(two ? { b: store(b!, p.display) } : {}) }); } catch { setBad(i); setBadKey('designer.cond.invalid'); return; }
    }
    p.close(out);
  };
  const [picking, setPicking] = useState<{ i: number; key: 'fore' | 'back' } | null>(null);
  const { theme, mode } = useDocTheme();
  // an unset colour is drawn crossed (none = Automatic), never black; the picker is the application's own
  const colour = (i: number, key: 'fore' | 'back', label: string) => (
    <span className="cond-colour">{label}
      <button type="button" className={`cond-swatch${rows[i]![key] ? '' : ' is-none'}`} data-testid={`cond-${key}-${i}`} aria-label={label} aria-expanded={picking?.i === i && picking.key === key}
        style={rows[i]![key] ? { background: colorCss(rows[i]![key]!, undefined, { theme, mode }) } : undefined} onClick={() => setPicking(picking?.i === i && picking.key === key ? null : { i, key })} />
    </span>
  );
  const picker = (i: number) => picking?.i === i && (
    <div className="cond-picker" data-testid={`cond-picker-${i}`}>
      <ColorPicker value={rows[i]![picking.key]} fill={picking.key === 'back'} transparent={false} theme={theme} mode={mode} testId={`cond-picker-${i}-colors`}
        onPick={(c) => { if (c === null || c === 'transparent') clear(i, picking.key); else set(i, { [picking.key]: c }); setPicking(null); }} />
    </div>
  );
  return (
    <div className="cond-dialog" data-testid="cond-dialog">
      {p.several && <p className="dialog-note" data-testid="cond-several">{t('designer.cond.multiple', { name: p.several })}</p>}
      <div className="cond-rules dialog-list">
        {!rows.length && <p className="dialog-empty">{t('designer.cond.empty')}</p>}
        {rows.map((r, i) => (
          <div key={i} className="cond-rule" role="group" aria-label={t('designer.cond.rule', { n: i + 1 })} data-testid={`cond-rule-${i}`}>
            <div className="cond-line">
              <select aria-label={t('designer.cond.rule', { n: i + 1 })} data-testid={`cond-op-${i}`} value={r.op} onChange={(e) => set(i, { op: e.target.value as CondOp })}>
                {OPS.map((o) => <option key={o} value={o}>{t(`designer.cond.op.${o}`)}</option>)}
              </select>
              {r.op !== 'hasFocus' && r.op !== 'dataBar' && <input type="text" className="cond-value" data-testid={`cond-a-${i}`} aria-label={t('designer.cond.rule', { n: i + 1 })} value={r.a} onChange={(e) => set(i, { a: e.target.value })} />}
              {(r.op === 'between' || r.op === 'notBetween') && <><span className="cond-and">{t('designer.cond.and')}</span><input type="text" className="cond-value" data-testid={`cond-b-${i}`} aria-label={t('designer.cond.and')} value={r.b ?? ''} onChange={(e) => set(i, { b: e.target.value })} /></>}
              <button type="button" className="cond-clear" data-testid={`cond-up-${i}`} disabled={i === 0} aria-label={t('designer.cond.moveUp')} title={t('designer.cond.moveUp')} onClick={() => move(i, i - 1)}><ArrowUp size={16} aria-hidden /></button>
              <button type="button" className="cond-clear" data-testid={`cond-down-${i}`} disabled={i === rows.length - 1} aria-label={t('designer.cond.moveDown')} title={t('designer.cond.moveDown')} onClick={() => move(i, i + 1)}><ArrowDown size={16} aria-hidden /></button>
              <button type="button" className="cond-clear" data-testid={`cond-remove-${i}`} aria-label={t('designer.cond.remove')} title={t('designer.cond.remove')}
                onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={16} aria-hidden /></button>
            </div>
            {r.op === 'dataBar' && (['short', 'long'] as const).map((k) => (
              <div key={k} className="cond-line cond-bar" data-testid={`cond-bar-${k}-${i}`}>
                <span className="cond-and">{t(`designer.cond.bar.${k === 'short' ? 'shortest' : 'longest'}`)}</span>
                <select aria-label={t(`designer.cond.bar.${k === 'short' ? 'shortest' : 'longest'}`)} data-testid={`cond-bar-${k}-limit-${i}`} value={r.bar?.[k] ?? 'auto'}
                  onChange={(e) => { const v = e.target.value; const { [k]: _old, ...rest } = r.bar ?? {}; set(i, { bar: { ...rest, ...(v === 'auto' ? {} : { [k]: v as 'number' | 'percent' }) } }); }}>
                  {(['auto', 'number', 'percent'] as const).map((o) => <option key={o} value={o}>{t(`designer.cond.bar.limit.${o}`)}</option>)}
                </select>
                {r.bar?.[k] && <input type="text" className="cond-value" data-testid={`cond-bar-${k}-value-${i}`} value={(k === 'short' ? r.a : r.b) ?? ''} onChange={(e) => set(i, k === 'short' ? { a: e.target.value } : { b: e.target.value })} />}
              </div>
            ))}
            <div className="cond-format">
              <label><input type="checkbox" data-testid={`cond-enabled-${i}`} checked={r.enabled !== false} onChange={(e) => set(i, { enabled: e.target.checked ? undefined : false })} /> {t('designer.cond.enabled')}</label>
              {r.op === 'dataBar' && <label><input type="checkbox" data-testid={`cond-bar-only-${i}`} checked={r.bar?.only === true} onChange={(e) => { const { only: _o, ...rest } = r.bar ?? {}; set(i, { bar: e.target.checked ? { ...rest, only: true } : rest }); }} /> {t('designer.cond.bar.only')}</label>}
              {r.op !== 'dataBar' && (['bold', 'italic', 'underline'] as const).map((k) => (
                <label key={k}><input type="checkbox" data-testid={`cond-${k}-${i}`} checked={r[k] === true} onChange={(e) => set(i, { [k]: e.target.checked })} /> {t(`ribbon.cmd.${k}`)}</label>
              ))}
              {colour(i, 'fore', r.op === 'dataBar' ? t('designer.cond.bar.color') : t('prop.ForeColor'))}
              {r.op !== 'dataBar' && colour(i, 'back', t('prop.BackColor'))}
            </div>
            {picker(i)}
            {bad === i && <div role="alert" className="modal-error" data-testid="cond-error">{t(badKey, { n: i + 1 })}</div>}
          </div>
        ))}
      </div>
      <div className="modal-buttons">
        <button type="button" className="btn" data-testid="cond-add" onClick={() => setRows([...rows, { op: 'between', a: '', b: '', bold: true }])}>{t('designer.cond.add')}</button>
        <button type="button" className="btn btn-primary" data-testid="cond-ok" onClick={ok}>{t('dialog.button.ok')}</button>
        <button type="button" className="btn" data-testid="cond-cancel" onClick={() => p.close(null)}>{t('dialog.button.cancel')}</button>
      </div>
    </div>
  );
}

/** Opens the rules of the selected text boxes and combo boxes (those of the first when several are selected: OK writes them on all);
 *  resolves the edit that stores them (null: cancelled, nothing to edit). `forms`: « field has focus » exists in a form only. */
export async function editConditions(modal: ModalApi, s: DesignerState, display: DisplayContext, forms = true): Promise<DesignerAction | null> {
  const names = conditionTargets(s);
  const c = names.length ? findControl(s.doc, names[0]!)?.control : undefined;
  if (!c) return null;
  const same = names.every((n) => findControl(s.doc, n)?.control.props.FormatConditions === c.props.FormatConditions);
  const rules = await modal.custom<FormatCondition[]>((close) => <ConditionsDialog rules={readConditions(c.props.FormatConditions)} display={display} forms={forms}
    several={names.length > 1 && !same ? c.name : undefined} close={close} />, { titleKey: 'ribbon.cmd.conditionalFormatting' });
  return rules === null ? null : { type: 'setProp', targets: names.map((name) => ({ kind: 'control' as const, name })), name: 'FormatConditions', value: writeConditions(rules) };
}
