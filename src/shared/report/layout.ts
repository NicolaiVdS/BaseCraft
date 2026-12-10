// Pagination d'un état (pur, déterministe, sans DOM) : tri et regroupement des lignes, suite des bandes, placement sur les
// pages (Garder ensemble, Répéter la section, Saut de page, coupe d'une bande plus haute que la place), en-tête et pied de
// page formatés à la fermeture de la page, deux passes quand un contrôle lit [Pages].
import type { SqlValue } from '../coerce';
import { ExprRuntimeError, type Value } from '../expr/ast';
import { compare, evaluate, fromStored } from '../expr/evaluate';
import { sameName } from '../field-types';
import { fontNamesIn, loadLocalFonts } from '../fonts';
import type { LocaleInfo } from '../locale-format';
import { createAccumulator, aggregateArgType } from '../expr/aggregate';
import { infoOf, num } from '../expr/library';
import { foldName } from '../field-types';
import { formatBand, readNamed, valueOf, type BandContext, type FormattedBand } from './band';
import { columnWidth, pageGeometry, VALUE_KINDS, type ControlSpec, type ReportIssue, type ReportSpec, type SectionSpec } from './model';
import { lineHeight } from './text';
import { rowField } from './totals';
import { ReportLoadError, type LaidOutBand, type LaidOutItem, type LaidOutPage, type LaidOutReport, type LayoutEnv, type LayoutOpts, type ReportData,
  type SubLayout, type SubreportSource } from './types';

/** Past this many pages the layout stops (tooManyPages): a definition gone wrong never fills the renderer's memory. */
export const MAX_PAGES = 10000;

/** A band to print: its section, its row (null for the report sections) and its total scope. */
interface Job { s: SectionSpec; row: number | null; scope: number[]; starts?: Span[] /* groups whose first band it is */; closes?: Span[] /* … last band */; alt?: boolean /* drawn on the section's Alternate Back Color */;
  /** The group a Running Sum over group restarts with: the enclosing group's span, null when none (the whole report). */ outer?: Span | null }
/** A group of one level: its bands are jobs[first..last]; `scope` is the one array every band of the group passes to formatBand. */
interface Span { level: number; first: number; last: number; firstDetail: number; scope: number[]; header?: Job; alt: boolean }
interface Page { number: number; bands: LaidOutBand[]; y: number; phTop: number | null /* null: not yet reserved (page 1) */; body: boolean;
  first: number | null; last: number | null /* rows of its first and last Detail */;
  col: number /* the column of the body block in use */; base: number /* the block's top (under the Page Header) */; bottom: number /* the lowest bottom of the block so far */ }

/** Awaits `env.tick` after 50 ms of work (a timer costs up to 15 ms on Windows: every 200 calls made 200,000 rows wait
 *  minutes); throws an AbortError once `env.signal` is aborted. */
function heartbeat(env: LayoutEnv): () => Promise<void> {
  let last = Date.now();
  return async () => {
    if (Date.now() - last >= 50) { await env.tick?.(); last = Date.now(); }
    if (env.signal?.aborted) throw Object.assign(new Error('Report layout aborted'), { name: 'AbortError' });
  };
}

/** Group key order: Null first, then `compare` in the region (case ignored); two values it cannot compare order by type. */
function keyCompare(a: Value, b: Value, info: LocaleInfo): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? -1 : 1;
  try { return compare(a, b, info) ?? 0; } catch (e) {
    if (!(e instanceof ExprRuntimeError)) throw e;
    return a.t < b.t ? -1 : a.t > b.t ? 1 : 0;
  }
}

/**
 * The report order of the rows, and for each position in it the key of each grouping level: `keys[i][L]` belongs to row
 * `order[i]`. A key is a field or an expression evaluated on the row; an error gives Null. The sort is stable, level by
 * level, with `compare` in the region: Null first ascending and last descending, ties in source order.
 */
export async function sortAndGroup(spec: ReportSpec, data: ReportData, env: LayoutEnv): Promise<{ order: number[]; keys: Value[][] }> {
  const info = infoOf(env.locale), beat = heartbeat(env), byRow: Value[][] = [];
  for (const row of data.rows) {
    await beat();
    const field = rowField(data.fields, row);
    const keys: Value[] = [];
    for (const { key } of spec.grouping) {
      try { keys.push(key.kind === 'field' ? field(key.name) : key.kind === 'expr' ? await evaluate(key.expr, { now: () => env.now(), locale: env.locale, lang: env.lang, field, ...(env.callUser ? { callUser: env.callUser } : {}) }) : null); }
      catch (e) { if (!(e instanceof ExprRuntimeError)) throw e; keys.push(null); }
    }
    byRow.push(keys);
  }
  // Order By sorts inside the groups (after the grouping levels), as Access
  const extra = spec.orderBy.flatMap((o) => { const j = data.fields.findIndex((f) => sameName(f.name, o.field)); return j < 0 ? [] : [{ j, desc: o.desc, f: data.fields[j]! }]; });
  const stored = extra.length ? data.rows.map((row) => extra.map((e) => fromStored(e.f, row[e.j] ?? null))) : [];
  const order = data.rows.map((_, i) => i).sort((x, y) => {
    for (const [L, level] of spec.grouping.entries()) {
      const c = keyCompare(byRow[x]![L] ?? null, byRow[y]![L] ?? null, info);
      if (c !== 0) return level.order === 'desc' ? -c : c;
    }
    for (const [k, e] of extra.entries()) { const c = keyCompare(stored[x]![k]!, stored[y]![k]!, info); if (c !== 0) return e.desc ? -c : c; }
    return x - y;
  });
  return { order, keys: order.map((i) => byRow[i]!) };
}

