// Filter By Form in a form, in place: the form itself, blank, in its own tab with its layout and its labels; each bound control takes the criterion
// of its field: a text box a text (its field's values as a list), a check box three states, a combo or list box its list (the shown text picks the
// stored value), an option group its options. The Look for / Or tabs are under it; no record bar. Unbound, calculated, chart, picture and button
// controls are not shown. A subform is filled in its place: its criteria select the master records that have subform records matching them.
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import type { SqlValue } from '../../shared/coerce';
import { colorCss } from '../../shared/design/colors';
import type { ColorValue } from '../../shared/design/colors';
import type { ControlDef, DesignDoc, SectionDef } from '../../shared/design/model';
import { defaultFor, effectiveProp, PROPERTY_CATALOG } from '../../shared/design/properties';
import { ExprSyntaxError } from '../../shared/expr/ast';
import { criteriaTypeOf } from '../../shared/expr/criteria-text';
import { toCanonical, toDisplay, type DisplayContext } from '../../shared/expr/localize';
import { sameName } from '../../shared/field-types';
import type { SourceField, SourceInfo } from '../../shared/record-source';
import { api } from '../bridge';
import { exprErrorText } from '../expr/error-text';
import { twipsToPx } from '../designer/units';
import { useDocTheme } from '../design/doc-theme';
import { selectionCriteria } from '../datasheet/filter-model';
import type { SqlValue as _Sv } from '../../shared/coerce';
import { criterionExpr, whereOfTabs, type FilterTab } from '../datasheet/filter-forms';
import { serialize } from '../../shared/expr/parser';
import type { Expr } from '../../shared/expr/ast';
import type { FilterByFormHandle } from '../datasheet/FilterByFormSheet';
import { boundField } from './control-values';
import { placed, type ListState } from './controls/run-ctx';
import { splitFields } from './links';
import { prop } from './run-model';
import { useAnchored } from './use-anchored';

const BACK = PROPERTY_CATALOG.find((d) => d.name === 'BackColor')!;
/** One tab's entries: a text per field (text boxes), a picked stored value per field (lists, option groups, check boxes: true / false). */
interface Entry { text: Record<string, string>; pick: Record<string, SqlValue | boolean>; subs: Record<string, Record<string, string>> }
const blank = (): Entry => ({ text: {}, pick: {}, subs: {} });
const shown = (c: string, ctx: DisplayContext): string => { try { return toDisplay(c, ctx, { criteria: true }); } catch { return c; } };
const SKIP: ControlDef['kind'][] = ['image', 'chart', 'line', 'rectangle', 'pageBreak', 'navigationControl', 'attachment'];

export interface Choice { value: SqlValue; text: string }
export interface FormFilterProps {
  doc: DesignDoc; info: SourceInfo; ctx: DisplayContext; lists: Record<string, ListState>; initial: FilterTab[]; initialSubs?: Record<string, Record<string, string>>[];
  values(field: string): Promise<SqlValue[] | null>;
  /** a Lookup or multivalued field's list: the text shown and the value stored (null: the field has none) */ picks(field: string): Promise<Choice[] | null>;
  /** the master's filter: the tabs, and a Where Condition for what the tabs alone cannot say (a subform's criteria) */
  onApply(tabs: FilterTab[], where: string | null, subs: Record<string, Record<string, string>>[], refresh: (() => Promise<string | null>) | null): void; onSaveQuery(tabs: FilterTab[]): void; onClose(): void; handle: Ref<FilterByFormHandle>;
}

