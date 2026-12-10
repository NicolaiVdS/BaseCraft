// Advanced Filter/Sort: the query designer's own grid (QbeGrid) and field list (TablePane) over the source of the datasheet or form, limited to the
// rows Field, Sort, Criteria and Or. Load from Query, Save As Query, Clear Grid, Apply, Close.
import { useEffect, useReducer, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { sameName, type FieldDef } from '../../shared/field-types';
import type { DisplayContext } from '../../shared/expr/localize';
import type { QbeDesign } from '../../shared/query/qbe';
import { toQbe } from '../../shared/query/qbe';
import { parseSql } from '../../shared/query/sql-parser';
import type { SortSpec } from '../../shared/record-source';
import { api } from '../bridge';
import { QbeGrid } from '../query/QbeGrid';
import { TablePane, type PaneBox } from '../query/TablePane';
import { editable, emptyQbe, qbeReducer, type QbeAction } from '../query/qbe-edit';
import '../query/query-design.css';
import { commandAnchor, registerCommands } from '../shell/ribbon-model';
import type { FilterTab } from './filter-forms';
import { filterSession, keepFilterGrid } from './filter-tab';
import type { DocViewProps } from '../shell/DocumentTabs';

const reduce = (d: QbeDesign, a: QbeAction | { type: 'replace'; design: QbeDesign }): QbeDesign => (a.type === 'replace' ? a.design : qbeReducer(d, a));
export interface AdvancedResult { tabs: FilterTab[]; sort: SortSpec[]; saveAs: boolean }
const bare = (field: string): string | null => /^\[((?:[^\]]|\]\])+)\]$/.exec(field.trim())?.[1]?.replace(/]]/g, ']') ?? /^\[[^\]]+\]\.\[((?:[^\]]|\]\])+)\]$/.exec(field.trim())?.[1] ?? null;

/** The grid of a filter and sort: one column per field used, its Sort, its Criteria and Or rows (tab i = row i). */
export function gridOfFilter(source: string, tabs: readonly FilterTab[], sort: readonly SortSpec[]): QbeDesign {
  const names = [...new Set([...sort.map((s) => s.field), ...tabs.flatMap((t) => Object.keys(t))])];
  return editable({ ...emptyQbe(), tables: [{ name: source }], columns: names.map((n) => ({ field: `[${n.replace(/]/g, ']]')}]`, table: source, show: true, ...(sort.find((s) => s.field === n) ? { sort: sort.find((s) => s.field === n)!.dir } : {}), criteria: tabs.map((t) => t[n] ?? '') })) });
}
/** What the grid holds: the Criteria and Or rows as tabs, the Sort cells in column order as the sort. */
export function filterOfGrid(d: QbeDesign, fields: readonly FieldDef[]): { tabs: FilterTab[]; sort: SortSpec[] } {
  const cols = d.columns.flatMap((c) => { const n = bare(c.field); const f = n === null ? undefined : fields.find((x) => sameName(x.name, n)); return f ? [{ name: f.name, c }] : []; });
  const rows = Math.max(0, ...cols.map((x) => x.c.criteria.length));
  const tabs = Array.from({ length: rows }, (_, i) => Object.fromEntries(cols.flatMap((x) => (x.c.criteria[i]?.trim() ? [[x.name, x.c.criteria[i]!]] : [])))).filter((t) => Object.keys(t).length);
  return { tabs, sort: cols.flatMap((x) => (x.c.sort ? [{ field: x.name, dir: x.c.sort }] : [])) };
}

interface Props {
  source: string | null; fields: FieldDef[]; ctx: DisplayContext; initial: FilterTab[]; initialSort: SortSpec[];
  close(r: AdvancedResult | null): void;
  /** as a document tab: its id (the ribbon's Advanced commands act on it), the grid kept from the last time, and where to keep it */
  tab?: { id: string; name: string; design?: QbeDesign };
}

