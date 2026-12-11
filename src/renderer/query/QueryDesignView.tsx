// Mode Création d'une requête, comme dans Access : le volet des tables en haut, la grille de création en bas, séparés par une
// barre déplaçable. La grille n'est jamais stockée : elle est relue du SQL enregistré (parseSql puis toQbe) et réécrite en SQL
// à l'enregistrement (fromQbe puis printSql), avec la disposition des boîtes. Le même éditeur sert au Générateur de requête
// (RowSourceBuilder : Contenu d'une liste de choix, Source d'un formulaire ou d'un état), qui rend un SQL au lieu d'enregistrer une requête. Le mode SQL fait partie du
// Mode Création (DocMode inchangé) : la grille s'y écrit en SQL, le texte revient dans la grille s'il se lit et si elle peut le
// montrer (sinon, comme dans Access, la requête reste en mode SQL), et l'enregistrement y garde le texte normalisé.
// Une requête SQL direct (C6 R10) n'a que le mode SQL : son texte, jamais lu, est enregistré tel que tapé, avec sa connexion.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type Dispatch, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { isHostServerKind, isServerKind, type Relation } from '../../shared/api';
import { ExprSyntaxError, type ExprErrorCode, type Span } from '../../shared/expr/ast';
import type { DisplayContext } from '../../shared/expr/localize';
import { refinedCode } from '../../shared/expr/user-functions';
import { exprErrorText } from '../expr/error-text';
import type { MultiColumn } from '../../shared/multi-values';
import { sameName } from '../../shared/field-types';
import { localeInfo } from '../../shared/locale-format';
import { isSelectBody, type ParamDecl, type Query } from '../../shared/query/ast';
import { invalidQueryError, passThroughOf } from '../../shared/query/definition';
import { printSql } from '../../shared/query/print';
import { fromQbe, oneLine, toQbe, type IsField, type QbeDesign, type QbeKind } from '../../shared/query/qbe';
import { parseSql } from '../../shared/query/sql-parser';
import { api } from '../bridge';
import { BOX_W, autoLayout, rowFor, type Point } from '../relations/relations-layout';
import type { DocViewProps } from '../shell/DocumentTabs';
import { useSaveGate } from '../shell/save-gate';
import { ZoomBox } from '../datasheet/ZoomBox';
import type { AppDispatch, NavMenuContext } from '../shell/nav-menu';
import { NavMenu } from '../shell/NavMenu';
import type { DocMode, DocTab } from '../state/app-state';
import { useErrorDialog, useModal } from '../shell/Modal';
import { ModalTab, shellDispatch } from '../shell/modal-tab';
import { currentSettings } from '../settings-store';
import { nameErrorKey } from '../shell/NavPane';
import { MODAL_SCOPE, commandEnabledNow, modeGuard, registerCommandStates, registerCommands, registerModeGuard, runCommand, type CommandId } from '../shell/ribbon-model';
import { currentUi } from '../shell/startup';
import { Splitter } from '../shell/Splitter';
import { initHistory, stepHistory, type History } from './query-history';
import { SPLIT_DEFAULT, loadRatio, pxToRatio, ratioToPx, saveRatio } from '../shell/splitter-model';
import { runKept, unsavedDesignSave, unsavedRunSql } from './unsaved-run';
import { JoinDialog } from './JoinDialog';
import { QbeGrid } from './QbeGrid';
import { designProblem, editable, pruneInvalid, emptyQbe, fieldEntry, joinKey, outputAll, qbeReducer, type GridColumn, type QbeAction } from './qbe-edit';
import { ParametersDialog } from './ParametersDialog';
import { serverLabel, type Server } from './pass-through-servers';
import { PassThroughPropertiesDialog, QueryPropertiesPanel, TopValuesDialog, type PassThroughDraft } from './QueryProperties';
import { QueryRunView } from './QueryRunView';
import { runActionFlow } from './run-action';
import { SqlView } from './SqlView';
import { ShowTableDialog } from './ShowTableDialog';
import { TablePane, type PaneBox, type PaneMenuTarget } from './TablePane';
import { ListPropertiesPanel } from './ListProperties';
import { QUERY_TYPE_COMMANDS, fitSize, qdMenuGroups } from './query-menus';
import './query-design.css';

// ---------- The catalog: tables, queries, relations, and the fields of each source shown ----------

type Fields = PaneBox['fields'];
/** `queries`: the saved queries but the pass-throughs (`passThroughs`: never a source, R9; describing one would run it). */
interface Catalog { tables: string[]; links: string[]; queries: string[]; passThroughs: string[]; relations: Relation[]; fields: Map<string, Fields> }

/** The pass-throughs among `names` (one definition read each; an unreadable one is not). */
async function passThroughNames(names: string[]): Promise<string[]> {
  const pt = await Promise.all(names.map((n) => api.objects.get('query', n).then((o) => passThroughOf(o.definition) !== null, () => false)));
  return names.filter((_, i) => pt[i]);
}

/** A source's fields: a table's design (its key marked), else a saved query's output (never a key); each with its join key
 *  (AutoJoin, O3 R6); none when it cannot be read, or for a pass-through (its text is never sent from Design view; the save
 *  names the refusal). */
async function readFields(name: string, tables: string[], passThroughs: string[]): Promise<Fields> {
  try {
    if (tables.some((n) => sameName(n, name))) {
      const d = await api.tables.design(name);
      const out: Fields = d.fields.map((f) => ({ name: f.name, key: !!f.props.primaryKey, join: joinKey(f.props), type: f.props.type }));
      // a multivalued field (an imported Access field) is drawn where it was, with its `.Value` under it, as the field list of Access shows them
      const multi = Array.isArray(d.extra?.multiColumns) ? d.extra!.multiColumns as MultiColumn[] : [];
      for (const m of multi) {
        if (out.some((f) => sameName(f.name, m.field))) continue;   // a field of that name has come since: it is the table's
        const at = m.after === null ? -1 : out.findIndex((f) => sameName(f.name, m.after!));
        out.splice(at < 0 ? out.length : at + 1, 0, { name: m.field, key: false }, { name: `${m.field}.Value`, key: false });
      }
      return out;
    }
    if (passThroughs.some((n) => sameName(n, name))) return [];
    return (await api.sources.describe({ kind: 'query', name })).fields.map((f) => ({ name: f.name, key: false, ...(f.props && { join: joinKey(f.props), type: f.props.type }) }));
  } catch {
    return []; // a missing source: its box is empty, saving or running the query names it
  }
}

/** Lists read again with `token`; `ensure` reads the fields of new sources (and resolves once they are known). */
function useCatalog(token: number) {
  const [catalog, setCatalog] = useState<Catalog>({ tables: [], links: [], queries: [], passThroughs: [], relations: [], fields: new Map() });
  const cache = useRef({ lists: null as Promise<Omit<Catalog, 'fields'>> | null, fields: new Map<string, Fields>() });
  const lists = () => (cache.current.lists ??= Promise.all([api.tables.list(), api.objects.list('query'), api.relations.list()])
    .then(async ([t, q, r]) => {
      const passThroughs = await passThroughNames(q.map((x) => x.name));
      return { tables: t.map((x) => x.name), links: t.filter((x) => x.link).map((x) => x.name), queries: q.map((x) => x.name).filter((n) => !passThroughs.includes(n)), passThroughs, relations: r };
    }));
  // A new token (a save, a change elsewhere): the lists and the fields already shown are read again; until then the
  // previous ones stay (the boxes never go empty, the Table row and the parameter rule keep working).
  useEffect(() => {
    const shown = [...cache.current.fields.keys()];
    cache.current = { lists: null, fields: new Map() };
    void ensure(shown, true).catch(() => {});
  }, [token]);
  const ensure = async (names: string[], refresh = false): Promise<Map<string, Fields>> => {
    const c = cache.current;
    const l = await lists();
    const missing = [...new Set(names)].filter((n) => !c.fields.has(n));
    for (const [n, f] of await Promise.all(missing.map(async (n) => [n, await readFields(n, l.tables, l.passThroughs)] as const))) c.fields.set(n, f);
    if ((missing.length || refresh) && c === cache.current) setCatalog({ ...l, fields: new Map(c.fields) });
    return c.fields;
  };
  return { catalog, ensure };
}

