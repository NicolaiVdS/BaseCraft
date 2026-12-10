// Filter By Form in place (a datasheet): the same sheet with one blank row, each cell a text box that takes the criterion (the field's values as its
// list, typed or picked), check boxes in three states, « Look for » and « Or » tabs under the sheet. The cells are real inputs (no canvas editor in
// between), so what is typed at once, Tab from cell to cell and Enter all work as in any form. Criteria are read when Apply is pressed.
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import type { SqlValue } from '../../shared/coerce';
import { ExprSyntaxError } from '../../shared/expr/ast';
import { criteriaTypeOf } from '../../shared/expr/criteria-text';
import { toCanonical, toDisplay, type DisplayContext } from '../../shared/expr/localize';
import { lookupOf, sameName, type FieldDef } from '../../shared/field-types';
import { exprErrorText } from '../expr/error-text';
import type { FilterTab } from './filter-forms';
import { selectionCriteria } from './filter-model';

export interface FilterByFormHandle { apply(): void }
interface Props {
  fields: FieldDef[]; ctx: DisplayContext; initial: FilterTab[]; values(field: string): Promise<SqlValue[] | null>;
  /** a Lookup or multivalued field's list: the text shown and the value stored (null: none) */ picks?(field: string): Promise<{ value: SqlValue; text: string }[] | null>;
  onApply(tabs: FilterTab[]): void; onSaveQuery(tabs: FilterTab[]): void; onClose(): void; handle: Ref<FilterByFormHandle>;
}
const shown = (c: string, ctx: DisplayContext): string => { try { return toDisplay(c, ctx, { criteria: true }); } catch { return c; } };
const isBox = (f: FieldDef) => f.props.type === 'yesNo';
/** Attachments and what a criterion cannot name are not filtered here. */
const disabled = (f: FieldDef) => f.props.type === 'attachment' || !!f.props.calculated;
const LISTED = ['shortText', 'number', 'currency', 'autoNumber', 'hyperlink'];