/** The definition's SQL of a saved query (null: unreadable). */
async function loadQuery(name: string): Promise<string | null> {
  try { const def = (await api.objects.get('query', name)).definition as { sql?: unknown }; return typeof def.sql === 'string' ? def.sql : null; } catch { return null; }
}
/** The saved queries that are a plain select over this one source (no totals, no join): what Load from Query offers. */
async function sameSourceQueries(source: string): Promise<string[]> {
  try {
    const out: string[] = [];
    for (const o of await api.objects.list('query')) {
      const sql = await loadQuery(o.name);
      const q = sql === null ? null : (() => { try { return parseSql(sql); } catch { return null; } })();
      const d = q ? toQbe(q, () => true) : null;
      if (d && !d.totals && d.tables.length === 1 && sameName(d.tables[0]!.name, source)) out.push(o.name);
    }
    return out;
  } catch { return []; }
}

export function AdvancedFilterDialog({ source, fields, ctx, initial, initialSort, close, tab }: Props) {
  const [queries, setQueries] = useState<string[]>([]);
  useEffect(() => { if (source) void sameSourceQueries(source).then(setQueries); }, [source]);
  const { t } = useTranslation();
  const alias = source ?? '';
  const [design, set] = useReducer(reduce, undefined, () => tab?.design ?? gridOfFilter(alias, initial, initialSort));
  useEffect(() => { if (tab) keepFilterGrid(tab.name, design); }, [design]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);   // the ribbon's Advanced menu on this tab
  const [selected, setSelected] = useState(0);
  const [invalid, setInvalid] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const boxes: PaneBox[] = [{ alias, fields: fields.map((f) => ({ name: f.name, key: !!f.props.primaryKey, type: f.props.type })) }];
  const isField = (_s: string, f: string) => fields.some((x) => sameName(x.name, f));
  const loadFrom = async (name: string) => {
    setLoading(false);
    const sql = await loadQuery(name);
    try {
      const q = sql === null ? null : parseSql(sql);
      const d = q ? toQbe(q, isField) : null;
      if (!d || d.totals || d.tables.length !== 1) { setError(t('datasheet.filterForm.loadRefused', { name })); return; }
      const tabs = Array.from({ length: Math.max(0, ...d.columns.map((c) => c.criteria.length)) }, (_, i) => Object.fromEntries(d.columns.flatMap((c) => { const n = bare(c.field); return n && c.criteria[i]?.trim() ? [[n, c.criteria[i]!]] : []; })));
      const sort = d.columns.flatMap((c) => { const n = bare(c.field); return n && c.sort ? [{ field: n, dir: c.sort }] : []; });
      setError(null);
      set({ type: 'replace', design: gridOfFilter(alias, tabs, sort) });
    } catch { setError(t('datasheet.filterForm.loadRefused', { name })); }
  };
  const apply = (saveAs: boolean) => {
    if (Object.keys(invalid).length) { setError(t('datasheet.filterForm.badGrid')); return; }
    close({ ...filterOfGrid(design, fields), saveAs });
  };
  useEffect(() => {
    if (!tab) return;
    return registerCommands(tab.id, { filterAdvanced: () => { const r = commandAnchor('filterAdvanced')?.getBoundingClientRect(); setMenu({ x: r?.left ?? 0, y: r?.bottom ?? 0 }); } });
  }, [tab?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const clearGrid = () => { setInvalid({}); set({ type: 'replace', design: gridOfFilter(alias, [], []) }); };
  return (
    <div className={tab ? 'ff-adv ff-adv-tab' : 'ff-box ff-adv'} data-testid="advanced-filter">
      {menu && (
        <div className="ctxmenu card" role="menu" data-testid="af-ribbon-menu" style={{ left: menu.x, top: menu.y }} onMouseLeave={() => setMenu(null)}>
          <button role="menuitem" data-testid="af-menu-apply" onClick={() => { setMenu(null); apply(false); }}>{t('datasheet.filterForm.menu.applyFilter')}</button>
          <button role="menuitem" data-testid="af-menu-clear" onClick={() => { setMenu(null); clearGrid(); }}>{t('datasheet.filterForm.clearGrid')}</button>
          <button role="menuitem" data-testid="af-menu-load" onClick={() => { setMenu(null); setLoading(true); }}>{t('datasheet.filterForm.loadFromQuery')}</button>
          <button role="menuitem" data-testid="af-menu-save" onClick={() => { setMenu(null); apply(true); }}>{t('datasheet.filterForm.saveAsQuery')}</button>
          <button role="menuitem" data-testid="af-menu-close" onClick={() => { setMenu(null); close(null); }}>{t('datasheet.filterForm.closeView')}</button>
        </div>
      )}
      <div className="qd-body">
        <div className="qd-main" style={{ minHeight: 360 }}>
          <div className="qbe-pane-wrap" style={{ flex: 'none', height: 150, display: 'flex' }}>
            <TablePane boxes={boxes} joins={[]} positions={{ [alias]: { x: 8, y: 8 } }} readOnly={false} onMove={() => undefined}
              onAddField={(a, field) => set({ type: 'addField', table: a, field })} onJoin={() => undefined} onEditJoin={() => undefined} onRemoveJoin={() => undefined}
              onRemoveTable={() => undefined} onMenu={() => undefined} />
          </div>
          <QbeGrid design={design} boxes={boxes} ctx={ctx} readOnly={false} selected={selected} invalid={invalid} tableRow={false} onlyRows={(r) => r === 'field' || r === 'sort' || r.startsWith('criteria')} targetFields={[]} onSelect={setSelected}
            onCell={(col, row, value) => set({ type: 'setCell', col, row, value })} onField={(col, canonical) => set({ type: 'setCell', col, row: 'field', value: canonical })}
            onInvalid={(key, code) => setInvalid((m) => { const { [key]: _x, ...rest } = m; return code ? { ...rest, [key]: code } : rest; })}
            onDropField={(col, a, field) => set({ type: 'addField', table: a, field, at: col })} onMoveColumn={(from, to) => { set({ type: 'moveColumn', from, to }); setSelected(to); }} onMenu={() => undefined} />
        </div>
      </div>
      {error && <p role="alert" className="ff-error" data-testid="ff-error">{error}</p>}
      {loading && (
        <div className="ctxmenu card" role="menu" data-testid="af-load-menu" style={{ position: 'static' }}>
          {queries.length ? queries.map((q) => <button key={q} role="menuitem" data-testid={`af-load-${q}`} onClick={() => void loadFrom(q)}>{q}</button>) : <span className="muted">{t('datasheet.filterForm.noQueries')}</span>}
        </div>
      )}
      {!tab && (
      <div className="modal-buttons">
        <button type="button" className="btn btn-primary" data-testid="ff-apply" onClick={() => apply(false)}>{t('datasheet.filterForm.apply')}</button>
        <button type="button" className="btn" data-testid="af-load" onClick={() => setLoading((v) => !v)}>{t('datasheet.filterForm.loadFromQuery')}</button>
        <button type="button" className="btn" data-testid="ff-save-query" onClick={() => apply(true)}>{t('datasheet.filterForm.saveAsQuery')}</button>
        <button type="button" className="btn" data-testid="ff-clear" onClick={clearGrid}>{t('datasheet.filterForm.clearGrid')}</button>
        <button type="button" className="btn" data-testid="ff-cancel" onClick={() => close(null)}>{t('datasheet.filterForm.closeView')}</button>
      </div>
      )}
    </div>
  );
}

/** The tab's view: the session the origin registered, Apply and Save As Query done there, Close closing the tab. */
export function FilterDesignView({ tab, dispatch }: DocViewProps) {
  const session = filterSession(tab.name);
  if (!session) return null;
  return (
    <AdvancedFilterDialog source={session.source} fields={session.fields} ctx={session.ctx} initial={session.initial} initialSort={session.initialSort} tab={{ id: tab.id, name: tab.name, ...(session.design ? { design: session.design } : {}) }}
      close={(r) => { if (!r) { dispatch({ type: 'close', id: tab.id }); return; } void (r.saveAs ? session.saveQuery(r.tabs, r.sort) : Promise.resolve()).then(() => session.apply(r.tabs, r.sort)); }} />
  );
}