export function FormFilterView({ doc: design, info, ctx, lists, initial, initialSubs, values, picks, onApply, onSaveQuery, onClose, handle }: FormFilterProps) {
  const { t } = useTranslation();
  const tc = useDocTheme();
  const body = useRef<HTMLDivElement>(null);
  const { doc, width } = useAnchored(design, body, true, 0);
  const names = useMemo(() => info.fields.map((f) => f.name), [info]);
  const [tabs, setTabs] = useState<Entry[]>(() => [...(initial.length ? initial : [{}]).map((tab, i) => ({ ...entryOf(tab, design, info, lists, ctx), subs: initialSubs?.[i] ?? {} })), blank()]);
  const [page, setPage] = useState<Record<string, number>>({});   // the page shown of each tab control
  const [choices, setChoices] = useState<Record<string, Choice[]>>({});   // the lists with a shown text and a stored value: Lookup fields, multivalued fields, combo and list boxes
  const [at, setAtState] = useState(0);
  const atRef = useRef(0);
  const setAt = (n: number) => { atRef.current = n; setAtState(n); };
  const [error, setError] = useState<string | null>(null);
  const [listed, setListed] = useState<Record<string, string[]>>({});
  const [subs, setSubs] = useState<Record<string, { doc: DesignDoc; info: SourceInfo } | 'missing'>>({});
  const entry = tabs[at] ?? blank();
  const edit = (change: (e: Entry) => Entry) => { setError(null); setTabs((ts) => { const n = atRef.current; const next = ts.map((e, i) => (i === n ? change(e) : e)); return n === ts.length - 1 ? [...next, blank()] : next; }); };

  const controls = useMemo(() => doc.sections.flatMap((s) => walk(s.controls)), [doc]);
  useEffect(() => {
    let live = true;
    const texts = controls.filter((c) => c.kind === 'textBox').flatMap((c) => { const f = boundField(c, info); return f && !f.props.calculated && ['shortText', 'number', 'currency', 'autoNumber', 'hyperlink'].includes(f.type) ? [f.name] : []; });
    void Promise.all([...new Set(texts)].map(async (n) => [n, (await values(n).catch(() => null))?.filter((x): x is string | number => x !== null && x !== '').map(String) ?? null] as const))
      .then((all) => { if (live) setListed(Object.fromEntries(all.flatMap(([n, v]) => (v ? [[n, v] as const] : [])))); });
    const fromLists: Record<string, Choice[]> = {};
    for (const c of controls) { const f = boundField(c, info); const rows = (c.kind === 'comboBox' || c.kind === 'listBox') && f ? lists[c.name]?.data.rows : undefined; if (f && rows?.length) fromLists[f.name] = rows.map((r) => ({ value: r.value, text: r.display[0] ?? String(r.value) })); }
    setChoices(fromLists);
    void Promise.all([...new Set(controls.flatMap((c) => { const f = boundField(c, info); return f && c.kind === 'textBox' && !fromLists[f.name] ? [f.name] : []; }))].map(async (n) => [n, await picks(n).catch(() => null)] as const))
      .then((all) => { if (live) setChoices((cur) => ({ ...cur, ...Object.fromEntries(all.flatMap(([n, v]) => (v?.length ? [[n, v] as const] : []))) })); });
    // the subforms' own forms and sources, read once
    void Promise.all(controls.filter((c) => c.kind === 'subform').map(async (c) => {
      const source = String(prop(c, 'SourceObject') ?? '').trim();
      try {
        const sd = (await api.objects.get('form', source)).definition as DesignDoc;
        if (!sd.recordSource) return [c.name, 'missing'] as const;
        return [c.name, { doc: sd, info: await api.sources.describe(sd.recordSource) }] as const;
      } catch { return [c.name, 'missing'] as const; }
    })).then((all) => { if (live) setSubs(Object.fromEntries(all)); });
    return () => { live = false; };
  }, []);

  // a criterion that is one choice's value shows that choice's text (the lists arrive after the first draw)
  useEffect(() => {
    if (!Object.keys(choices).length) return;
    setTabs((ts) => ts.map((e) => ({ ...e, text: Object.fromEntries(Object.entries(e.text).map(([n, v]) => {
      const f = info.fields.find((x) => sameName(x.name, n)), ch = choices[f?.name ?? ''];
      const hit = f && ch ? ch.find((c) => { try { return shown(selectionCriteria('equals', { name: f.name, props: f.props }, c.value), ctx) === v; } catch { return false; } }) : undefined;
      return [n, hit ? hit.text : v];
    })) })));
  }, [choices]);   // eslint-disable-line react-hooks/exhaustive-deps
  /** The tabs as criteria and, for subforms, a Where Condition; null (the error shown) when a criterion cannot be read. */
  const read = async (): Promise<{ tabs: FilterTab[]; where: string | null } | null> => {
    const out: FilterTab[] = [];
    const clauses: string[] = [];
    let hasSub = false;
    for (const e of tabs) {
      const one: FilterTab = {};
      for (const [n, text] of Object.entries(e.text)) {
        const f = info.fields.find((x) => sameName(x.name, n));
        if (!f || text.trim() === '') continue;
        const ch = choices[f.name]?.find((c) => c.text.trim().toLowerCase() === text.trim().toLowerCase());   // a shown text of the list: its stored value filters
        if (ch) { one[f.name] = selectionCriteria('equals', { name: f.name, props: f.props }, ch.value); continue; }
        try { one[f.name] = toCanonical(text, ctx, { criteria: true, fields: names, aggregates: false, ...(criteriaTypeOf(f.type) ? { fieldType: criteriaTypeOf(f.type)! } : {}) }); }
        catch (x) { setError(t('datasheet.filterForm.badCriterion', { field: f.props.caption || f.name, message: x instanceof ExprSyntaxError ? exprErrorText(t, x.code) : t('expr.error.tooComplex') })); return null; }
      }
      for (const [n, v] of Object.entries(e.pick)) {
        const f = info.fields.find((x) => sameName(x.name, n));
        if (!f) continue;
        one[f.name] = typeof v === 'boolean' ? (v ? '= True' : '= False') : selectionCriteria('equals', { name: f.name, props: f.props }, v);
      }
      const subWhere = Object.keys(e.subs).length ? await subClauses(e.subs, controls, subs, ctx, setError, t as never) : [];
      if (subWhere === null) return null;
      if (subWhere.length) hasSub = true;
      if (Object.keys(one).length || subWhere.length) { out.push(one); clauses.push(`(${[...(Object.keys(one).length ? [whereOfTabs([one])] : []), ...subWhere].join(' And ')})`); }
    }
    return { tabs: out, where: hasSub ? clauses.join(' Or ') : null };
  };
  const apply = () => { void read().then((r) => { if (r) onApply(r.tabs, r.where, tabs.map((e) => e.subs), r.where === null ? null : async () => { const again = await read(); return again ? again.where : null; }); }); };
  useImperativeHandle(handle, () => ({ apply }));

  const tab = (c: ControlDef, origin: ControlDef | null): React.ReactNode => {
    if (prop(c, 'Visible') === false) return null;
    const st = placed(c, origin, tc) as CSSProperties;
    const key = c.name;
    const f = boundField(c, info);
    const lab = (c.children ?? []).filter((k) => k.kind === 'label').map((k) => tab(k, origin));
    let el: React.ReactNode = null;
    if (c.kind === 'label') el = <div className="frun-label" style={st} data-testid={`ff-ctl-${key}`}>{String(prop(c, 'Caption') ?? '')}</div>;
    else if (c.kind === 'subform') {
      const s = subs[c.name];
      el = <div className="frun-subform ff-sub" style={st} data-testid={`ff-ctl-${key}`} role="group" aria-label={c.name}>
        {s && s !== 'missing' ? <SubFilter doc={s.doc} info={s.info} ctx={ctx} text={entry.subs[c.name] ?? {}} onChange={(n, v) => edit((e) => ({ ...e, subs: { ...e.subs, [c.name]: { ...(e.subs[c.name] ?? {}), [n]: v } } }))} /> : null}
      </div>;
    } else if (c.kind === 'tabControl') {
      const v = prop(c, 'Pages'), names = Array.isArray(v) ? v.map(String) : [], shownPage = page[c.name] ?? 0;
      el = <div className="frun-tabs" style={st} data-testid={`ff-ctl-${key}`}>
        <div role="tablist" aria-label={c.name} className="frun-tabstrip">
          {names.map((p, i) => <button key={i} type="button" role="tab" aria-selected={i === shownPage} data-testid={`ff-page-${c.name}-${i}`} onClick={() => setPage((cur) => ({ ...cur, [c.name]: i }))}>{p}</button>)}
        </div>
        <div role="tabpanel" style={{ position: 'relative', flex: 1 }}>
          {(c.children ?? []).filter((k) => (typeof k.props.PageIndex === 'number' ? k.props.PageIndex : 0) === shownPage).map((k) => tab(k, c))}
        </div>
      </div>;
    } else if (c.kind === 'commandButton') el = <button type="button" className="frun-button" style={st} disabled data-testid={`ff-ctl-${key}`}>{String(prop(c, 'Caption') ?? '')}</button>;
    else if (SKIP.includes(c.kind) || c.kind === 'navigationControl') el = null;
    else if (!f || f.props.calculated) {   // unbound and calculated controls: drawn, disabled, so that the form keeps its look
      if (['textBox', 'comboBox', 'listBox'].includes(c.kind)) el = <input className="frun-text" style={st} disabled aria-label={c.name} data-testid={`ff-ctl-${key}`} />;
      else if (c.kind === 'checkBox' || c.kind === 'toggleButton') el = <input type="checkbox" className="frun-check" style={st} disabled aria-label={c.name} data-testid={`ff-ctl-${key}`} />;
      else el = null;
    } else if (c.kind === 'checkBox' || c.kind === 'toggleButton') {
      const v = entry.pick[f.name];
      el = <input type="checkbox" className="frun-check" style={st} data-testid={`ff-ctl-${key}`} aria-label={c.name} ref={(i) => { if (i) i.indeterminate = typeof v !== 'boolean'; }}
        checked={v === true} onChange={() => edit((e) => { const cur = e.pick[f.name]; const { [f.name]: _o, ...rest } = e.pick; return { ...e, pick: typeof cur === 'boolean' ? (cur ? { ...rest, [f.name]: false } : rest) : { ...rest, [f.name]: true } }; })} />;   // any -> Yes -> No -> any
    } else if (c.kind === 'optionGroup') {
      const options = (c.children ?? []).filter((k) => typeof k.props.OptionValue === 'number');
      el = <div role="radiogroup" className="frun-group" style={st} data-testid={`ff-ctl-${key}`} aria-label={c.name}>
        <span className="frun-legend">{String(prop(c, 'Caption') ?? '')}</span>
        {options.map((k) => <div key={k.name} role="radio" aria-checked={entry.pick[f.name] === k.props.OptionValue} className="frun-radio" style={placed(k, c, tc)} data-testid={`ff-ctl-${k.name}`}
          onClick={() => edit((e) => { const { [f.name]: cur, ...rest } = e.pick; return { ...e, pick: cur === k.props.OptionValue ? rest : { ...rest, [f.name]: k.props.OptionValue as number } }; })} />)}
      </div>;
    } else if (c.kind === 'textBox' || c.kind === 'comboBox' || c.kind === 'listBox') {
      // typed or picked: the list's shown texts (Lookup, multivalued, combo), else the field's values
      const id = `ffl-${key}`, opts = choices[f.name]?.map((x) => x.text) ?? listed[f.name];
      el = <><input className="frun-text" style={st} data-testid={`ff-ctl-${key}`} aria-label={c.name} list={opts ? id : undefined} value={entry.text[f.name] ?? ''}
        onChange={(e) => edit((en) => ({ ...en, text: { ...en.text, [f.name]: e.target.value } }))} />
        {opts && <datalist id={id}>{opts.map((v) => <option key={v} value={v} />)}</datalist>}</>;
    }
    return <span key={key} style={{ display: 'contents' }}>{el}{lab}</span>;
  };

  const section = (s: SectionDef | undefined, cls: string) => {
    if (!s || s.props.Visible === false) return null;
    const back = colorCss(effectiveProp(s.props, 'BackColor', s.kind, 'form'), (defaultFor(BACK, s.kind, 'form') ?? 'theme:surface') as ColorValue, tc);
    return <div className={cls}><div className="frun-section" style={{ height: twipsToPx(s.height), width, backgroundColor: back }}>{s.controls.map((c) => tab(c, null))}</div></div>;
  };
  const header = doc.sections.find((s) => s.kind === 'formHeader'), detail = doc.sections.find((s) => s.kind === 'detail'), footer = doc.sections.find((s) => s.kind === 'formFooter');
  return (
    <div className="frun ds-fbf-form" data-testid="filter-by-form">
      {section(header, 'frun-fixed')}
      <div className="frun-body" ref={body} data-testid="form-body"><div className="frun-detail">{section(detail, '')}</div></div>
      {section(footer, 'frun-fixed')}
      {error && <p role="alert" className="ff-error" data-testid="ff-error">{error}</p>}
      <div className="ds-fbf-bar">
        <div className="ff-tabs" role="tablist">
          {tabs.map((_, i) => <button key={i} type="button" role="tab" aria-selected={i === at} data-testid={`ff-tab-${i}`} className={i === at ? 'is-on' : ''} onClick={() => setAt(i)}>{t(i === 0 ? 'datasheet.filterForm.lookFor' : 'datasheet.filterForm.or')}</button>)}
        </div>
        <div className="ds-fbf-actions">
          <button type="button" className="btn btn-primary" data-testid="ff-apply" onClick={apply}>{t('datasheet.filterForm.apply')}</button>
          <button type="button" className="btn" data-testid="ff-clear" onClick={() => { setError(null); setTabs([blank(), blank()]); setAt(0); }}>{t('datasheet.filterForm.clearGrid')}</button>
          <button type="button" className="btn" data-testid="ff-delete-tab" disabled={tabs.length <= 2} onClick={() => { setTabs((ts) => ts.filter((_, i) => i !== at)); setAt(0); }}>{t('datasheet.filterForm.deleteTab')}</button>
          <button type="button" className="btn" data-testid="ff-save-query" onClick={() => { void read().then((r) => { if (r) onSaveQuery(r.tabs); }); }}>{t('datasheet.filterForm.saveAsQuery')}</button>
          <button type="button" className="btn" data-testid="ff-cancel" onClick={onClose}>{t('datasheet.filterForm.closeView')}</button>
        </div>
      </div>
    </div>
  );
}