/** A source's fields in `fields`, its name matched as Access does (none when unknown). */
const fieldsIn = (fields: Map<string, Fields>, name: string): Fields => fields.get(name) ?? [...fields].find(([n]) => sameName(n, name))?.[1] ?? [];
/** A new query's grid (O3 R5): Output All Fields from the Options. */
const newQbe = (): QbeDesign => (currentSettings().outputAllFields ? qbeReducer(emptyQbe(), { type: 'setProps', outputAll: true }) : emptyQbe());

const isFieldOf = (fields: Map<string, Fields>): IsField => (source, field) => {
  const f = fields.get(source);
  return f === undefined || f.some((x) => sameName(x.name, field)); // unknown source: Task 7's rule (the only source's field)
};

// ---------- The editor's model ----------

/** `epoch`: bumped when criteria rows are inserted or deleted, the grid remounts (a cell's pending text never lands on
 *  another row). */
interface Model { design: QbeDesign; positions: Record<string, Point>; invalid: Record<string, string>; dirty: boolean; epoch: number }
type ModelAction = QbeAction | { type: 'load'; model: Model; fresh?: true } | { type: 'undo' } | { type: 'redo' } | { type: 'move'; alias: string; p: Point; dirty: boolean }
  | { type: 'place'; positions: Record<string, Point> } | { type: 'invalid'; key: string; code: string | null } | { type: 'clean'; saved: Model }
  | { type: 'touch' } /* edited outside the grid (SQL view, description) */;

const emptyModel = (design: QbeDesign = emptyQbe(), positions: Record<string, Point> = {}): Model => ({ design, positions, invalid: {}, dirty: false, epoch: 0 });
const aliasOf = (t: { name: string; alias?: string }) => t.alias ?? t.name;

export function modelReducer(m: Model, a: ModelAction): Model {
  switch (a.type) {
    case 'load': return a.model;
    case 'undo': case 'redo': return m;   // the history (query-history.ts) answers these before this reducer
    case 'move': return { ...m, positions: { ...m.positions, [a.alias]: a.p }, dirty: m.dirty || a.dirty };
    case 'place': return { ...m, positions: a.positions };
    case 'clean': return m.design === a.saved.design && m.positions === a.saved.positions ? { ...m, dirty: false } : m;   // changed while it was being written: still to be saved
    case 'touch': return { ...m, dirty: true };
    case 'invalid': {
      const invalid = { ...m.invalid };
      if (a.code) invalid[a.key] = a.code; else delete invalid[a.key];
      return { ...m, invalid };
    }
    default: {
      const design = qbeReducer(m.design, a);
      const positions = a.type === 'removeTable'
        ? Object.fromEntries(Object.entries(m.positions).filter(([k]) => !sameName(k, a.alias)))
        : a.type === 'renameAlias' ? Object.fromEntries(Object.entries(m.positions).map(([k, v]) => [sameName(k, a.from) ? a.to : k, v])) : m.positions;
      if (a.type === 'insertRow' || a.type === 'deleteRow') {
        const invalid = Object.fromEntries(Object.entries(m.invalid).filter(([k]) => !k.includes(':criteria')));
        return { ...m, design, invalid, dirty: true, epoch: m.epoch + 1 };
      }
      return { ...m, design, positions, invalid: pruneInvalid(m.invalid, design), dirty: true };
    }
  }
}

const historyReducer = (h: History<Model>, a: ModelAction): History<Model> => stepHistory(h, a, modelReducer);
/** The grid as SQL text, or the reason it cannot be saved (a `bc:invalidQuery|…` error, shown by useErrorDialog). */
function gridSql(m: Model, isField: IsField): { sql: string; q: Query } | { error: Error } {
  const problem = designProblem(m.design);
  if (problem) return { error: new Error(problem) };
  try {
    const q = fromQbe(m.design, isField);
    return { sql: printSql(q), q };
  } catch (e) {
    return { error: invalidQueryError(e, false) ?? e as Error };
  }
}

// ---------- The editor: table pane, splitter, grid, Show Table and Join Properties ----------

interface EditorProps {
  model: Model; set: Dispatch<ModelAction>; catalog: Catalog; ensure(names: string[]): Promise<Map<string, Fields>>; readOnly: boolean; ctx: DisplayContext;
  /** The query being designed (left out of Show Table's queries: a query cannot use itself). */
  self: string | null;
  showTable: boolean; setShowTable(on: boolean): void; selected: number; setSelected(col: number): void;
  /** Table Names: the grid's Table row shown (Access's option, on by default). */
  tableRow?: boolean;
  /** The pane's height in px, null for its CSS default (the Query Builder dialog). */
  split: { px: number; set(px: number): void; reset(): void; min: number; max: number; total: number } | null;
  /** The query's property sheet, on the right of the grid (null: hidden). */
  sheet?: ReactNode;
  /** Join Properties' dialog (the menu opens it too), the boxes' sizes (Fit to Contents), the shortcut menus. */
  joinEdit: number | null; setJoinEdit(i: number | null): void; sizes: Record<string, { w: number; h: number }>; onMenu(t: MenuTarget, at: { x: number; y: number }): void;
}
type MenuTarget = PaneMenuTarget | { kind: 'grid'; col: number; cell: HTMLInputElement | null };

function QbeEditor({ model, set, catalog, ensure, readOnly, ctx, self, showTable, setShowTable, selected, setSelected, split, tableRow = true, sheet, joinEdit, setJoinEdit, sizes, onMenu }: EditorProps) {
  const { t } = useTranslation();
  const pane = useRef<HTMLDivElement>(null);
  const d = model.design;
  const fieldsOf = (name: string): Fields => fieldsIn(catalog.fields, name);
  const boxes: PaneBox[] = d.tables.map((x) => ({ alias: aliasOf(x), fields: fieldsOf(x.name) }));

  const dropAt = useRef<Point[]>([]);   // where objects of the Navigation Pane were dropped: their boxes go there, one beside the other
  // New boxes take a free place; the fields of new sources (and of an Append's target) are read.
  useEffect(() => {
    const aliases = d.tables.map(aliasOf);
    const fresh = aliases.filter((a) => !model.positions[a]);
    if (fresh.length) {
      const size = { w: pane.current?.clientWidth || 800, h: pane.current?.clientHeight || 300 };
      const known = { ...model.positions };
      for (const a of fresh) { const p = dropAt.current.shift(); if (p) known[a] = p; }
      dropAt.current = [];
      set({ type: 'place', positions: autoLayout(aliases, { tables: known }, size).tables });
    }
    void ensure([...d.tables.map((x) => x.name), ...(d.kind === 'append' && d.target ? [d.target] : [])]);
  }, [d.tables, d.kind, d.target]);

  /** Show Table's Add: the fields known first (AutoJoin, at each table added: O3 R1, R6). */
  const addChain = useRef<Promise<void>>(Promise.resolve()); // quick Adds apply in click order
  const added = useRef<string[]>([]); // tables added by earlier Adds, possibly not yet in d.tables
  const add = (names: string[], at?: Point) => {
    addChain.current = addChain.current.then(async () => {
      const fields = await ensure([...d.tables.map((x) => x.name), ...added.current, ...names]).catch(() => new Map<string, Fields>());
      const autoJoin = currentSettings().autoJoin ? (n: string) => fieldsIn(fields, n) : undefined;
      if (at) dropAt.current = names.map((_, i) => ({ x: at.x + i * (BOX_W + 20), y: at.y }));
      for (const name of names) set({ type: 'addTable', name, relations: catalog.relations, autoJoin });
      added.current.push(...names);
    });
    return addChain.current;
  };
  /** As Access fills the Table row from the Field cell (an expression has none). */
  const onField = (col: number, canonical: string) => {
    const e = canonical ? fieldEntry(canonical, boxes.map((b) => ({ alias: b.alias, fields: b.fields.map((f) => f.name) })), d.columns[col]?.table) : { field: '' };
    set({ type: 'setCell', col, row: 'field', value: e.field });
    set({ type: 'setCell', col, row: 'table', value: e.table ?? '' });
  };
  const join = joinEdit === null ? undefined : d.joins[joinEdit];

  return (
    <div className="qd-body">
      <div className="qd-main">
      <div ref={pane} className="qbe-pane-wrap" style={split ? { flex: 'none', height: split.px, display: 'flex' } : { flex: 1, minHeight: 0, display: 'flex' }}>
        <TablePane boxes={boxes} joins={d.joins} positions={model.positions} readOnly={readOnly}
          onMove={(alias, p, done) => set({ type: 'move', alias, p, dirty: done && !readOnly })}
          onAddField={(alias, field) => set({ type: 'addField', table: alias, field })}
          onJoin={(j) => set({ type: 'addJoin', join: j })} onEditJoin={setJoinEdit}
          onRemoveJoin={(index) => set({ type: 'removeJoin', index })} onRemoveTable={(alias) => set({ type: 'removeTable', alias })}
          onMenu={onMenu} sizes={sizes}
          onDropObject={(items, at) => {   // what Show Table offers: never the query itself
            const names = items.filter(({ kind, name }) => (kind === 'table' ? catalog.tables : catalog.queries).some((n) => sameName(n, name)) && !(kind === 'query' && self !== null && sameName(name, self))).map((x) => x.name);
            if (names.length) void add(names, at);
          }} />
      </div>
      {split && (
        <Splitter testId="qbe-splitter" label={t('query.splitter')} total={split.total} value={split.px} min={split.min} max={split.max}
          onChange={split.set} onReset={split.reset} />
      )}
      <QbeGrid key={model.epoch} design={d} boxes={boxes} ctx={ctx} readOnly={readOnly} selected={selected} invalid={model.invalid} tableRow={tableRow}
        targetFields={d.kind === 'append' && d.target ? fieldsOf(d.target).map((f) => f.name) : []}
        onSelect={setSelected} onCell={(col, row, value) => set({ type: 'setCell', col, row, value })} onField={onField}
        onInvalid={(key, code: ExprErrorCode | null) => set({ type: 'invalid', key, code })}
        onDropField={(col, alias, field) => set({ type: 'addField', table: alias, field, at: col })}
        onMoveColumn={(from, to) => { set({ type: 'moveColumn', from, to }); setSelected(to); }}
        onMenu={(col, cell, at) => { setSelected(col); onMenu({ kind: 'grid', col, cell }, at); }} />
      </div>
      {sheet}
      {showTable && (
        <ShowTableDialog tables={catalog.tables.filter((n) => !catalog.links.includes(n))} links={catalog.links} queries={catalog.queries.filter((n) => self === null || !sameName(n, self))}
          onAdd={(names) => void add(names)} onClose={() => setShowTable(false)} />
      )}
      {join && (
        <JoinDialog join={join} onCancel={() => setJoinEdit(null)}
          onOk={(kind) => { setJoinEdit(null); set({ type: 'setJoinKind', index: joinEdit!, kind }); }} />
      )}
    </div>
  );
}