/**
 * The bands in print order: Report Header; for each row, the headers of the groups it starts (outermost first), its Detail,
 * the footers of the groups it ends (innermost first); Report Footer. A group of level L starts when key L or an outer key
 * changes (`compare` = 0 is equal); a level with neither header nor footer only sorts. A group's bands share one scope
 * array, the Detail its innermost group's, the report sections `order`: formatBand then computes each total once.
 * Alternate Back Color, as Access prints it (measured on reports printed to PDF): a group's header and footer take it every
 * other group of their level, counted from the start of the group around them; the Detail every other row, counted from the
 * start of its innermost group (a level that only sorts restarts nothing).
 */
function bandSequence(spec: ReportSpec, order: number[], keys: Value[][], info: LocaleInfo): { jobs: Job[]; scopesAt: number[][][] } {
  const n = order.length, levels = spec.grouping.length;
  // the outermost level whose key changes at position i (levels when none does)
  const brk = order.map((_, i) => {
    let L = 0;
    if (i > 0) while (L < levels && keyCompare(keys[i - 1]![L] ?? null, keys[i]![L] ?? null, info) === 0) L++;
    return L;
  });
  const grouped = spec.grouping.flatMap((_, L) => (spec.groupHeaders[L] || spec.groupFooters[L] ? [L] : [])), inner = [...grouped].reverse();
  const jobs: Job[] = [], spans: Span[] = [], open: Span[] = [];
  const scopesAt: number[][][] = spec.grouping.map(() => []);   // per level, per position in the report order: the scope of the group around it
  const outerOf = (L: number): Span | null => { const k = grouped.indexOf(L); return k > 0 ? open[grouped[k - 1]!] ?? null : null; };
  const begun: number[] = []; let rows = 0;   // per level: the groups begun in the group around it; the Details of the innermost group
  if (spec.reportHeader) jobs.push({ s: spec.reportHeader, row: order[0] ?? null, scope: order, outer: null });   // its fields read the first record (Access)
  for (let i = 0; i < n; i++) {
    for (const L of grouped) {
      if (brk[i]! > L) continue;
      let end = i + 1;
      while (end < n && brk[end]! > L) end++;
      const sp: Span = { level: L, first: jobs.length, last: -1, firstDetail: -1, scope: order.slice(i, end), alt: (begun[L] = (begun[L] ?? 0) + 1) % 2 === 0 };
      for (const M of grouped) if (M > L) begun[M] = 0;
      rows = 0;
      spans.push(open[L] = sp);
      for (let q = i; q < end; q++) scopesAt[L]![q] = sp.scope;
      const h = spec.groupHeaders[L];
      if (h) jobs.push(sp.header = { s: h, row: order[i]!, scope: sp.scope, alt: sp.alt, outer: outerOf(L) });
    }
    if (spec.detail) {
      for (const L of grouped) if (open[L]!.firstDetail < 0) open[L]!.firstDetail = jobs.length;
      jobs.push({ s: spec.detail, row: order[i]!, scope: grouped.length > 0 ? open[grouped.at(-1)!]!.scope : order, alt: rows++ % 2 === 1, outer: grouped.length > 0 ? open[grouped.at(-1)!]! : null });
    }
    for (const L of inner) {
      if (i + 1 < n && brk[i + 1]! > L) continue;
      const f = spec.groupFooters[L];
      if (f) jobs.push({ s: f, row: order[i]!, scope: open[L]!.scope, alt: open[L]!.alt, outer: outerOf(L) });
      open[L]!.last = jobs.length - 1;
    }
  }
  if (spec.reportFooter) jobs.push({ s: spec.reportFooter, row: order.at(-1) ?? null, scope: order, outer: null });   // its fields read the last record (Access)
  for (const sp of spans) if (sp.last >= sp.first) { (jobs[sp.first]!.starts ??= []).push(sp); (jobs[sp.last]!.closes ??= []).push(sp); }
  return { jobs, scopesAt };
}

/** The items of band part [from, to), moved up by `from`: those that overlap it (the renderer clips them to the band), a
 *  text keeping only the lines that start in it. */