const walk = (cs: ControlDef[]): ControlDef[] => cs.flatMap((c) => [c, ...walk(c.children ?? [])]);

/** The entries of a tab of criteria, back into the controls: a list or an option picks the value whose criterion it is, a check box its Yes or No. */
function entryOf(tab: FilterTab, doc: DesignDoc, info: SourceInfo, lists: Record<string, ListState>, ctx: DisplayContext): Entry {
  const e = blank();
  const controls = doc.sections.flatMap((s) => walk(s.controls));
  for (const [n, crit] of Object.entries(tab)) {
    const f = info.fields.find((x) => sameName(x.name, n));
    if (!f) continue;
    const c = controls.find((k) => boundField(k, info)?.name === f.name && k.kind !== 'label');
    const fd = { name: f.name, props: f.props };
    if (c && (c.kind === 'checkBox' || c.kind === 'toggleButton') && (crit === '= True' || crit === '= False')) { e.pick[f.name] = crit === '= True'; continue; }
    if (c?.kind === 'optionGroup') { const hit = (c.children ?? []).find((k) => typeof k.props.OptionValue === 'number' && selectionCriteria('equals', fd, k.props.OptionValue as number) === crit); if (hit) { e.pick[f.name] = hit.props.OptionValue as number; continue; } }
    const rows = c && (c.kind === 'comboBox' || c.kind === 'listBox') ? lists[c.name]?.data.rows : undefined;
    const hit = rows?.find((r) => { try { return selectionCriteria('equals', fd, r.value) === crit; } catch { return false; } });
    if (hit) { e.pick[f.name] = hit.value; continue; }
    e.text[f.name] = shown(crit, ctx);
  }
  return e;
}