/** The region's display context (null until known), as the table designer reads it. */
function useDisplayContext(): DisplayContext | null {
  const { i18n } = useTranslation();
  const [region, setRegion] = useState<string | null>(null);
  useEffect(() => { void api.app.getSettings().then((s) => setRegion(s.region), () => setRegion('en-US')); }, []);
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en';
  return useMemo(() => (region === null ? null : { lang, region: localeInfo(region) }), [lang, region]);
}

/** Invalid cells, one line each (row, column number, message). */
function invalidLines(m: Model, t: TFunction): string[] {
  const cols = m.design.columns as GridColumn[];
  return Object.entries(m.invalid).map(([k, code]) => {
    const [id, row] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
    const i = cols.findIndex((c) => String(c.uid) === id);
    const col = i >= 0 ? i + 1 : Number(id.slice(3)) + 1;
    const label = t(row === 'criteria0' ? 'query.row.criteria' : row.startsWith('criteria') ? 'query.row.or' : `query.row.${row}`);
    return t('query.cellError', { row: label, col, message: exprErrorText(t, code) });
  });
}

const SPLIT_KEY = 'basecraft.query.splitRatio';
const BAR = 6, PANE_MIN = 120, GRID_MIN = 140;
const KIND_COMMANDS: [CommandId, QbeKind][] = [
  ['selectQuery', 'select'], ['makeTableQuery', 'makeTable'], ['appendQuery', 'append'], ['updateQuery', 'update'], ['deleteQuery', 'delete'],
  ['crosstabQuery', 'crosstab'],
];

// ---------- SQL view requests (Navigation Pane, the datasheet's status bar, Create > SQL Query) ----------

const sqlRequests: string[] = [];
const sqlListeners = new Set<() => void>();
const sqlRequested = (name: string): number => sqlRequests.findIndex((n) => sameName(n, name));
/** Opens the query `name` in its SQL view: a one-shot request for `name`, then `open` in mode `design`; the view takes the
 *  request when it mounts, or at once when that query's tab is already open. `isNew`: a new query (Create > SQL Query). The
 *  shell's dispatch answers a promise when the open document's mode guard has its say: refused, the request goes. `tabId`: that
 *  query's tab, switched in place (a new query, never saved, has no name to open by). */
export function openSqlView(dispatch: AppDispatch, name: string, isNew = false, tabId?: string): void {
  sqlRequests.push(name);
  sqlListeners.forEach((l) => l());
  const done = dispatch(tabId ? { type: 'setMode', id: tabId, mode: 'design' }
    : isNew ? { type: 'open', kind: 'query', name, mode: 'design', isNew: true } : { type: 'open', kind: 'query', name, mode: 'design' });
  if (done instanceof Promise) {
    void done.then((ok) => { const i = sqlRequested(name); if (ok === false && i >= 0) sqlRequests.splice(i, 1); });
  }
}


type SqlError = { code: string; span: Span };
/** An empty text where a statement is needed (saving, Parameters). */
const EMPTY: SqlError = { code: 'unexpectedEnd', span: { start: 0, end: 0 } };
/** The SQL text read: its tree, or the parser's error (null for an empty text: an empty grid). */
function readSql(text: string): { q: Query } | { error: SqlError } | null {
  if (!text.trim()) return null;
  try { return { q: parseSql(text) }; } catch (e) {
    if (e instanceof ExprSyntaxError) return { error: { code: refinedCode(e, text), span: e.span } };
    throw e;
  }
}

// ---------- The query's Design view: the grid, or its SQL view ----------

/** The Query Builder's hooks (RowSourceBuilder): the design it opens on (null: only SQL view can show `sql`), Save (the
 *  property's new SQL, set when the builder closes), Run (its datasheet), Close (the tab's). */
interface BuilderHooks { start: { design: QbeDesign | null; sql: string }; update(sql: string): void; run(sql: string): void; close(): void }