function slice(items: LaidOutItem[], from: number, to: number): LaidOutItem[] {
  const hit = (top: number, bottom: number) => top < to && (bottom > from || top >= from);
  return items.flatMap((i): LaidOutItem[] => {
    if (i.kind === 'line') return hit(Math.min(i.y1, i.y2), Math.max(i.y1, i.y2)) ? [{ ...i, y1: i.y1 - from, y2: i.y2 - from }] : [];
    if (!hit(i.top, i.top + i.height)) return [];
    if (i.kind !== 'text') return [{ ...i, top: i.top - from }];
    const inner = i.top + (i.border?.width ?? 0);
    return [{ ...i, top: i.top - from, lines: i.lines.filter((l) => inner + l.y >= from && inner + l.y < to) }];
  });
}

/** `cut`, moved up to the top of any text line it would go through, but never to `from` or above: the line moves whole. */
function lineSafe(items: LaidOutItem[], from: number, cut: number): number {
  for (let moved = true; moved;) {
    moved = false;
    for (const i of items) {
      if (i.kind !== 'text') continue;
      const inner = i.top + (i.border?.width ?? 0), lh = lineHeight(i.font);
      for (const l of i.lines) {
        const y = inner + l.y;
        if (y > from && y < cut && cut < y + lh) { cut = y; moved = true; }
      }
    }
  }
  return cut;
}

/** A section whose band has the same height, cut points and page breaks whatever the row: no Can Grow or Can Shrink, and
 *  room for one line of text at most in each text control (two lines would make a cut point between them). */
const fixedShape = (s: SectionSpec) => !s.canGrow && !s.canShrink && s.controls.every((c) => !c.canGrow && !c.canShrink && !c.sub?.source
  && (!['label', 'textBox', 'comboBox'].includes(c.kind) || c.height - 2 * (c.border?.width ?? 0) < 2 * lineHeight(c.font)));

const issueKey = (i: ReportIssue) => JSON.stringify([i.code, i.control, i.detail]);

/** Nested reports at most (the report itself counted), as Access's subforms. */
export const MAX_SUBREPORT_DEPTH = 7;
/** Link values as one key: text compares without case (Access); null when one is Null (a Null link shows no record). */
const linkKey = (vs: SqlValue[]): string | null =>
  vs.some((v) => v === null) ? null : vs.map((v) => (typeof v === 'string' ? `s${v.toLowerCase()}` : `n${v}`)).join('\u0000');

/**
 * `ctx.sub` of formatBand: the subreport of control `c` for one row of `data`. Its Source Object is read once (env.subreport),
 * its rows indexed by their Link Child Fields; each master row lays out its own rows in one flow, without Page Header or
 * Footer (Access prints neither in a subreport), without events. A layout is kept per control and link value: a band
 * formatted again (two passes, Keep Together) costs nothing. A subreport that cannot be shown is an issue and an empty frame.
 * ponytail: [Page] and [Pages] read 1 inside a subreport, and its source's parameters are not asked (subreportMissing).
 */