/** A subform's blank form: its text boxes, in place (nested lists are text boxes here). */
function SubFilter({ doc, info, ctx, text, onChange }: { doc: DesignDoc; info: SourceInfo; ctx: DisplayContext; text: Record<string, string>; onChange(field: string, v: string): void }) {
  const tc = useDocTheme();
  const detail = doc.sections.find((s) => s.kind === 'detail');
  void ctx;
  if (!detail) return null;
  return <div className="frun-section" style={{ position: 'relative', height: twipsToPx(detail.height), width: twipsToPx(Number(effectiveProp(doc.props, 'Width', 'form')) || 0) }}>
    {walk(detail.controls).filter((c) => c.kind === 'textBox' && boundField(c, info)).map((c) => {
      const f = boundField(c, info) as SourceField;
      return <input key={c.name} className="frun-text" style={placed(c, null, tc) as CSSProperties} aria-label={c.name} data-testid={`ff-sub-${c.name}`} value={text[f.name] ?? ''} onChange={(e) => onChange(f.name, e.target.value)} />;
    })}
  </div>;
}

const CAP = 5000;
/** The Where Conditions a tab's subform criteria make: the subform's records that match are read, and the master keeps the records whose link values are among theirs
 *  (`[master] In (…)`, or one pair of tests per match with several link fields). Said, never cut: more than 5,000 matches is refused with its sentence.
 *  ponytail: a snapshot (re-read at Requery: the filter carries a `refresh`), not a subquery, which a Where Condition from a browser may not hold. Null when refused. */
