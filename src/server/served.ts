// The served read calls: the channel's arguments checked by ipc-validate.ts (the desktop's own validators), then one Session method. A parallel,
// smaller module than src/main/ipc.ts, which stays as it is (G1). Nothing here writes: channels.test.ts holds every method to READ_METHODS.
import type { QueryRef } from '../shared/api';
import type { RecordSourceRef } from '../shared/record-source';
import type { TableSummary } from '../shared/api';
import { isActionDefinition } from '../shared/query/definition';
import { exportSource as desktopExportSource, exportSpec, MAX_PAGE_ROWS, autoLookupRequest as desktopAutoLookup, cells, chartDataRequest as desktopChartData, domainRequest, bad, expectedValues, updateItems, fieldFilters, lookupName, objectKind, objectKindOrAll, pageRequest, queryParams, queryRef as desktopQueryRef, relationsListOptions, resourceNamesArg, rowRef, rowRefs, sourcePageRequest, sourceRef as desktopSourceRef, sourceSaveRequest as desktopSaveRequest, uint } from '../main/ipc-validate';
import { createHmac, randomBytes } from 'node:crypto';
import type { UpdateManyAnswer } from '../shared/api';
import { failure } from './failure';
import type { ENTRY, SERVED } from './channels';
import { MAX_ANSWER_BYTES } from '../main/db/read-cap';

/** The data process of one browser session: `call` is the dispatcher's request (db-host/host.ts). */
/** Values another program wrote that are one key in Access: a table left the key rule; the owner's log says it (the web user is not the one who can correct them). */
function ownerLogKeys<T>(r: T): T {
  const n = (r as { keyNotices?: { table: string; field: string; values: string[] }[] } | null)?.keyNotices;
  if (n) { for (const c of n) console.warn(`[basecraft] key ${c.table}.${c.field} compares exactly until these values are corrected: ${c.values.join(' | ')}`); delete (r as { keyNotices?: unknown }).keyNotices; }
  return r;
}
/** What a browser's domain call may carry: the texts are bounded by the validator (4096 characters); the values of the parameters of a saved query are few (a control, a variable). */
export const MAX_DOMAIN_PARAMS = 16;
const webDomainRequest = (v: unknown): ReturnType<typeof domainRequest> => {
  const r = domainRequest(v);
  if (r.params && Object.keys(r.params).length > MAX_DOMAIN_PARAMS) bad();
  return r;
};
/** The data process id is the server's business: a browser gets a value that changes when the process does, never the id. */
const PROCESS_KEY = randomBytes(16);
const opaqueSequence = (seq: unknown): unknown => {
  const s = String(seq), i = s.indexOf(':');
  return i < 0 ? seq : `${createHmac('sha256', PROCESS_KEY).update(s.slice(0, i)).digest('base64url').slice(0, 10)}${s.slice(i)}`;
};
/** An answer that holds the failure that stopped a batch as a value: the same cleaning as a thrown error (failure()), the driver's text stays in the server's log. */
const cleanUpdateMany = (r: UpdateManyAnswer): UpdateManyAnswer => (r?.error === undefined ? r : { ...r, error: failure(new Error(r.error)) });
export interface Link { call(method: string, args: unknown[]): Promise<unknown> }
type Handler = (l: Link, a: unknown[]) => Promise<unknown>;
/** A source the browser may name: a table or a saved query. Free SQL text is the designer's (a hostile client could run any SELECT the compiler allows). */
const webSourceRef = (v: unknown): RecordSourceRef => { const r = desktopSourceRef(v); return r.kind === 'sql' ? bad() : r; };
const chartDataRequest = (v: unknown): ReturnType<typeof desktopChartData> => {
  const r = desktopChartData(v);
  if (r.source.kind === 'sql' || (r.spec.source !== null && r.spec.source.kind === 'sql')) bad();
  return r;
};
const autoLookupRequest = (r: unknown, v: unknown) => { webSourceRef(r); return desktopAutoLookup(r, v); };
/** What the browser may know of a table: its name, description and the kind of its link, never the server's host, database or file path. */
export const webTables = (l: TableSummary[]): TableSummary[] => l.map(({ link, ...t }) => (link ? { ...t, link: { kind: link.kind, path: '' } } : t));
/** A pass-through query's connection parameters (server host, database, user) stay on the server. */
export function webObject<T extends { definition: unknown }>(o: T): T {
  const d = o.definition as { passThrough?: { params?: unknown } } | null;
  if (!d || typeof d !== 'object' || !d.passThrough || typeof d.passThrough !== 'object') return o;
  return { ...o, definition: { ...d, passThrough: { ...d.passThrough, params: {} } } };
}
/** A saved query as the browser gets it: what it renders (column widths, sheet layout, pass-through or not, action or not), never the SQL text, the design grid or the names of tables the
 *  query reads (an unpublished table's name is not the browser's business). The SQL stays a stub that parses to the same kind. */