function subreports(data: ReportData, env: LayoutEnv, parentOf: (name: string, row: number | null) => Promise<Value>): (c: ControlSpec, row: number | null) => Promise<SubLayout | null> {
  type Ready = { src: SubreportSource; masters: number[]; index: Map<string, number[]> | null };
  const ready = new Map<ControlSpec, Promise<Ready | ReportIssue['code']>>(), laid = new Map<ControlSpec, Map<string | null, Promise<SubLayout>>>();
  const path = env.subPath ?? [];
  const { hooks: _hooks, onPage: _onPage, ...rest } = env;
  const prepare = async (sub: NonNullable<ControlSpec['sub']>): Promise<Ready | ReportIssue['code']> => {
    if (path.length >= MAX_SUBREPORT_DEPTH || path.some((n) => sameName(n, sub.source))) return 'subreportRecursive';
    const src = await env.subreport!(sub.source, env.signal);
    if (!src) return 'subreportMissing';
    const col = (fields: ReportData['fields'], n: string) => fields.findIndex((f) => sameName(f.name, n));
    const masters = sub.master.map((n) => col(data.fields, n)), children = sub.child.map((n) => col(src.data.fields, n));
    if (masters.length !== children.length || masters.includes(-1) || children.includes(-1)) return 'subreportBadLink';
    if (!masters.length) return { src, masters, index: null };
    const index = new Map<string, number[]>();
    for (const [i, r] of src.data.rows.entries()) {
      const k = linkKey(children.map((x) => r[x] ?? null));
      if (k !== null) { const list = index.get(k); if (list) list.push(i); else index.set(k, [i]); }
    }
    return { src, masters, index };
  };
  const layout = async (c: ControlSpec, r: Ready, key: string | null, master: number | null, values: SqlValue[] | null): Promise<SubLayout> => {
    const { data: all } = r.src;
    // its charts draw the records of this master record (the same link as its rows), read now: one chart per group
    const spec = r.src.withCharts ? await r.src.withCharts({ master: c.sub!.master, child: c.sub!.child, values }) : r.src.spec;
    const rows = r.index ? (key === null ? [] : (r.index.get(key) ?? []).map((i) => all.rows[i]!)) : all.rows;
    const { pageHeader: _ph, pageFooter: _pf, ...body } = spec;
    const report = await layoutReport(body, { fields: all.fields, rows }, { ...rest, subPath: [...path, c.sub!.source], parent: (n) => parentOf(n, master) }, { flow: true });
    const g = pageGeometry(spec.page), items: LaidOutItem[] = [];
    let height = 0;
    for (const b of report.pages[0]?.bands ?? []) {
      const dx = b.left - g.bodyLeft, dy = b.top - g.bodyTop;
      height = Math.max(height, dy + b.height);
      // nameless: Layout view picks the subreport's control (its frame), never something inside it
      if (b.back && b.height > 0) items.push({ kind: 'rect', name: '', left: dx, top: dy, width: Math.min(b.width, Math.max(0, c.width - 2 * (c.border?.width ?? 0) - dx)), height: b.height, border: null, back: b.back });
      for (const i of b.items) items.push(i.kind === 'line' ? { ...i, name: '', x1: i.x1 + dx, x2: i.x2 + dx, y1: i.y1 + dy, y2: i.y2 + dy } : { ...i, name: '', left: i.left + dx, top: i.top + dy });
    }
    return { height, items, issues: report.issues.filter((i) => i.code !== 'widthExceedsPage'), ...(report.values ? { values: report.values } : {}) };
  };
  return async (c, row) => {
    if (!c.sub?.source || !env.subreport) return null;
    let p = ready.get(c);
    if (!p) ready.set(c, p = prepare(c.sub));
    const r = await p;
    if (typeof r === 'string') return { height: 0, items: [], issues: [{ code: r, control: c.name, detail: c.sub.source }] };
    const key = r.index ? (row === null ? null : linkKey(r.masters.map((x) => data.rows[row]![x] ?? null))) : '';
    let byKey = laid.get(c);
    if (!byKey) laid.set(c, byKey = new Map());
    let l = byKey.get(key);
    if (!l) byKey.set(key, l = layout(c, r, key, row, r.index && row !== null ? r.masters.map((x) => data.rows[row]![x] ?? null) : null));
    return l;
  };
}
/**
 * What lets an expression name a control of the report (Access): `refs` finds a control by name and the context of its section as
 * seen from the reading band (the report's header and footer read the first and last record and the whole report, a group's
 * header and footer the group around the reading band's record, the Detail that record), and the Running Sums and Hide Duplicates
 * of every text box, prepared once in print order (a band formatted twice, Keep Together or two passes, reads the same values).
 * A Running Sum counts every record, printed or not (Visible No, a cancelled section). `prepare` costs nothing without them.
 */