async function subClauses(entries: Entry['subs'], controls: ControlDef[], subs: Record<string, { doc: DesignDoc; info: SourceInfo } | 'missing'>, ctx: DisplayContext,
  fail: (m: string) => void, t: (k: string, o?: Record<string, unknown>) => string): Promise<string[] | null> {
  const out: string[] = [];
  const lit = (v: SqlValue): Expr | null => typeof v === 'number' ? (() => { const n: Expr = { k: 'num', v: Math.abs(v).toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }) }; return v < 0 ? { k: 'un', op: '-', e: n } : n; })() : typeof v === 'string' ? { k: 'str', v } : null;
  for (const [name, text] of Object.entries(entries)) {
    const c = controls.find((k) => k.name === name), s = subs[name];
    if (!c || !s || s === 'missing' || !s.doc.recordSource) continue;
    const used = Object.entries(text).filter(([, v]) => v.trim() !== '');
    if (!used.length) continue;
    const master = splitFields(String(prop(c, 'LinkMasterFields') ?? '')), child = splitFields(String(prop(c, 'LinkChildFields') ?? ''));
    const cols = child.map((n) => s.info.fields.findIndex((x) => sameName(x.name, n)));
    if (!master.length || master.length !== child.length || cols.some((k) => k < 0)) { fail(t('datasheet.filterForm.subLink', { name })); return null; }
    const items: { field: string; criteria: string }[] = [];
    for (const [n, v] of used) {
      const f = s.info.fields.find((x) => sameName(x.name, n));
      if (!f) continue;
      try { items.push({ field: f.name, criteria: toCanonical(v, ctx, { criteria: true, fields: s.info.fields.map((x) => x.name), aggregates: false, ...(criteriaTypeOf(f.type) ? { fieldType: criteriaTypeOf(f.type)! } : {}) }) }); }
      catch (x) { fail(t('datasheet.filterForm.badCriterion', { field: f.props.caption || f.name, message: x instanceof ExprSyntaxError ? exprErrorText(t as never, x.code) : t('expr.error.tooComplex') })); return null; }
    }
    const matches = new Map<string, SqlValue[]>();
    let seen = 0;
    for (let offset = 0; offset <= CAP; offset += 1000) {
      const page = await api.sources.page(s.doc.recordSource, { offset, limit: 1000, filter: items, count: false });
      for (const row of page.rows) { seen++; const vals = cols.map((k) => row[k] ?? null); if (vals.every((v) => v !== null)) matches.set(JSON.stringify(vals), vals as SqlValue[]); }
      if (page.rows.length < 1000) break;
    }
    if (seen > CAP) { fail(t('datasheet.filterForm.subTooMany', { name, count: CAP })); return null; }
    const mm = (v: SqlValue[]): Expr | null => {
      const parts = v.map((x, i) => { const l = lit(x); return l ? ({ k: 'bin', op: '=', l: { k: 'id', name: master[i]! }, r: l } as Expr) : null; });
      return parts.every(Boolean) ? parts.reduce((a, b) => ({ k: 'bin', op: 'And', l: a!, r: b! } as Expr)) : null;
    };
    const none: Expr = { k: 'bin', op: '=', l: { k: 'num', v: '1' }, r: { k: 'num', v: '0' } };
    let e: Expr;
    if (!matches.size) e = none;
    else if (master.length === 1) e = { k: 'in', e: { k: 'id', name: master[0]! }, list: [...matches.values()].map((v) => lit(v[0]!)).filter((x): x is Expr => x !== null), not: false };
    else e = [...matches.values()].map(mm).filter((x): x is Expr => x !== null).reduce<Expr>((a, b) => ({ k: 'bin', op: 'Or', l: a, r: b }), none);
    out.push(serialize(e));
  }
  return out;
}