export function QueryDesignView({ tab, active, readOnly, dispatch, builder }: DocViewProps & { builder?: BuilderHooks }) {
  const { t } = useTranslation();
  const modal = useModal();
  const showError = useErrorDialog();
  const ctx = useDisplayContext();
  const startDesign = builder?.start.design;
  const [hist, set] = useReducer(historyReducer, undefined, () => initHistory(emptyModel(startDesign ? editable(startDesign)
    : tab.isNew && !builder && sqlRequested(tab.name) < 0 ? newQbe() : undefined)));
  const model = hist.cur;
  const canUndo = hist.past.length > 0, canRedo = hist.future.length > 0;
  const { catalog, ensure } = useCatalog(tab.reloadToken);
  const [state, setState] = useState<{ original: string | null; extra: Record<string, unknown> } | null>(
    tab.isNew ? { original: null, extra: {} } : null);
  const [view, setView] = useState<'grid' | 'sql'>(builder && !startDesign ? 'sql' : 'grid');
  const [sql, setSql] = useState(builder && !startDesign ? builder.start.sql : '');
  const [sqlError, setSqlError] = useState<SqlError | null>(null);
  const [sheet, setSheet] = useState(false); // the query's property sheet, on the right of the grid (F4)
  /** A pass-through (C6 R10): its properties; SQL view only, its text never read. */
  const [passThrough, setPassThrough] = useState<PassThroughDraft | null>(null);
  const [tableRow, setTableRow] = useState(() => currentSettings().showTableNames); // O3 R5, at each opening
  // as in Access, on a new query (not one opened in SQL view); the builder, on an empty Record Source
  const [showTable, setShowTable] = useState(() => builder ? !!startDesign && !startDesign.tables.length
    : !!tab.isNew && !readOnly && sqlRequested(tab.name) < 0);
  const [selected, setSelected] = useState(0);
  const [joinEdit, setJoinEdit] = useState<number | null>(null);
  /** Fit to Contents: sizes of the field lists (view only, not saved); the menu open (shortcut menus); the field list whose properties the sheet shows. */
  const [sizes, setSizes] = useState<Record<string, { w: number; h: number }>>({});
  const [menu, setMenu] = useState<{ t: MenuTarget; x: number; y: number } | null>(null);
  const [listSheet, setListSheet] = useState<string | null>(null);
  // a removed table's size goes (an alias added again starts at the default); a renamed one's follows (onAlias)
  useEffect(() => setSizes((z) => {
    const keep = Object.fromEntries(Object.entries(z).filter(([k]) => model.design.tables.some((x) => sameName(aliasOf(x), k))));
    return Object.keys(keep).length === Object.keys(z).length ? z : keep;
  }), [model.design.tables]);
  const [saving, setSaving] = useState(false);
  const [requests, setRequests] = useState(0);
  const savedModel = useRef<unknown>(null);   // the grid last saved: still shown, nothing to save (before the render says so)
  const root = useRef<HTMLDivElement>(null);
  const lastExpr = useRef<string | null>(null);
  const lastRow = useRef(0); // the criteria row last focused (Insert / Delete Rows)
  const loaded = useRef<{ name: string; token: number } | null>(null);
  /** The description (property sheet), read when first shown, written with the next save. */
  const description = useRef<{ stored: string; value: string } | null>(tab.isNew ? { stored: '', value: '' } : null);
  const [ratio, setRatio] = useState(() => loadRatio(SPLIT_KEY));
  const [avail, setAvail] = useState(0);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => setAvail(Math.max(0, el.clientHeight - BAR));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [state === null, view]);
  const { parsed, gridless } = useMemo(() => {
    const r = view === 'sql' && !passThrough ? readSql(sql) : null;
    const q = r && 'q' in r ? r.q : null;
    // only SQL view can show this text (UNION, a derived table…): Design View is off, as in Access
    return { parsed: q, gridless: q !== null && toQbe(q) === null };
  }, [view, sql, passThrough]);
  const live = useRef({ model, state, tab, readOnly, catalog, view, sql, passThrough });
  live.current = { model, state, tab, readOnly, catalog, view, sql, passThrough };

  // Opening: the stored SQL read back into the grid, with the catalog (a parameter shown as a column stays bare); what the
  // grid cannot show opens in SQL view.
  useEffect(() => {
    if (tab.isNew) return;
    const prev = loaded.current;
    loaded.current = { name: tab.name, token: tab.reloadToken };
    if (prev && prev.token === tab.reloadToken) {
      if (prev.name === tab.name) return; // our own save, or nothing new
      // renamed from the Navigation Pane while edited: keep the edits, save under the new name
      if (live.current.model.dirty) { setState((s) => s && { ...s, original: tab.name }); return; }
    }
    let current = true;
    (async () => {
      const got = await api.objects.get('query', tab.name);
      const def = got.definition as { sql: string; layout?: { tables: Record<string, Point> } } & Record<string, unknown>;
      const { formatVersion: _v, sql: text, layout, passThrough: _pt, ...extra } = def;
      const pt = passThroughOf(def);
      const r = pt ? null : readSql(text);
      const first = r && 'q' in r ? toQbe(r.q) : null;
      const fields = first ? await ensure(first.tables.map((x) => x.name)) : new Map();
      const d = first && r && 'q' in r ? toQbe(r.q, isFieldOf(fields)) : null;
      if (!current) return;
      set({ type: 'load', fresh: true, model: emptyModel(d ? editable(d) : emptyQbe(), { ...layout?.tables }) });
      setState({ original: got.name, extra });
      setPassThrough(pt);
      if (!d || live.current.view === 'sql') { // stored SQL the grid cannot show (or that no longer parses: written elsewhere)
        setSql(text);
        setSqlError(r && 'error' in r ? r.error : null);
        setView('sql');
      }
    })().catch((e) => { if (current) void showError(e); });
    return () => { current = false; };
  }, [tab.name, tab.isNew, tab.reloadToken]);

  // the builder's grid: the fields of its sources
  useEffect(() => { if (startDesign) void ensure(startDesign.tables.map((x) => x.name)).catch(() => {}); }, []);

  // `tab.mode`: back from the unsaved run's datasheet (this view stays mounted behind it), whose unmount cleared the tab's flag
  useEffect(() => { dispatch({ type: 'setDirty', id: tab.id, dirty: model.dirty }); }, [model.dirty, tab.id, tab.mode, dispatch]);
  useEffect(() => () => { void dispatch({ type: 'setDirty', id: tab.id, dirty: false }); }, [tab.id, dispatch]);
  // the datasheet run on top of this design (unsaved run) saves it on Ctrl+S, the Quick Access Toolbar and File > Save
  useEffect(() => { if (builder) return; unsavedDesignSave.set(tab.id, () => cmds.current.save()); return () => { unsavedDesignSave.delete(tab.id); }; }, [tab.id]);

  const message = (messageKey: string, params?: object) => modal.confirm({ titleKey: 'dialog.errorTitle', messageKey, params, buttons: ['ok'] });
  const askName = (initial: string) => modal.prompt({
    titleKey: 'designer.saveAsTitle', labelKey: 'query.nameLabel', initial, validate: (v) => { const k = nameErrorKey(v); return k && t(k); },
  });
  /** An expression cell commits when left: its entry reaches the model before the save reads it. */
  const flush = async () => {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement) || !root.current?.contains(el)) return;
    el.blur();
    await new Promise((r) => setTimeout(r));
  };

  /** The text the save stores: the grid's SQL, or in SQL view the normalised text (printSql(parseSql(text))), a pass-through's as
   *  typed; null when it cannot be saved (the reason is shown). */
  const savedSql = async (): Promise<string | null> => {
    const { model: m, catalog: cat, view: v, sql: text, passThrough: pt } = live.current;
    if (pt) {
      if (!text.trim()) { await message('query.passThrough.empty'); return null; }
      if (!pt.params) { await message('query.passThrough.noConnection'); return null; }
      return text;
    }
    if (v === 'sql') {
      const r = readSql(text);
      if (!r || 'error' in r) { setSqlError({ ...(r ? r.error : EMPTY) }); return null; }
      return printSql(r.q);
    }
    if (Object.keys(m.invalid).length) { await message('query.invalidCells', { detail: invalidLines(m, t).join('\n') }); return null; }
    const r = gridSql(m, isFieldOf(cat.fields));
    if ('error' in r) { await showError(r.error); return null; }
    return r.sql;
  };

  /** The builder's Save (Access): the grid's SQL becomes the property's, set when the builder closes. */
  const builderSave = async (): Promise<boolean> => {
    if (busy.current) return false;
    await flush();
    const m = live.current.model;
    const text = await savedSql();
    if (text === null) return false;
    builder!.update(oneLine(text));
    set({ type: 'clean', saved: m });
    return true;
  };
  /** The builder's Save As (Access): a saved query of the grid, the builder going on. */
  const builderSaveAs = async () => {
    if (busy.current) return;
    await flush();
    const text = await savedSql();
    if (text === null) return;
    let name = await askName(t('query.newName', { n: 1 }));
    while (name !== null) {
      const res = await api.objects.save('query', name, { formatVersion: '1.0', sql: text, layout: { tables: live.current.model.positions } }, null);
      if (res.ok) { dispatch({ type: 'objectSaved', kind: 'query', name }); return; }
      await message(`dialog.op.${res.reason}`, { name, table: '', view: '' });
      if (res.reason !== 'nameExists') return;
      name = await askName(name);
    }
  };
  /** The builder's Run (Access): its datasheet, in its tab; an action query runs as anywhere. */
  const builderRun = async () => {
    if (busy.current) return;
    await flush();
    const text = await savedSql();
    if (text !== null) builder!.run(text);
  };

  /** The whole save flow; true when the query is saved. */
  const saveNow = async (): Promise<boolean> => {
    const { readOnly: ro, state: s } = live.current;
    if (ro || !s) return false;
    try {
      await flush();
      setSaving(true);
      const { model: m, tab: doc } = live.current;
      const text = await savedSql();
      if (text === null) return false;
      const isNew = s.original === null;
      let name = s.original ?? (await askName(doc.name));
      if (name === null) return false;
      const pt = live.current.passThrough;
      const definition = pt ? { ...s.extra, formatVersion: '2.0', sql: text, passThrough: pt }
        : { ...s.extra, formatVersion: '1.0', sql: text, layout: { tables: m.positions } };
      for (;;) {
        const res = await api.objects.save('query', name, definition, s.original);
        if (res.ok) break;
        if (res.reason !== 'nameExists' || !isNew) { await message(`dialog.op.${res.reason}`, { name, table: '', view: '' }); return false; }
        await message('dialog.op.nameExists');
        name = await askName(name);
        if (name === null) return false;
      }
      const desc = description.current;
      // the description goes with the save; when it cannot be written, the query is saved but stays modified (its message)
      let descFailed: (() => Promise<unknown>) | null = null;
      if (desc && desc.value !== desc.stored) {
        try {
          const r = await api.objects.setDescription('query', name, desc.value || null);
          if (r.ok) desc.stored = desc.value;
          else descFailed = () => message(`dialog.op.${r.reason}`, { name, newName: '', table: '', view: '' });
        } catch (e) { descFailed = () => showError(e); }
      }
      if (!descFailed) { set({ type: 'clean', saved: m }); savedModel.current = m; }
      if (live.current.view === 'sql') setSql(text);
      setState({ ...s, original: name });
      if (unsavedRunSql.get(doc.id) === text) runKept.add(doc.id); // the datasheet shows this very query: saving it does not run it again
      unsavedRunSql.delete(doc.id); // saved: the datasheet behind runs the saved query
      loaded.current = { name, token: doc.reloadToken + 1 }; // objectSaved bumps it: this save needs no reload
      dispatch(isNew ? { type: 'objectSaved', kind: 'query', name, tabId: doc.id } : { type: 'objectSaved', kind: 'query', name });
      if (descFailed) { await descFailed(); return false; }
      return true;
    } catch (e) {
      await showError(e);
      return false;
    } finally {
      setSaving(false);
    }
  };
  /** One save at a time; leaving waits for the one under way (Access's save is over before the next action). */
  const gate = useSaveGate(saveNow, false);
  const { busy, settled } = gate;
  const save = (): Promise<boolean> => builder ? builderSave() : gate.save();

  /** Before the view goes (Access): a change of mode needs the save; a close offers to drop the edits. */
  const leave = async (reason: 'mode' | 'close', target?: DocMode): Promise<boolean> => {
    await settled();   // closed or switched while Ctrl+S is saving: once saved (Access)
    await flush();
    const { model: lm, tab: ld, readOnly: ro } = live.current;
    const saved = lm === savedModel.current;   // just saved, not rendered yet: neither modified nor new
    const m = saved ? { ...lm, dirty: false } : lm, doc = saved ? { ...ld, isNew: false } : ld;
    if (!builder && reason === 'mode' && !live.current.passThrough) { // a new or modified query runs as it stands, unsaved (Access); its design stays behind (DocumentView)
      if (target === 'design') return true;
      unsavedRunSql.delete(doc.id);
      if (doc.isNew || m.dirty) {
        const text = await savedSql();
        if (text === null) return false;
        unsavedRunSql.set(doc.id, text);
      }
      return true;
    }
    if (builder) { // its run needs no save; closing it changed asks to update the property (Access)
      if (reason === 'mode' || !m.dirty) return true;
      const r = await modal.confirm({ titleKey: 'fieldProp.queryBuilder', messageKey: 'query.builderSave', buttons: ['yes', 'no', 'cancel'] });
      return r === 'no' || (r === 'yes' && (await save()));
    }
    if (ro || (!m.dirty && !doc.isNew)) return true; // a new query always asks (Access)
    if (reason === 'mode') {
      const r = await modal.confirm({ titleKey: 'query.saveFirstTitle', messageKey: 'query.mustSaveFirst', params: { name: doc.name }, buttons: ['yes', 'no'] });
      return r === 'yes' && (await save());
    }
    const r = await modal.confirm({ titleKey: 'query.saveFirstTitle', messageKey: 'query.saveFirst', params: { name: doc.name }, buttons: ['yes', 'no', 'cancel'] });
    return r === 'no' || (r === 'yes' && (await save()));
  };

  /** Query Type: Make-Table and Append ask for their table (Append's must exist), as Access's dialog does. */
  const setKind = async (kind: QbeKind) => {
    let target: string | undefined;
    if (kind === 'makeTable' || kind === 'append') {
      const { model: m, catalog: cat } = live.current;
      const name = await modal.prompt({
        titleKey: kind === 'append' ? 'query.target.appendTitle' : 'query.target.makeTableTitle', labelKey: 'query.target.label', initial: m.design.target ?? '',
        validate: (v) => { const k = nameErrorKey(v) ?? (kind === 'append' && !cat.tables.some((n) => sameName(n, v)) ? 'dialog.error.queryBind_unknownTarget' : null); return k && t(k, { detail: v }); },
      });
      if (name === null) return;
      target = cat.tables.find((n) => sameName(n, name)) ?? name;
    }
    set({ type: 'setKind', kind, target });
  };

  /** Grid -> SQL view: printSql(fromQbe(design)); an empty grid gives an empty text. A grid that cannot be saved stays (false). */
  const toSql = async (): Promise<boolean> => {
    if (live.current.view === 'sql') return true;
    if (busy.current) return false;
    await flush();
    const { model: m, catalog: cat } = live.current;
    if (Object.keys(m.invalid).length) { await message('query.invalidCells', { detail: invalidLines(m, t).join('\n') }); return false; }
    let text = '';
    if (m.design.tables.length || m.design.columns.some((c) => c.field.trim())) {
      const r = gridSql(m, isFieldOf(cat.fields));
      if ('error' in r) { await showError(r.error); return false; }
      text = r.sql;
    }
    setShowTable(false);
    setSql(text);
    setSqlError(null);
    setView('sql');
    return true;
  };

  /** Query Type › SQL direct (C6 R10): the grid's SQL or the SQL view's text becomes a pass-through's, kept as text; its connection
   *  the first linked server's (Access's default timeout), else none; Returns Records Yes. Its property sheet opens at once. */
  const toPassThrough = async () => {
    if (live.current.passThrough || !(await toSql())) return;
    const link = (await api.links.list()).find((l) => l.params && isHostServerKind(l.kind));
    const pt: PassThroughDraft = link?.params && isHostServerKind(link.kind)
      ? { kind: link.kind, params: { ...link.params, timeout: 60 }, returnsRecords: true } : { kind: 'postgresql', params: null, returnsRecords: true };
    setPassThrough(pt);
    setSqlError(null);
    set({ type: 'touch' });
    await passThroughSheet(pt);
  };
  /** Query Type › Select from a pass-through: only when its text reads as Access SQL (else its error, it stays a pass-through). */
  const fromPassThrough = () => {
    const r = readSql(live.current.sql);
    if (!r || 'error' in r) { setSqlError({ ...(r ? r.error : EMPTY) }); return; }
    setPassThrough(null);
    set({ type: 'touch' });
  };

  /** SQL view -> grid: a text that does not parse shows its error (its range selected) and stays; one the grid cannot show
   *  stays too (Design View is off). The boxes keep their places. */
  const toGrid = async (): Promise<boolean> => {
    const { view: v, sql: text, model: m } = live.current;
    if (v !== 'sql') return false;
    const r = readSql(text);
    if (r && 'error' in r) { setSqlError({ ...r.error }); return false; }
    const first = r ? toQbe(r.q) : emptyQbe();
    if (!first) return false;
    const d = r ? toQbe(r.q, isFieldOf(await ensure(first.tables.map((x) => x.name)))) ?? first : first;
    set({ type: 'load', model: { ...emptyModel(editable(d), m.positions), dirty: m.dirty } });
    setSqlError(null);
    setView('grid');
    return true;
  };
  /** Query Type from SQL view (as Access): back to the grid, then the kind once the grid is there (an effect, the state is async). */
  const pendingKind = useRef<QbeKind | null>(null);
  const kindFromSql = async (k: QbeKind) => {
    pendingKind.current = k; // before the switch: the effect may run as soon as the view changes
    if (!(await toGrid())) pendingKind.current = null;
  };
  useEffect(() => {
    const k = pendingKind.current;
    if (view !== 'grid' || !k) return;
    pendingKind.current = null;
    void cmds.current.setKind(k);
  }, [view]);

  /** Query Parameters: the grid's declarations, or in SQL view the PARAMETERS clause of the text (which must parse). */
  const parameters = async () => {
    const { view: v, sql: text, model: m } = live.current;
    const r = v === 'sql' ? readSql(text) : null;
    if (v === 'sql' && (!r || 'error' in r)) { setSqlError({ ...(r && 'error' in r ? r.error : EMPTY) }); return; }
    const params = r && 'q' in r ? r.q.params : m.design.params;
    const got = await modal.custom<ParamDecl[]>((close) => <ParametersDialog params={params} onClose={close} />, { titleKey: 'query.params.title' });
    if (got === null) return;
    if (!r || !('q' in r)) { set({ type: 'setProps', params: got }); return; }
    setSql(printSql({ ...r.q, params: got }));
    setSqlError(null);
    set({ type: 'touch' });
  };

  /** Top Values (the ribbon's box) and the property sheet. */
  const returnValues = async () => {
    const got = await modal.custom<{ top: QbeDesign['top'] | null }>((close) => <TopValuesDialog top={live.current.model.design.top} onClose={close} />,
      { titleKey: 'query.props.top' });
    if (got) set({ type: 'setProps', top: got.top });
  };
  /** The description, read when first shown. */
  const readDescription = async () => {
    const s = live.current.state;
    if (!description.current) {
      const o = s?.original ? (await api.objects.list('query')).find((x) => sameName(x.name, s.original!)) : undefined;
      description.current = { stored: o?.description ?? '', value: o?.description ?? '' };
    }
    return description.current;
  };
  /** A pass-through's property sheet (C6 R10) on `draft`; the servers offered: the front-end's server links' (serverOptions). */
  const passThroughSheet = async (draft: PassThroughDraft) => {
    const desc = await readDescription();
    const servers = (await api.links.list()).flatMap((l): Server[] => (l.params && (isServerKind(l.kind) || l.kind === 'odbc') ? [{ kind: l.kind as Server['kind'], params: l.params }] : []));
    const got = await modal.custom<{ description: string; passThrough: PassThroughDraft }>((close, retitle) => (
      <PassThroughPropertiesDialog initial={{ description: desc.value, passThrough: draft }} servers={servers} retitle={retitle} onClose={close} />
    ), { titleKey: 'query.props.title' });
    if (!got) return;
    if (got.description !== desc.value) { desc.value = got.description; set({ type: 'touch' }); }
    if (JSON.stringify(got.passThrough) !== JSON.stringify(draft)) { setPassThrough(got.passThrough); set({ type: 'touch' }); }
  };
  /** The property sheet (F4): a pass-through's in its dialog (C6 R10), a query's on the right of the grid, as in Access. */
  const propertySheet = async () => {
    const { passThrough: pt } = live.current;
    if (pt) return passThroughSheet(pt);
    if (!sheet) await readDescription(); // the panel shows the stored description when it opens
    setListSheet(null);
    setSheet((v) => !v);
  };

  /** The property sheet showing a field list's (`alias`) or the query's (null). */
  const openSheet = async (alias: string | null) => {
    if (live.current.passThrough) return passThroughSheet(live.current.passThrough);
    await readDescription();
    setListSheet(alias);
    setSheet(true);
  };
  const closeQuery = async () => {
    if (builder) { builder.close(); return; }
    if (await cmds.current.leave('close')) void dispatch({ type: 'close', id: tab.id });
  };
  const cellText = (cell: HTMLInputElement | null): cell is HTMLInputElement => !!cell && cell.isConnected;
  /** The shortcut menus (right-click, Shift+F10, the menu key); Use Shortcut Menus off: none. */
  const openMenu = (t: MenuTarget, at: { x: number; y: number }) => { if (currentUi().shortcutMenus) setMenu({ t, ...at }); };
  /** An item of the menu: the ribbon's command of the same name where there is one. */
  const runMenu = async (t: MenuTarget, id: string) => {
    const { model: m, catalog: cat, readOnly: ro } = live.current;
    const d = m.design;
    if (t.kind === 'list') {
      const box = d.tables.find((x) => sameName(aliasOf(x), t.alias));
      if (!box) return;
      const isTable = cat.tables.some((n) => sameName(n, box.name));
      if (id === 'open') void dispatch({ type: 'open', kind: isTable ? 'table' : 'query', name: box.name, mode: isTable ? 'datasheet' : 'run' });
      else if (id === 'design') void dispatch({ type: 'open', kind: isTable ? 'table' : 'query', name: box.name, mode: 'design' });
      else if (id === 'fit') setSizes((z) => ({ ...z, [t.alias]: fitSize(t.alias, fieldsIn(cat.fields, box.name).map((f) => f.name), rowFor(currentSettings().queryFontSize)) }));
      else if (id === 'remove') set({ type: 'removeTable', alias: t.alias });
      else if (id === 'props') await openSheet(t.alias);
    } else if (t.kind === 'join') {
      if (id === 'joinProps') setJoinEdit(t.index);
      else if (id === 'joinDel') set({ type: 'removeJoin', index: t.index });
    } else if (t.kind === 'pane') {
      const type = QUERY_TYPE_COMMANDS.find(([k]) => k === id);
      if (type) runCommand(type[1]);
      else if (id === 'sql') runCommand('viewSql');
      else if (id === 'sheet') runCommand('viewDatasheet');
      else if (id === 'showTable') runCommand('addTables');
      else if (id === 'params') runCommand('parameters');
      else if (id === 'uni') runCommand('unionQuery');
      else if (id === 'pt') runCommand('passThroughQuery');
      else if (id === 'rel') void dispatch({ type: 'open', kind: 'relations', name: 'Relations', mode: 'run' });
      else if (id === 'props') await openSheet(null);
      else if (id === 'close') await closeQuery();
    } else {
      const { cell } = t;
      if (id === 'totals') runCommand('queryTotals');
      else if (id === 'names') runCommand('tableNames');
      else if (id === 'build') runCommand('builder');
      else if (id === 'props') await openSheet(null);
      else if (cellText(cell)) {
        await new Promise((r) => setTimeout(r)); // the menu gives the focus back first
        cell.focus();
        if (id === 'cut' || id === 'copy' || id === 'paste') {
          if (id !== 'paste' && cell.selectionStart === cell.selectionEnd) cell.select(); // nothing selected: the whole cell, as Access
          await api.app.edit(id); // the focused element's, as the ribbon's Clipboard buttons
        }
        else if (id === 'zoom') {
          if (busy.current) return; // a save is under way: the cell is not changed under it
          const next = await modal.custom<string>((close) => <ZoomBox text={cell.value} readOnly={ro} close={close} />, { titleKey: 'ribbon.cmd.zoom' });
          if (next === null || next === cell.value || ro || busy.current) return;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(cell, next); // React's onChange hears it
          cell.dispatchEvent(new Event('input', { bubbles: true }));
          cell.focus();
          cell.blur(); // the cell commits when left
        }
      }
    }
  };

  /** Run of an action query (Task 10): the grid's SQL, or the SQL view's text, as it stands (Access runs the design, saved
   *  or not), through runActionFlow. */
  const runAction = async () => {
    await flush();
    const text = await savedSql();
    if (text === null) return;
    const region = localeInfo((await api.app.getSettings()).region);
    await runActionFlow({ kind: 'sql', sql: text }, { modal, region, showError, dispatch });
  };

  // A SQL view request (openSqlView): taken once the query is read, at once when the tab is already open.
  useEffect(() => {
    const l = () => setRequests((n) => n + 1);
    sqlListeners.add(l);
    return () => { sqlListeners.delete(l); };
  }, []);
  useEffect(() => {
    if (!state) return; // a saved query: read first
    const i = sqlRequested(tab.name);
    if (i < 0) return;
    sqlRequests.splice(i, 1);
    void toSql();
  }, [requests, state === null, tab.name]);

  const kind = model.design.kind;
  const isPassThrough = passThrough !== null;
  // a crosstab has a datasheet (read-only, B4 R9), never an action query's run; a pass-through runs as saved (R10): its Run view
  // (QueryRunView) runs Returns Records No as an action
  const runnable = isPassThrough || (view === 'sql'
    ? parsed !== null && isSelectBody(parsed)
    : kind === 'select' || kind === 'crosstab');
  const action = !isPassThrough && (view === 'sql' ? parsed !== null && !runnable : !runnable);
  const topKind = ['select', 'makeTable', 'append'].includes(kind);
  const cmds = useRef({ kindFromSql, save, leave, setKind, toSql, toGrid, parameters, returnValues, propertySheet, runAction, builderSaveAs, builderRun, toPassThrough, fromPassThrough });
  cmds.current = { kindFromSql, save, leave, setKind, toSql, toGrid, parameters, returnValues, propertySheet, runAction, builderSaveAs, builderRun, toPassThrough, fromPassThrough };
  // A command that arrives while the query is being read or saved is not lost: it waits for it (a click on Totals right after the view opens).
  const waiting = useRef<(() => unknown)[]>([]);
  const whenReady = (fn: () => unknown) => {
    if (!live.current.state) waiting.current.push(fn);   // read again after a save or a change of view: run once there is a design
    else if (busy.current) void settled().then(() => fn());
    else void fn();
  };
  useEffect(() => {
    if (state === null || waiting.current.length === 0) return;
    const run = waiting.current;
    waiting.current = [];
    for (const fn of run) whenReady(fn);
  }, [state === null]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const writable = (fn: () => unknown) => () => {
      if (!live.current.readOnly) whenReady(fn);
    };
    const col = () => Math.min(selected, live.current.model.design.columns.length);
    if (isPassThrough) { // SQL view only (R10): Select back, the property sheet, Run (and Datasheet, the shell's) of the saved query, Save
      const offCommands = registerCommands(tab.id, {
        save: writable(() => cmds.current.save()),
        runQuery: () => { void dispatch({ type: 'setMode', id: tab.id, mode: 'run' }); },
        viewSql: () => {},
        passThroughQuery: () => {},
        selectQuery: writable(() => cmds.current.fromPassThrough()),
        propertySheet: writable(() => cmds.current.propertySheet()),
      });
      const offStates = registerCommandStates(tab.id, {
        viewSql: { active: true }, viewDesign: { active: false, enabled: false }, passThroughQuery: { active: true }, selectQuery: { active: false },
      });
      const offGuard = registerModeGuard(tab.id, (reason, target) => cmds.current.leave(reason, target));
      return () => { offCommands(); offStates(); offGuard(); };
    }
    const grid = view === 'grid' ? {
      // a Row Source or Record Source is never a crosstab's grid (B4 R12)
      ...Object.fromEntries(KIND_COMMANDS.filter(([, k]) => !builder || k !== 'crosstab').map(([id, k]) => [id, writable(() => cmds.current.setKind(k))])),
      addTables: writable(() => setShowTable(true)),
      insertColumns: writable(() => set({ type: 'insertColumn', at: col() })),
      deleteColumns: writable(() => { if (col() < live.current.model.design.columns.length) set({ type: 'deleteColumn', at: col() }); }),
      insertRows: writable(() => set({ type: 'insertRow', at: lastRow.current })),
      deleteRows: writable(() => set({ type: 'deleteRow', at: lastRow.current })),
      // a crosstab's Total row is forced on (B4 R13)
      ...(kind !== 'crosstab' ? { queryTotals: writable(() => set({ type: 'setTotals', on: !live.current.model.design.totals })) } : {}),
      // Top Values: a SELECT's TOP (Select, Make-Table, Append), as in Access
      ...(topKind ? { returnValues: writable(() => cmds.current.returnValues()) } : {}),
      propertySheet: writable(() => cmds.current.propertySheet()),
      tableNames: () => setTableRow((on) => !on),
      // Union queries are SQL-specific (Access): the query goes to SQL view to write its UNION
      unionQuery: writable(() => cmds.current.toSql()),
      // the Expression Builder of the expression cell last focused, else the selected column's Field
      builder: writable(() => root.current?.querySelector<HTMLButtonElement>(`[data-testid="${lastExpr.current ?? `qbe-cell-field-${col()}`}-build"]`)?.click()),
    } : view === 'sql' && !gridless && !builder ? {
      // SQL view: a Query Type button goes back to the grid (the text must parse) and sets the kind there
      ...Object.fromEntries(KIND_COMMANDS.map(([id, k]) => [id, writable(() => cmds.current.kindFromSql(k))])),
    } : {};
    const offCommands = registerCommands(tab.id, {
      save: writable(() => cmds.current.save()),
      ...(runnable && !builder ? { runQuery: () => { void dispatch({ type: 'setMode', id: tab.id, mode: 'run' }); } } : {}),
      ...(runnable && builder ? { runQuery: () => void cmds.current.builderRun(), viewDatasheet: () => void cmds.current.builderRun() } : {}),
      ...(builder ? { builderSaveAs: () => void cmds.current.builderSaveAs() } : {}),
      // not gated on a read-only base: the run says why it cannot write (dialog.op.readOnly)
      ...(action ? { runQuery: () => whenReady(() => cmds.current.runAction()) } : {}),
      viewSql: () => { // before the query is read: a request, taken once it is
        if (live.current.state) void cmds.current.toSql(); else { sqlRequests.push(live.current.tab.name); setRequests((n) => n + 1); }
      },
      ...(view === 'sql' ? { viewDesign: () => whenReady(() => cmds.current.toGrid()) } : {}),
      ...(view === 'grid' ? { undo: writable(() => set({ type: 'undo' })), redo: writable(() => set({ type: 'redo' })) } : {}),
      parameters: writable(() => cmds.current.parameters()),
      ...(builder ? {} : { passThroughQuery: writable(() => cmds.current.toPassThrough()) }),
      ...grid,
    });
    const offStates = registerCommandStates(tab.id, view === 'sql'
      ? { viewSql: { active: true }, viewDesign: { active: false, enabled: !gridless } }
      : { tableNames: { active: tableRow }, undo: { enabled: canUndo && !readOnly }, redo: { enabled: canRedo && !readOnly }, ...Object.fromEntries(KIND_COMMANDS.map(([id, k]) => [id, { active: k === kind }])) });
    const offGuard = registerModeGuard(tab.id, (reason, target) => cmds.current.leave(reason, target));
    return () => { offCommands(); offStates(); offGuard(); };
    // `active`: back from the unsaved run's datasheet (DocumentView keeps this view behind it), whose leaving cleared the tab's handlers
  }, [tab.id, active, runnable, action, selected, dispatch, view, gridless, tableRow, topKind, kind, isPassThrough, canUndo, canRedo, readOnly]);
  // Ctrl+Z / Ctrl+Y on the grid and the table panes (a text box keeps its own undo)
  useEffect(() => {
    if (!active || view !== 'grid') return;
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || (k !== 'z' && k !== 'y')) return;
      const el = e.target as HTMLElement;
      if (live.current.readOnly || document.querySelector('[aria-modal="true"]') || el.isContentEditable || el instanceof HTMLTextAreaElement
        || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'button'].includes(el.type))) return;
      if (el !== document.body && !el.closest('.qd, .ribbon')) return;
      e.preventDefault();
      set({ type: k === 'z' ? 'undo' : 'redo' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, view]);

  /** SQL view's Format: the text read, printed back in canonical layout (a text that does not parse shows its error). */
  const formatSql = () => {
    const r = readSql(live.current.sql);
    if (!r) return;
    if ('error' in r) { setSqlError({ ...r.error }); return; }
    setSql(printSql(r.q));
    setSqlError(null);
    set({ type: 'touch' });
  };
  // autocompletion: the tables and queries, and the fields of those the text names (read once, cached by `ensure`)
  useEffect(() => {
    if (view !== 'sql') return;
    const words = new Set(sql.toLowerCase().match(/[\p{L}_][\p{L}\p{M}\p{Nd}_]*|\[[^\]]*\]/gu)?.map((w) => w.replace(/^\[|\]$/g, '')));
    const named = [...catalog.tables, ...catalog.queries].filter((n) => words.has(n.toLowerCase()) && !catalog.fields.has(n));
    if (named.length) void ensure(named).catch(() => {});
  }, [view, sql, catalog, ensure]);
  const sqlSources = [...catalog.tables, ...catalog.queries];
  const sqlNames = [...new Set([...sqlSources, ...[...catalog.fields.values()].flatMap((f) => f.map((x) => x.name))])];

  if (!state || !ctx) return <div className="qd" ref={root} aria-busy />;
  if (view === 'sql') {
    return (
      <div className="qd" ref={root} aria-busy={saving}>
        <SqlView sql={sql} error={sqlError} readOnly={readOnly || saving} names={sqlNames} sources={sqlSources}
          onFormat={passThrough ? undefined : formatSql}
          notice={passThrough ? (passThrough.params ? t('query.passThrough.notice', { label: serverLabel(passThrough.params) }) : t('query.passThrough.noticeNoServer'))
            : gridless ? t('query.sqlOnly') : null}
          onChange={(text) => { setSql(text); setSqlError(null); set({ type: 'touch' }); }} />
      </div>
    );
  }
  const panePx = ratioToPx(1 - ratio, avail, PANE_MIN, GRID_MIN); // the stored ratio is the grid's share (default 0.6: tables 40 %)
  const setPane = (px: number) => { const r = 1 - pxToRatio(px, avail); setRatio(r); saveRatio(SPLIT_KEY, r); };
  const d = model.design;
  const listBox = listSheet === null ? undefined : d.tables.find((x) => sameName(aliasOf(x), listSheet));
  const propsPanel = sheet && listBox ? (
    <ListPropertiesPanel alias={aliasOf(listBox)} source={listBox.name} disabled={readOnly || saving}
      taken={(v) => d.tables.some((x) => sameName(aliasOf(x), v) && !sameName(aliasOf(x), aliasOf(listBox)))}
      onAlias={(to) => {
        const from = aliasOf(listBox);
        setSizes((z) => (z[from] ? Object.fromEntries(Object.entries(z).map(([k, v]) => [k === from ? to : k, v])) : z));
        set({ type: 'renameAlias', from, to });
        setListSheet(to);
      }} />
  ) : sheet ? (
    <QueryPropertiesPanel kind={d.kind} ctx={ctx} description={description.current?.value ?? ''} disabled={readOnly || saving}
      props={{ outputAll: outputAll(d), distinct: d.distinct, distinctRow: d.distinctRow === true, top: d.top ?? null, headings: d.headings ?? [] }}
      onDescription={(v) => { description.current = { stored: description.current?.stored ?? '', value: v }; set({ type: 'touch' }); }}
      onProps={(p) => set({ type: 'setProps', ...p })} />
  ) : null;
  return (
    <div className="qd" ref={root} aria-busy={saving}
      onFocus={(e) => {
        const id = (e.target as HTMLElement).dataset.testid ?? '';
        if (/^qbe-cell-(field|criteria\d+|updateTo)-\d+$/.test(id)) lastExpr.current = id;
        const row = /^qbe-cell-criteria(\d+)-\d+$/.exec(id);
        if (row) lastRow.current = Number(row[1]);
      }}>
      <QbeEditor model={model} set={set} catalog={catalog} ensure={ensure} readOnly={readOnly || saving} ctx={ctx} self={state.original}
        joinEdit={joinEdit} setJoinEdit={setJoinEdit} sizes={sizes} onMenu={openMenu}
        showTable={showTable} setShowTable={setShowTable} selected={selected} setSelected={setSelected} tableRow={tableRow} sheet={propsPanel}
        split={avail > 0 ? { px: panePx, set: setPane, reset: () => { setRatio(SPLIT_DEFAULT); saveRatio(SPLIT_KEY, SPLIT_DEFAULT); }, min: PANE_MIN, max: avail - GRID_MIN, total: avail } : null} />
      {menu && (
        <NavMenu ctx={{} as NavMenuContext} testId={`qd-menu-${menu.t.kind}`} x={menu.x} y={menu.y} onClose={() => setMenu(null)}
          groups={qdMenuGroups(menu.t.kind, {
            readOnly: readOnly || saving, builder: !!builder, kind: d.kind, totals: d.totals, tableRow, cmd: commandEnabledNow, busy: saving,
            cell: menu.t.kind === 'grid' && !!menu.t.cell,
          }).map((g) => g.map((x) => ({ ...x, run: () => runMenu(menu.t, x.id), submenu: x.submenu?.map((y) => ({ ...y, run: () => runMenu(menu.t, y.id) })) })))} />
      )}
    </div>
  );
}