export function webQueryObject<T extends { definition: unknown }>(o: T): T {
  const d = o.definition as Record<string, unknown> | null;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return o;
  const kept: Record<string, unknown> = { formatVersion: d.formatVersion, sql: isActionDefinition(d) && !d.passThrough ? 'DELETE FROM t' : 'SELECT 1' };
  for (const k of ['columnWidths', 'sheetLayout'] as const) if (d[k] !== undefined) kept[k] = d[k];
  const w = webObject(o).definition as { passThrough?: unknown };
  if (w.passThrough) kept.passThrough = w.passThrough;
  return { ...o, definition: kept };
}
/** An export's source (G4): a table or a saved query with its parameters, sort and filter, never SQL text. */
export const webExportSource = (v: unknown): ReturnType<typeof desktopExportSource> => { const s = desktopExportSource(v); if (s.ref.kind === 'sql') bad(); return s; };
export { exportSpec as webExportSpec };
/** The datasheet's page request, with the cap sourcePageRequest has (the desktop's pageRequest has none: its user owns the data). */
const webPageRequest = (v: unknown) => { const r = pageRequest(v); if (r.limit > MAX_PAGE_ROWS) bad(); return r; };
const att = (t: unknown, f: unknown, r: unknown) => [lookupName(t), lookupName(f), rowRef(r)];
export const attArgs = att;
/** A saved query, never SQL text (a query to run or save through). */
export const webQueryRef = (v: unknown): QueryRef => { const r = desktopQueryRef(v); if (r.kind === 'sql') throw new TypeError('bc:webRefused|sql'); return r; };

/** A browser's page request: the keys a multivalued column was read by are the desktop's (they are columns the query may not show): the browser gets the values only. */
const webSourcePage = (v: unknown): ReturnType<typeof sourcePageRequest> => {
  const { multiKeys, ...r } = sourcePageRequest(v);
  return multiKeys ? { ...r, multiJson: true } : r;
};