export function FilterByFormSheet({ fields, ctx, initial, values, picks, onApply, onSaveQuery, onClose, handle }: Props) {
  const { t } = useTranslation();
  const names = useMemo(() => fields.map((f) => f.name), [fields]);
  // text cells hold what is typed (display form); check boxes hold 'true' / 'false' / '' (any)
  const [tabs, setTabs] = useState<Record<string, string>[]>(() => [...(initial.length ? initial : [{}]).map((tab) => Object.fromEntries(Object.entries(tab).map(([f, c]) => [f, shown(c, ctx)]))), {}]);
  const [at, setAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [listed, setListed] = useState<Record<string, string[]>>({});
  const [choices, setChoices] = useState<Record<string, { value: SqlValue; text: string }[]>>({});
  const find = (n: string) => fields.find((f) => sameName(f.name, n));
  const edit = (name: string, text: string) => { setError(null); setTabs((ts) => { const next = ts.map((x, i) => (i === at ? { ...x, [name]: text } : x)); return at === ts.length - 1 && text.trim() !== '' ? [...next, {}] : next; }); };
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, [at]);
  useEffect(() => {
    let live = true;
    void Promise.all(fields.filter((f) => LISTED.includes(f.props.type) && !lookupOf(f) && !disabled(f)).map(async (f) => {
      const v = await values(f.name).catch(() => null);
      return [f.name, v ? v.filter((x): x is string | number => x !== null && x !== '').map(String) : null] as const;
    })).then((all) => { if (live) setListed(Object.fromEntries(all.flatMap(([n, v]) => (v ? [[n, v] as const] : [])))); });
    void Promise.all(fields.filter((f) => !disabled(f)).map(async (f) => [f.name, await picks?.(f.name).catch(() => null)] as const))
      .then((all) => { if (live) setChoices(Object.fromEntries(all.flatMap(([n, v]) => (v?.length ? [[n, v] as const] : [])))); });
    return () => { live = false; };
  }, []);
  // a criterion that is one choice's value shows that choice's text (the lists arrive after the first draw)
  useEffect(() => {
    if (!Object.keys(choices).length) return;
    setTabs((ts) => ts.map((row) => Object.fromEntries(Object.entries(row).map(([n, v]) => {
      const f = fields.find((x) => sameName(x.name, n)), ch = choices[f?.name ?? ''];
      const hit = f && ch ? ch.find((c) => { try { return shown(selectionCriteria('equals', f, c.value), ctx) === v; } catch { return false; } }) : undefined;
      return [n, hit ? hit.text : v];
    }))));
  }, [choices]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** The tabs as criteria, or the first one that cannot be read. */
  const read = (): FilterTab[] | null => {
    const out: FilterTab[] = [];
    for (const tab of tabs) {
      const one: FilterTab = {};
      for (const [n, text] of Object.entries(tab)) {
        const f = find(n);
        if (!f) continue;
        if (isBox(f)) { if (text === 'true' || text === 'false') one[f.name] = selectionCriteria('selected', f, null).replace('True', text === 'true' ? 'True' : 'False'); continue; }
        if (text.trim() === '') continue;
        const ch = choices[f.name]?.find((c) => c.text.trim().toLowerCase() === text.trim().toLowerCase());   // a shown text of the list: its stored value filters
        if (ch) { one[f.name] = selectionCriteria('equals', f, ch.value); continue; }
        try { one[f.name] = toCanonical(text, ctx, { criteria: true, fields: names, aggregates: false, ...(criteriaTypeOf(f.props.type) ? { fieldType: criteriaTypeOf(f.props.type)! } : {}) }); }
        catch (e) { setError(t('datasheet.filterForm.badCriterion', { field: f.props.caption || f.name, message: e instanceof ExprSyntaxError ? exprErrorText(t, e.code) : t('expr.error.tooComplex') })); return null; }
      }
      if (Object.keys(one).length) out.push(one);
    }
    return out;
  };
  useImperativeHandle(handle, () => ({ apply: () => { const r = read(); if (r) onApply(r); } }));
  const row = tabs[at] ?? {};
  return (
    <div className="ds-fbf" data-testid="filter-by-form">
      <div className="ds-grid ds-fbf-grid" role="region" aria-label={t('datasheet.filterForm.title')}>
        <table className="ds-fbf-table">
          <thead><tr><th className="ds-fbf-marker" />{fields.map((f) => <th key={f.name}>{f.props.caption || f.name}</th>)}</tr></thead>
          <tbody><tr><td className="ds-fbf-marker">1</td>{fields.map((f, i) => (
            <td key={f.name}>
              {disabled(f) ? <input className="ff-tab-input" disabled aria-label={f.name} />
                : isBox(f) ? <input type="checkbox" className="frun-check" aria-label={f.name} data-testid={`ff-${f.name}`} ref={(el) => { if (el) el.indeterminate = row[f.name] !== 'true' && row[f.name] !== 'false'; }}
                  checked={row[f.name] === 'true'} onChange={() => edit(f.name, row[f.name] === 'true' ? 'false' : row[f.name] === 'false' ? '' : 'true')} />   // any -> Yes -> No -> any
                : <input className="ff-tab-input" ref={i === 0 || (!first.current && false) ? first : undefined} data-testid={`ff-${f.name}`} aria-label={f.props.caption || f.name} list={choices[f.name] || listed[f.name] ? `ffl-${f.name}` : undefined}
                  value={row[f.name] ?? ''} onChange={(e) => edit(f.name, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); const r = read(); if (r) onApply(r); } }} />}
              {(choices[f.name] || listed[f.name]) && <datalist id={`ffl-${f.name}`}>{(choices[f.name]?.map((c) => c.text) ?? listed[f.name]!).map((v) => <option key={v} value={v} />)}</datalist>}
            </td>
          ))}</tr></tbody>
        </table>
      </div>
      {error && <p role="alert" className="ff-error" data-testid="ff-error">{error}</p>}
      <div className="ds-fbf-bar">
        <div className="ff-tabs" role="tablist">
          {tabs.map((_, i) => <button key={i} type="button" role="tab" aria-selected={i === at} data-testid={`ff-tab-${i}`} className={i === at ? 'is-on' : ''} onClick={() => setAt(i)}>{t(i === 0 ? 'datasheet.filterForm.lookFor' : 'datasheet.filterForm.or')}</button>)}
        </div>
        <div className="ds-fbf-actions">
          <button type="button" className="btn btn-primary" data-testid="ff-apply" onClick={() => { const r = read(); if (r) onApply(r); }}>{t('datasheet.filterForm.apply')}</button>
          <button type="button" className="btn" data-testid="ff-clear" onClick={() => { setError(null); setTabs([{}, {}]); setAt(0); }}>{t('datasheet.filterForm.clearGrid')}</button>
          <button type="button" className="btn" data-testid="ff-delete-tab" disabled={tabs.length <= 2} onClick={() => { setTabs((ts) => ts.filter((_, i) => i !== at)); setAt(0); }}>{t('datasheet.filterForm.deleteTab')}</button>
          <button type="button" className="btn" data-testid="ff-save-query" onClick={() => { const r = read(); if (r) onSaveQuery(r); }}>{t('datasheet.filterForm.saveAsQuery')}</button>
          <button type="button" className="btn" data-testid="ff-cancel" onClick={onClose}>{t('datasheet.filterForm.closeView')}</button>
        </div>
      </div>
    </div>
  );
}