// ---------- The Query Builder of a Row Source or a Record Source (A2-R18), in a modal tab as in Access ----------

const BUILDER_SCOPE = `${MODAL_SCOPE}builder`;
const BUILDER_RUN_SCOPE = `${MODAL_SCOPE}builder-run`;

/** The design the builder opens on: an empty one, the table named, or the SQL read back (null when the grid cannot show it). */
async function builderDesign(text: string, table: string | undefined, ensure: (names: string[]) => Promise<Map<string, Fields>>): Promise<QbeDesign | null> {
  if (!text.trim()) return newQbe();
  if (table) return { ...emptyQbe(), tables: [{ name: table }] };
  const r = readSql(text);
  // a crosstab is no Row Source (B4 R12): SQL view only, where running or using it says why
  const first = r && 'q' in r && r.q.body.k !== 'crosstab' ? toQbe(r.q) : null;
  if (!first || !r || !('q' in r)) return null;
  return toQbe(r.q, isFieldOf(await ensure(first.tables.map((x) => x.name))));
}

/**
 * The Query Builder over a Row Source (a lookup's, a list control's) or a Record Source (a form's, a report's), as in Access:
 * on a table it first asks to make a query of it; on a saved query it opens that query in Design view instead. Otherwise it is
 * Query Design itself (splitter, SQL view, the Query Design ribbon with its Close group, Run to a datasheet) in a tab that holds
 * everything else back until it closes; closing a changed design asks to save the SQL and update the property. Gives the SQL
 * saved (Save, or Yes on closing) on one line (the property is one line), else null.
 */