function controlLinks(spec: ReportSpec, all: (SectionSpec | undefined)[], order: number[], jobs: Job[], scopesAt: number[][][], data: ReportData, env: LayoutEnv,
  sub: BandContext['sub']): { shared: Pick<BandContext, 'sub' | 'refs' | 'running' | 'duplicate' | 'subValue'>; prepare(): Promise<void>; parent(name: string, row: number | null): Promise<Value> } {
  const sectionOf = new Map<ControlSpec, SectionSpec>(), byName = new Map<string, ControlSpec>();
  for (const s of all) for (const c of s?.controls ?? []) { sectionOf.set(c, s!); if (c.name && VALUE_KINDS.includes(c.kind) && !byName.has(foldName(c.name))) byName.set(foldName(c.name), c); }
  const posOf = new Map<number, number>(order.map((r, i) => [r, i]));
  const inner = spec.grouping.findLastIndex((_, L) => !!(spec.groupHeaders[L] || spec.groupFooters[L]));
  const refs: BandContext['refs'] = (name, from) => {
    const c = byName.get(foldName(name));
    if (!c) return undefined;
    const s = sectionOf.get(c)!, pos = from.row === null ? -1 : posOf.get(from.row) ?? -1;
    const at = (row: number | null, scope: number[]): { c: ControlSpec; ctx: BandContext } => ({ c, ctx: { ...from, row, scope } });
    switch (s.kind) {
      case 'pageHeader': case 'pageFooter': return 'page';
      case 'reportHeader': return at(order[0] ?? null, order);
      case 'reportFooter': return at(order.at(-1) ?? null, order);
      case 'detail': return at(from.row, pos >= 0 && inner >= 0 ? scopesAt[inner]![pos] ?? order : order);
      default: {
        const scope = pos >= 0 ? scopesAt[s.groupLevel!]?.[pos] ?? order : order;
        return at(s.kind === 'groupHeader' ? scope[0] ?? null : scope.at(-1) ?? null, scope);
      }
    }
  };
  const running = new Map<ControlSpec, Map<unknown, Value>>(), dups = new Map<ControlSpec, Set<unknown>>();
  const keyOf = (c: ControlSpec, at: BandContext) => (sectionOf.get(c)?.kind === 'detail' ? at.row : at.scope);
  const subs = all.flatMap((x) => x?.controls ?? []).filter((c) => c.kind === 'subform');
  const subValue: BandContext['subValue'] = async (name, ctl, row) => {
    const c = subs.find((x) => sameName(x.name, name));
    return c && sub ? (await sub(c, row))?.values?.[foldName(ctl)] : undefined;
  };
  const parent = (name: string, row: number | null) => {
    const pos = row === null ? -1 : posOf.get(row) ?? -1;
    return readNamed(name, data, { row, scope: pos >= 0 && inner >= 0 ? scopesAt[inner]![pos] ?? order : order, page: 1, pages: null, formatCount: 1, sub, refs, subValue }, env);
  };
  const shared = { sub, refs, subValue,
    running: (c: ControlSpec, at: BandContext) => running.get(c)?.get(keyOf(c, at)),
    duplicate: (c: ControlSpec, at: BandContext) => dups.get(c)?.has(keyOf(c, at)) ?? false };
  const prepare = async () => {
    if (!all.some((s) => s?.controls.some((c) => c.runningSum || c.hideDuplicates))) return;
    const beat = heartbeat(env), find = (n: string) => data.fields.find((f) => sameName(f.name, n));
    const state = new Map<ControlSpec, { acc: ReturnType<typeof createAccumulator>; outer: Span | null | undefined; last?: Value; lastScope?: number[] }>();
    for (const job of jobs) {
      const marked = job.s.controls.filter((c) => (c.runningSum || c.hideDuplicates) && c.source.kind !== 'none');
      if (!marked.length) continue;
      await beat();
      const ctx: BandContext = { row: job.row, scope: job.scope, page: 1, pages: null, formatCount: 1, sub, refs };
      for (const c of marked) {
        const src = c.source as Exclude<ControlSpec['source'], { kind: 'none' }>;
        let v = await valueOf(src, data, ctx, env, [c]);
        let st = state.get(c);
        if (typeof v === 'string') v = null;   // an unreadable value adds nothing
        if (c.runningSum) {
          if (!st) {
            let type: Parameters<typeof createAccumulator>[1] = null, props: Parameters<typeof createAccumulator>[2];
            try { ({ type, props } = aggregateArgType(src.kind === 'field' ? { k: 'id', name: src.name } : src.kind === 'expr' ? src.expr : { k: 'null' }, find)); } catch { /* untyped: a floating-point sum */ }
            state.set(c, st = { acc: createAccumulator('Sum', type, props, infoOf(env.locale)), outer: undefined });
          }
          if (c.runningSum === 'overGroup' && st.outer !== job.outer) st.acc = createAccumulator('Sum', null, undefined, infoOf(env.locale));
          st.outer = job.outer;
          try { st.acc.add(v); } catch (e) { if (!(e instanceof ExprRuntimeError)) throw e; }
          v = st.acc.result() ?? num(0);   // Null adds nothing, and a sum of nothing is 0 (Access)
          let m = running.get(c);
          if (!m) running.set(c, m = new Map());
          m.set(sectionOf.get(c)!.kind === 'detail' ? job.row : job.scope, v);
        }
        if (c.hideDuplicates) {
          st ??= { acc: createAccumulator('Sum', null, undefined, infoOf(env.locale)), outer: undefined };
          state.set(c, st);
          if (st.last !== undefined && st.lastScope === job.scope && sameValue(st.last, v)) { let d = dups.get(c); if (!d) dups.set(c, d = new Set()); d.add(sectionOf.get(c)!.kind === 'detail' ? job.row : job.scope); }
          st.last = v; st.lastScope = job.scope;   // a new group (a header or footer is one of its own) prints it again, a new page does not
        }
      }
    }
  };
  return { shared, prepare, parent };
}
/** Two values print the same (text compared as written). */
const sameValue = (a: Value, b: Value): boolean => a === b || (a !== null && b !== null && a.t === b.t && (a.t === 'empty' || a.v === (b as typeof a & { v: unknown }).v));

const uses = (s: SectionSpec | undefined, k: 'usesPage' | 'usesPages') => !!s?.controls.some((c) => c.source.kind === 'expr' && c.source[k]);

/**
 * Lays the report out on pages, in twips from the page's top left corner. One pass, or two when a control reads [Pages]
 * (pass 1 counts the pages, pass 2 prints "of N"; a third, the last, when widening text changed the count). Every band
 * goes through `formatBand` (which calls `onFormat`), every placed band part through `onPrint`; `env.tick` is awaited
 * after 50 ms of work and `env.signal` stops the layout with an AbortError. `env.onPage` sees the pages of a pass whose
 * count is known as they close (Print Preview shows page 1 long before the last). `opts.flow`: one unbounded page (LayoutOpts).
 */