export const HANDLERS: Record<(typeof SERVED)[number], Handler> = {
  tablesList: async (l) => webTables((await l.call('listTables', [])) as TableSummary[]),
  tablesDesign: (l, a) => l.call('tableDesign', [lookupName(a[0])]),
  tablesTestRules: (l, a) => l.call('testRules', [lookupName(a[0])]),
  rowsCount: (l, a) => l.call('count', [lookupName(a[0]), fieldFilters(a[1])]),
  rowsPage: (l, a) => l.call('page', [lookupName(a[0]), { ...webPageRequest(a[1]), maxBytes: MAX_ANSWER_BYTES }]),
  rowsLookup: (l, a) => l.call('lookup', [lookupName(a[0]), lookupName(a[1])]),
  attList: (l, a) => l.call('attachmentList', att(a[0], a[1], a[2])),
  attPreview: (l, a) => l.call('attachmentPreview', [...att(a[0], a[1], a[2]), uint(a[3])]),
  attFaces: (l, a) => { const ids = rowRefs(a[2]); if (ids.length > 1000) throw new TypeError('bc:webRefused|tooMany'); return l.call('attachmentFaces', [lookupName(a[0]), lookupName(a[1]), ids, MAX_ANSWER_BYTES]); },
  relationsList: (l, a) => l.call('listRelations', [relationsListOptions(a[0])]),
  relationsLayout: (l) => l.call('relationsLayout', []),
  relationsCascadeChildren: (l, a) => l.call('cascadeChildren', [lookupName(a[0])]),
  objectsList: (l, a) => l.call('listObjects', [objectKindOrAll(a[0])]),
  objectsGet: async (l, a) => { const k = objectKind(a[0]); const o = (await l.call('getObject', [k, lookupName(a[1])])) as { definition: unknown }; return k === 'query' ? webQueryObject(o) : webObject(o); },
  sourcesDescribe: (l, a) => l.call('describeSource', [webSourceRef(a[0]), ...(a[1] === undefined ? [] : [queryParams(a[1])])]),
  sourcesPage: (l, a) => l.call('pageSource', [webSourceRef(a[0]), { ...webSourcePage(a[1]), maxBytes: MAX_ANSWER_BYTES }]),
  sourcesAutoLookup: (l, a) => l.call('autoLookup', autoLookupRequest(a[0], a[1])),
  chartsData: (l, a) => l.call('chartData', [chartDataRequest(a[0])]),
  domainRun: (l, a) => l.call('domain', [webDomainRequest(a[0])]),
  queriesCancel: (l) => l.call('interrupt', []),
  baseStartup: (l) => l.call('startup', []),
  baseSortOrder: (l) => l.call('sortOrder', []),
  baseNavOptions: (l) => l.call('navOptions', []),
  baseDataSequence: async (l) => opaqueSequence(await l.call('dataSequence', [])),
  baseTheme: (l) => l.call('baseTheme', []),
  resourcesList: (l) => l.call('listResources', []),
  resourcesGet: (l, a) => l.call('getResources', [resourceNamesArg(a[0])]), // embedded pictures only: a linked picture is a file of the server (refused)
};

/** Data entry (G3): the writes, after authorize.ts. What the browser may choose is its data: a record's values and its expected old values (the write conflict check). What it may
 *  not is how: a saved query only (never SQL text), and an action query runs with the server's options, never the browser's (a make-table replacing a table, failures skipped). */
export const ENTRY_HANDLERS: Record<(typeof ENTRY)[number], Handler> = {
  rowsInsert: async (l, a) => ownerLogKeys(await l.call('insert', [lookupName(a[0]), cells(a[1]), a[2] === true])),
  rowsUpdate: async (l, a) => ownerLogKeys(await l.call('update', [lookupName(a[0]), rowRef(a[1]), cells(a[2]), expectedValues(a[3]), a[4] === true])),
  rowsUpdateMany: async (l, a) => cleanUpdateMany(ownerLogKeys((await l.call('updateMany', [lookupName(a[0]), updateItems(a[1]), a[2] === true])) as UpdateManyAnswer)),   // Replace All: each record as rowsUpdate (authorize.ts and the key check see every one)
  rowsDelete: (l, a) => { const ids = rowRefs(a[1]); if (ids.length > 1000) throw new TypeError('bc:webRefused|tooMany'); return l.call('delete', [lookupName(a[0]), ids]); },
  sourcesSave: (l, a) => { const [r, q] = desktopSaveRequest(a[0], a[1]); webQueryRef(r); return l.call('saveSource', [r, q]); },
  queriesActionCount: (l, a) => l.call('actionCount', [webQueryRef(a[0]), queryParams(a[1])]),
  queriesRunAction: (l, a) => l.call('runAction', [webQueryRef(a[0]), queryParams(a[1]), { skipFailures: false, replaceTable: false }]),
  attRemove: (l, a) => l.call('attachmentRemove', [...att(a[0], a[1], a[2]), uint(a[3])]),
};