export function RowSourceBuilder({ rowSource, onClose }: { rowSource: string; onClose(sql: string | null): void }) {
  const { t } = useTranslation();
  const modal = useModal();
  const showError = useErrorDialog();
  const { ensure } = useCatalog(0);
  const [start, setStart] = useState<BuilderHooks['start'] | null>(null);
  const [running, setRunning] = useState<{ sql: string; token: number } | null>(null);
  const result = useRef<string | null>(null);

  useEffect(() => {
    void (async () => {
      const [tables, queries] = await Promise.all([api.tables.list(), api.objects.list('query')]);
      const find = (list: { name: string }[]) => list.find((x) => sameName(x.name, rowSource.trim()))?.name;
      const query = find(queries);
      if (query) { void shellDispatch({ type: 'open', kind: 'query', name: query, mode: 'design' }); onClose(null); return; }
      const table = find(tables);
      if (table && await modal.confirm({ titleKey: 'fieldProp.queryBuilder', messageKey: 'query.builderOnTable', buttons: ['yes', 'no'] }) !== 'yes') {
        onClose(null);
        return;
      }
      setStart({ design: await builderDesign(rowSource, table, ensure), sql: rowSource });
    })().catch((e) => { void showError(e).then(() => onClose(null)); });
  }, []);

  /** The tab's close (its cross, the ribbon's Close): the design has its say (Yes / No / Cancel), then the SQL saved goes. */
  const close = async () => {
    const guard = modeGuard(BUILDER_SCOPE);
    if (guard && !(await guard('close'))) return;
    onClose(result.current);
  };
  const name = t('fieldProp.queryBuilder');
  const live = useRef({ close, running, name });
  live.current = { close, running, name };
  // the tab's own commands, whichever view is in front: Close, and Design or SQL View back from the datasheet
  useEffect(() => registerCommands(MODAL_SCOPE, {
    builderClose: () => void live.current.close(),
    viewDesign: () => { if (live.current.running) setRunning(null); },
    viewSql: () => {
      if (!live.current.running) return;
      sqlRequests.push(live.current.name);   // taken by the design once shown (openSqlView's request)
      setRunning(null);
      sqlListeners.forEach((l) => l());
    },
  }), []);

  const hooks = useMemo<BuilderHooks | null>(() => start && {
    start, update: (sql) => { result.current = sql; }, run: (sql) => setRunning((r) => ({ sql, token: (r?.token ?? 0) + 1 })), close: () => void live.current.close(),
  }, [start]);
  // its views' tabs: never in the tab bar, their scopes serve the ribbon
  const designTab = useMemo<DocTab>(() => ({ id: BUILDER_SCOPE, kind: 'query', name, mode: 'design', dirty: false, reloadToken: 0, isNew: true }), [name]);
  const runTab = useMemo<DocTab>(() => ({ id: BUILDER_RUN_SCOPE, kind: 'query', name, mode: 'run', dirty: false, reloadToken: running?.token ?? 0 }), [name, running?.token]);
  // the datasheet's end (a parameter cancelled, an error, an action query run) goes back to the design
  const dispatch = useCallback<AppDispatch>((a) => (a.type === 'close' && a.id === BUILDER_RUN_SCOPE ? setRunning(null) : shellDispatch(a)), []);

  if (!hooks) return null;   // the question on a table comes first
  return (
    <ModalTab labelKey="fieldProp.queryBuilder" testId="rowsource-builder" onRequestClose={() => void close()}
      scope={running ? BUILDER_RUN_SCOPE : BUILDER_SCOPE} kind="query" mode={running ? 'run' : 'design'}>
      <section className="doc" hidden={!!running}>
        <QueryDesignView tab={designTab} active={!running} readOnly={false} dispatch={dispatch} builder={hooks} />
      </section>
      {running && (
        <section className="doc">
          <QueryRunView tab={runTab} active readOnly={false} dispatch={dispatch} sql={running.sql} />
        </section>
      )}
    </ModalTab>
  );
}