export async function layoutReport(spec: ReportSpec, data: ReportData, env: LayoutEnv, opts?: LayoutOpts): Promise<LaidOutReport> {
  await loadLocalFonts([...fontNamesIn(spec)]);   // the installed fonts the report names: their own metrics, before the first line is measured
  const flow = !!opts?.flow;
  // Column Size > Height: each Detail cell of a multi-column layout is that tall (it neither grows nor shrinks)
  if (!flow && spec.columns.count > 1 && spec.columns.height && spec.detail) spec = { ...spec, detail: { ...spec.detail, height: spec.columns.height, canGrow: false, canShrink: false } };
  const { order, keys } = await sortAndGroup(spec, data, env);
  const { jobs, scopesAt } = bandSequence(spec, order, keys, infoOf(env.locale));
  const g = pageGeometry(spec.page), width = Math.min(spec.width, g.printableWidth);
  // the Page Header and Page Footer never grow: their design height is reserved on every page
  const reserved = (s?: SectionSpec) => (s?.visible ? s.height : 0);
  const phH = reserved(spec.pageHeader), pfH = reserved(spec.pageFooter);
  const usable = g.printableHeight - phH - pfH, limit = flow ? Infinity : g.bodyTop + g.printableHeight - pfH;   // flow: nothing ever moves to a next page
  // columns (Page Setup > Columns): flow is one page, one column; a column band is `colW` wide, `colX(c)` from the left
  const cols = flow ? 1 : spec.columns.count, across = cols > 1 && spec.columns.across, gap = spec.columns.spacing;
  const rowGap = cols > 1 ? spec.columns.rowSpacing ?? 0 : 0;   // Row Spacing: under each Detail (Down) or each row (Across)
  const colW = cols > 1 && spec.columns.width ? Math.min(spec.columns.width, width) : columnWidth(width, cols, gap), colX = (c: number) => g.bodyLeft + c * (colW + gap);
  /** The bands across the whole width: the report's and the page's header and footer, and the groups in Across, then Down. */
  const fullWidth = (s: SectionSpec) => s.kind === 'reportHeader' || s.kind === 'reportFooter' || s.kind === 'pageHeader' || s.kind === 'pageFooter'
    || (across && (s.kind === 'groupHeader' || s.kind === 'groupFooter'));

  const all = [spec.reportHeader, spec.pageHeader, ...spec.groupHeaders, spec.detail, ...spec.groupFooters, spec.pageFooter, spec.reportFooter];
  const printed: Record<string, Value> = Object.create(null);   // the last value of each control: a subreport's [Sub]![x]
  const readsPages = all.some((s) => uses(s, 'usesPages'));
  let parentOf: (name: string, row: number | null) => Promise<Value> = () => Promise.resolve(null);   // set below
  const sub = subreports(data, env, (n, row) => parentOf(n, row));
  const { shared, prepare, parent } = controlLinks(spec, all, order, jobs, scopesAt, data, env, sub);
  parentOf = parent;
  await prepare();
  /** `shown`: a pass whose page count is known (the only one, or one after the count): its pages go to `env.onPage`. */
  const pass = async (total: number | null, shown: boolean): Promise<{ pages: LaidOutPage[]; issues: Map<string, ReportIssue>; end: number /* the y under the last band */ }> => {
    const beat = heartbeat(env), issues = new Map<string, ReportIssue>(), times = new Map<Job, number>();
    const pages: LaidOutPage[] = [], active: (Span | undefined)[] = [];   // per level: the group whose header is placed and footer not yet
    const fresh = (number: number): Page => ({ number, bands: [], y: g.bodyTop, phTop: null, body: false, first: null, last: null, col: 0, base: g.bodyTop, bottom: g.bodyTop });
    let pg = fresh(1), after = false, cellAfter = false;
    // the pass that only counts the pages (its pages are never shown): a band of a fixed shape is formatted once per section
    // (pass 2 lays out again if the count were wrong); never with event hooks, which may change anything
    const counting = total === null && readsPages && !env.hooks?.onFormat && !env.hooks?.onPrint, once = new Map<SectionSpec, FormattedBand | null>();

    const format = async (job: Job, repeat = false): Promise<FormattedBand | null> => {
      await beat();
      if (counting && fixedShape(job.s)) {
        if (!once.has(job.s)) once.set(job.s, await formatBand(job.s, data, { row: job.row, scope: job.scope, page: pg.number, pages: null, formatCount: 1, ...shared }, env));
        return once.get(job.s)!;
      }
      const formatCount = (times.get(job) ?? 0) + 1;
      times.set(job, formatCount);
      const f = await formatBand(job.s, data, { row: job.row, scope: job.scope, page: pg.number, pages: total, formatCount, ...shared, ...(formatCount > 1 && !repeat ? { retreat: true } : {}) }, env);
      for (const i of f?.issues ?? []) issues.set(issueKey(i), i);
      if (f) for (const [k, v] of Object.entries(f.event.values)) printed[foldName(k)] = v;
      return f;
    };
    const remaining = () => (flow ? Infinity : limit + (noFooter(pg.number) ? pfH : 0)) - pg.y - (pg.phTop === null ? (noHeader(pg.number) ? 0 : phH) : 0);
    // Page Header "not with report header": page 1, where the report header prints, has none (nothing is reserved for it)
    const noHeader = (n: number) => n === 1 && !!spec.reportHeader?.visible && (spec.pageHeaderMode === 'notWithReportHeader' || spec.pageHeaderMode === 'notWithBoth');
    /** Page Footer "not with report header": page 1 prints none, and its space is the body's (known before the page is laid out). */
    const noFooter = (n: number) => n === 1 && !!spec.reportHeader?.visible && (spec.pageFooterMode === 'notWithReportHeader' || spec.pageFooterMode === 'notWithBoth');
    const reservePH = () => { if (pg.phTop === null) { pg.phTop = pg.y; pg.y += noHeader(pg.number) ? 0 : phH; pg.base = pg.bottom = pg.y; } };
    /** Columns: a full-width band starts below everything placed so far; the block is one column again. */
    const syncBlock = () => { pg.base = pg.bottom = pg.y = Math.max(pg.y, pg.bottom); pg.col = 0; };
    /** Down, then Across: the column is full; the next one starts at the block's top. */
    const nextColumn = () => { pg.bottom = Math.max(pg.bottom, pg.y); pg.col++; pg.y = pg.base; };
    /** Across, then Down: a record is placed; the next one goes to the next column, or under the row when the row is full. */
    const acrossNext = () => {
      pg.bottom = Math.max(pg.bottom, pg.y);
      if (pg.col < cols - 1) { pg.col++; pg.y = pg.base; } else { pg.base = pg.y = pg.bottom + rowGap; pg.col = 0; }
    };
    /** Part [from, to) of `f` at `top`: `onPrint` sees it on this page, and a cancel leaves its space empty. */
    const band = async (f: FormattedBand, job: Job, top: number, from: number, to: number, flag?: 'repeated' | 'continued'): Promise<LaidOutBand> => {
      const whole = fullWidth(job.s);
      const b: LaidOutBand = { section: job.s.kind, ...(job.s.groupLevel === undefined ? {} : { groupLevel: job.s.groupLevel }), top, left: whole ? g.bodyLeft : colX(pg.col), width: whole ? width : colW,
        height: to - from, back: (job.alt && job.s.altBack) || job.s.back, ...(flag === 'repeated' ? { repeated: true as const } : flag === 'continued' ? { continued: true as const } : {}),
        items: from === 0 && to >= f.height ? f.items : slice(f.items, from, to) };
      f.event.page = pg.number; f.event.cancel = false;
      await env.hooks?.onPrint?.(f.event);
      if (f.event.cancel) b.items = [];
      return b;
    };
    /** A body band part at the cursor; a repeated header leaves the page empty. */
    const put = async (f: FormattedBand, job: Job, from: number, to: number, flag?: 'repeated' | 'continued') => {
      pg.bands.push(await band(f, job, pg.y, from, to, flag));
      pg.y += to - from;
      if (flag !== 'repeated') pg.body = true;
      if (job.s.kind === 'detail') { pg.first ??= job.row; pg.last = job.row; }
    };
    /** Page Header (row: the page's first Detail) and Page Footer (its last), formatted now that the page is complete. */
    const close = async () => {
      reservePH();
      const withHeader = pg.bands.some((b) => b.section === 'reportHeader'), withFooter = pg.bands.some((b) => b.section === 'reportFooter');
      /** Page Header / Page Footer "not with report header / footer": the page that holds that section prints no such band. */
      const skipped = (mode: ReportSpec['pageHeaderMode']) => (withHeader && (mode === 'notWithReportHeader' || mode === 'notWithBoth')) || (withFooter && (mode === 'notWithReportFooter' || mode === 'notWithBoth'));
      for (const [s, top, row, h] of [[spec.pageHeader, pg.phTop!, pg.first, phH], [spec.pageFooter, flow ? pg.y : limit, pg.last, pfH]] as const) {
        if (!s || (!flow && skipped(s === spec.pageHeader ? spec.pageHeaderMode : spec.pageFooterMode))) continue;
        const job: Job = { s, row, scope: order }, f = await format(job);
        if (f) pg.bands.push(await band(f, job, top, 0, h));
      }
      if (shown) await env.hooks?.onPage?.(pg.number);   // once per page: not in the pass that only counts them
      pages.push({ number: pg.number, bands: pg.bands.sort((a, b) => a.top - b.top) });
      if (shown) env.onPage?.(pages);
    };
    /** Closes the page and opens the next: Page Header, then the open groups' Repeat Section headers, outermost first. */
    const repeatHeaders = async () => {
      for (const sp of active) {
        if (!sp?.header?.s.repeatSection) continue;
        const f = await format(sp.header, true);
        if (f && f.height <= remaining()) await put(f, sp.header, 0, f.height, 'repeated');
      }
    };
    const newPage = async () => {
      await beat();
      if (pages.length + 1 >= MAX_PAGES) throw new ReportLoadError('tooManyPages');
      await close();
      pg = fresh(pages.length + 1);
      reservePH();
      await repeatHeaders();
    };
    /** No room for the band at the cursor: the next column of the block (a column band, Down, then Across), else a new page. */
    const breakFlow = async (whole: boolean) => {
      if (!whole && !across && pg.col < cols - 1) { nextColumn(); await repeatHeaders(); return; }
      await newPage();
    };
    /** Moves a band not yet placed to a new page, formatted again there when it reads [Page] (null: it no longer prints). */
    const moveOn = async (job: Job, f: FormattedBand, page: boolean) => { await (page ? newPage() : breakFlow(fullWidth(job.s))); return uses(job.s, 'usesPage') ? format(job) : f; };
    /** Places `f` at the cursor: whole, else on a new page (Keep Together, page break at its top), else cut page after page. */
    const place = async (job: Job, f: FormattedBand) => {
      let from = 0, keep = job.s.keepTogether, top = f.breaks.some((p) => p <= 0), flag: 'continued' | undefined;
      for (;;) {
        await beat();   // a band cut over many pages (a long memo) still yields and can be aborted
        const end = Math.min(f.height, ...f.breaks.filter((p) => p > from)), room = remaining();
        const fits = end - from <= room || end === from;
        if (from === 0 && pg.body && (top || (!fits && keep && end <= usable))) {
          const byPage = top;
          top = keep = false;
          const again = await moveOn(job, f, byPage);
          if (!again) return;
          f = again; continue;
        }
        if (fits) {
          await put(f, job, from, end, flag);
          if ((from = end) >= f.height) return;
          await newPage(); flag = 'continued';   // a page break control
          continue;
        }
        let cut = f.cuts.filter((c) => c > from && c <= from + room).at(-1);
        if (cut === undefined) {
          if (pg.body) { const again = await moveOn(job, f, false); if (!again) return; f = again; continue; }   // from is 0: a cut part opens a page
          // an empty page: cut at its bottom, never through a line of text, always at least one twip further
          cut = room > 0 ? lineSafe(f.items, from, from + room) : end;
        }
        await put(f, job, from, cut, flag);
        from = cut; flag = 'continued';
        await breakFlow(fullWidth(job.s));
      }
    };
    /** Group Keep Together, before the group's first band: if the group (or its header and first Detail, when the group is
     *  taller than a page) does not fit what is left but fits an empty page, the group starts a new page. */
    const keepGroup = async (sp: Span) => {
      const mode = spec.grouping[sp.level]!.keepTogether;
      if (mode === 'no' || !pg.body) return;
      const room = remaining();
      const height = async (last: number) => {   // stops as soon as it is taller than a page
        let h = 0;
        for (let k = sp.first; k <= last && h <= usable; k++) h += (await format(jobs[k]!))?.height ?? 0;
        return h;
      };
      let h = mode === 'wholeGroup' ? await height(sp.last) : Infinity;
      if (h > usable) h = await height(sp.firstDetail >= 0 ? sp.firstDetail : sp.last);
      if (h > room && h <= usable) await (spec.groupKeep === 'perPage' ? newPage() : breakFlow(across));
    };

    for (const job of jobs) {
      if (job.s.kind !== 'reportHeader') reservePH();   // page 1: the Report Header comes before the Page Header
      if (!flow) for (const sp of job.starts ?? []) await keepGroup(sp);
      // a band that does not print neither opens a page nor uses up a pending break
      const force = flow ? undefined : job.s.forceNewPage;
      let f = await format(job);
      if (f && flow) f = { ...f, breaks: [] };   // a page break control breaks nothing
      if (f && (after || force === 'before' || force === 'beforeAndAfter') && pg.body) f = await moveOn(job, f, true);
      // New Row Or Col (several columns): the next column (Down), or the next row (Across), before and / or after the section
      const cell = flow || cols < 2 || fullWidth(job.s) ? 'none' : job.s.newRowOrCol;
      if (f && (cellAfter || cell === 'before' || cell === 'beforeAndAfter') && (across ? pg.col > 0 : pg.y > pg.base)) {
        if (across) { pg.col = cols - 1; acrossNext(); } else await breakFlow(false);
        if (uses(job.s, 'usesPage')) f = await format(job) ?? f;
      }
      cellAfter = false;
      if (f) {
        const { height } = f;
        const whole = cols > 1 && fullWidth(job.s);
        if (whole) syncBlock();
        await place(job, f);
        if (whole) syncBlock();   // the block starts under the band just placed
        if (across && job.s.kind === 'detail') acrossNext();
        else if (job.s.kind === 'detail') pg.y += rowGap;
        after = force === 'after' || force === 'beforeAndAfter' || f.breaks.some((p) => p >= height);
        cellAfter = cell === 'after' || cell === 'beforeAndAfter';
      }
      for (const sp of job.starts ?? []) if (sp.header === job) active[sp.level] = sp;
      for (const sp of job.closes ?? []) active[sp.level] = undefined;
    }
    await close();
    return { pages, issues, end: pg.y + pfH };
  };

  let r = await pass(flow ? 1 : null, flow || !readsPages);
  if (readsPages && !flow) {
    const first = r.pages.length;
    r = await pass(first, true);
    if (r.pages.length !== first) r = await pass(r.pages.length, true);   // only widening text changes the count: this pass is the last
  }
  const issues = new Map(spec.issues.map((i) => [issueKey(i), i]));
  for (const [k, i] of r.issues) if (!issues.has(k)) issues.set(k, i);
  return { ...(spec.background ? { background: spec.background } : {}), width: g.width, height: flow ? r.end : g.height, pages: r.pages, issues: [...issues.values()], ...(flow ? { values: printed } : {}) };
}
