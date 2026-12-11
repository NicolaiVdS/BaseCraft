// A query over a server table (PostgreSQL, SQL Server, ODBC) and another source, or one its server cannot plan (batch 20, decision 2): the rows the query needs from the
// server table are read first, through its connector, into a temp table of the front-end; the query then runs there as any
// local one. Only the columns it uses come; the criteria of its WHERE that name that table alone go to the server (the
// connector compiles them: the same trees as a one-source query); a table the count says is larger than LIMITS.pull is refused,
// never read whole without need. Values come in the stored form the read layer gives a server table, so a date, a decimal, a
// Yes/No compares as in a local query.
import type { DatabaseSync } from 'node:sqlite';
import type { SqlValue } from '../../shared/coerce';
import type { Expr } from '../../shared/expr/ast';
import { quoteIdent } from '../../shared/field-types';
import type { FromItem, SelectQuery } from '../../shared/query/ast';
import { bindQuery, children, Materialized, QueryBindError, sourcesOf, type BoundQuery, type BoundSource } from '../../shared/query/bind';
import { readRequest, type RemoteCtx } from '../connectors/remote-data';
import { compile, run } from './source';
import { REMOTE_PREFIX } from './authorizer';

/** A plan the connector refuses before sending anything: a function or form its server cannot take. */
const refused = (e: unknown): boolean => e instanceof Error && /^bc:server(Function|NotSupported)\|/.test(e.message);
/** The most rows one server table of a query may bring in (a table, after the criteria sent to the server). */
export const LIMITS = { pull: 500_000 };
const PAGE = 5000;
let seq = 0;

/** The server sources a query reads that run on the front-end: those of a query over several sources, or of an action whose rows go to another source. */
export const serverSourcesOf = (ctx: RemoteCtx, b: BoundQuery): string[] => sourcesOf(b.source).filter((id) => ctx.qc.remote?.(id));

interface Need { s: BoundSource; q: BoundQuery; node: SelectQuery | undefined }

/** Every table of a server source `b` reads, in its SELECTs (subqueries, derived tables and saved queries included). */
function needs(b: BoundQuery, server: (id: string) => boolean, out: Need[] = []): Need[] {
  const seen = new Set<BoundSource>();
  const add = (s: BoundSource, q: BoundQuery, node?: SelectQuery) => {
    if (seen.has(s)) return;
    seen.add(s);
    if (s.kind === 'table' && s.source !== undefined && server(s.source)) out.push({ s, q, node });
    if (s.inner) needs(s.inner, server, out);
  };
  for (const [node, bs] of b.selects) for (const s of bs.sources) add(s, b, node);
  for (const s of b.sources) add(s, b);
  return out;
}

/** The aliases of a FROM on the side an outer join may null-extend: a criterion on them must stay local (`IS Null` finds the rows without a match). */
function nullable(from: FromItem[], into = new Set<string>(), under = false): Set<string> {
  for (const f of from) {
    if (f.k === 'join') { nullable([f.l], into, under || f.kind === 'right'); nullable([f.r], into, under || f.kind === 'left'); } else if (under) into.add(f.k === 'derived' ? f.alias : f.alias ?? f.name);
  }
  return into;
}

/** A whole-number key: its values are sent to a server as numbers, never as text (a text would meet the server's collation, not Access's). */
const intKey = (p: { type: string; numberSize?: string } | undefined): boolean => p !== undefined && (p.type === 'autoNumber' || (p.type === 'number' && (p.numberSize === undefined || ['byte', 'integer', 'longInteger'].includes(p.numberSize))));
/** The most join keys read from the other side to send: past it the whole table is asked (and refused past the limit). */
const MAX_KEYS = 50_000;
const GROUP = 1000;

const aliasesOf = (f: FromItem): string[] => (f.k === 'join' ? [...aliasesOf(f.l), ...aliasesOf(f.r)] : [f.k === 'derived' ? f.alias : f.alias ?? f.name]);
const conjuncts = (e: Expr): Expr[] => (e.k === 'bin' && e.op === 'And' ? [...conjuncts(e.l), ...conjuncts(e.r)] : [e]);

/** When a join drives `s` (`ON other.k = s.k`, whole numbers, `s` not the preserved side of the join), the other table and the two columns. The rows of `s` that match no key of the other
 *  side never reach the result (inner join; the null-extended side of an outer one), so only the keys of the smaller side are asked for, in groups, as Access sends them. */
function keyJoin(from: FromItem[], q: BoundQuery, s: BoundSource, server: (id: string) => boolean): { other: BoundSource; mine: string; theirs: string } | undefined {
  const joins: Extract<FromItem, { k: 'join' }>[] = [];
  const walk = (f: FromItem): void => { if (f.k === 'join') { joins.push(f); walk(f.l); walk(f.r); } };
  from.forEach(walk);
  for (const j of joins) {
    const inL = aliasesOf(j.l).includes(s.alias), inR = aliasesOf(j.r).includes(s.alias);
    if (inL === inR || (inL && j.kind === 'left') || (inR && j.kind === 'right')) continue;   // not under this join, or the side it preserves
    for (const c of conjuncts(j.on)) {
      if (c.k !== 'bin' || c.op !== '=' || c.l.k !== 'id' || c.r.k !== 'id') continue;
      const [a, b] = [q.refs.get(c.l), q.refs.get(c.r)];
      if (a?.kind !== 'column' || b?.kind !== 'column' || a.depth !== 0 || b.depth !== 0) continue;
      const [mine, theirs] = a.src === s ? [a, b] : b.src === s ? [b, a] : [];
      if (!mine || !theirs || theirs.src === s || theirs.src.kind !== 'table' || theirs.src.source === undefined || server(theirs.src.source) || !intKey(mine.props) || !intKey(theirs.props)) continue;
      return { other: theirs.src, mine: mine.field, theirs: theirs.field };
    }
  }
  return undefined;
}

/** The fields of `s` an ON of this SELECT compares with `=`: the temp table is indexed on them, or the join is a scan of one table for each row of the other. */
function joinedFields(from: FromItem[], q: BoundQuery, s: BoundSource): string[] {
  const out = new Set<string>();
  const walk = (f: FromItem): void => {
    if (f.k !== 'join') return;
    walk(f.l); walk(f.r);
    for (const c of conjuncts(f.on)) {
      if (c.k !== 'bin' || c.op !== '=') continue;
      for (const side of [c.l, c.r]) { const r = side.k === 'id' ? q.refs.get(side) : undefined; if (r?.kind === 'column' && r.src === s && r.depth === 0) out.add(r.field); }
    }
  };
  from.forEach(walk);
  return [...out];
}

const andParts = (e: Expr | undefined): Expr[] => (e === undefined ? [] : e.k === 'bin' && e.op === 'And' ? [...andParts(e.l), ...andParts(e.r)] : [e]);

/** `e` names fields of `s` and nothing else (no subquery, parameter, member of a form, other table). */
const TEXT = new Set(['shortText', 'longText', 'hyperlink']);
function aloneOn(e: Expr, q: BoundQuery, s: BoundSource): boolean {
  if (e.k === 'sub' || e.k === 'inSub' || e.k === 'member' || e.k === 'subject' || e.k === 'star') return false;
  // what goes to a server may only be a superset of what the front-end keeps, which stays the judge: a text is compared by the front-end's rule
  // (case, trailing spaces, ß = ss), never by the server's, so no text criterion is sent; a Null test on a text is exact
  if (e.k === 'str') return false;
  if (e.k === 'isnull' && e.e.k === 'id') { const r = q.refs.get(e.e); return r?.kind === 'column' && r.depth === 0 && r.src === s && !r.multi; }
  if (e.k === 'id') {
    const r = q.refs.get(e);
    return r?.kind === 'column' && r.depth === 0 && r.src === s && !r.multi && !TEXT.has(r.type);
  }
  return children(e).every((c) => aloneOn(c, q, s));
}

/** The fields of `s` the tree of `q` reads. */
function fieldsUsed(q: BoundQuery, s: BoundSource): string[] {
  const used = new Set<string>();
  for (const r of q.refs.values()) if (r.kind === 'column' && r.src === s) used.add(r.field);
  const known = s.design!.fields.map((f) => f.name);
  const out = known.filter((n) => [...used].some((u) => u.toLowerCase() === n.toLowerCase()));
  return out.length ? out : known.slice(0, 1);   // Count(*) alone: one column is enough to count the rows
}

const inList = (field: string, values: number[]): Expr => ({ k: 'in', e: { k: 'id', name: field }, not: false,
  list: values.map((n): Expr => (n < 0 ? { k: 'un', op: '-', e: { k: 'num', v: String(-n) } } : { k: 'num', v: String(n) })) });

/** The distinct whole-number keys of the table that drives `s` (read where that table is), or undefined when no join drives it or it holds more than MAX_KEYS. */
async function joinKeys(ctx: RemoteCtx, q: BoundQuery, node: SelectQuery, s: BoundSource): Promise<{ mine: string; values: number[] } | undefined> {
  const j = keyJoin(node.from, q, s, (id) => ctx.qc.remote?.(id) !== undefined);
  if (!j) return undefined;
  const b = bindQuery({ params: [], body: { k: 'select', distinct: true, items: [{ e: { k: 'id', name: j.theirs } }], from: [{ k: 'source', name: j.other.name }], groupBy: [], orderBy: [] } }, ctx.qc.catalog);
  const c = compile(b, {}, ctx.info);
  const rows = run(ctx.qc.dbOf(b.source, false), `SELECT "c0" FROM (${c.sql}) WHERE "c0" IS NOT NULL LIMIT ${MAX_KEYS + 1}`, c.params);
  if (rows.length > MAX_KEYS) return undefined;
  const values = rows.map((r) => Number(r[0]));
  return values.every((n) => Number.isSafeInteger(n)) ? { mine: j.mine, values } : undefined;
}

/**
 * Brings the rows of each server table `b` reads into temp tables of `front` and records them on `b.materialized`; returns what
 * ends it (drops the tables). A failure drops what was made. Refusals: bc:queryBind|serverTooLarge|<table> past LIMITS.pull rows.
 */
export async function materializeServers(ctx: RemoteCtx, b: BoundQuery, front: DatabaseSync): Promise<() => void> {
  const made: string[] = [];
  const done = (): void => {
    for (const t of made.splice(0)) front.exec(`DROP TABLE IF EXISTS temp.${quoteIdent(t)}`);
    b.materialized = undefined;
  };
  b.materialized = new Materialized();
  const whole = b.crosstab !== undefined;   // a crosstab binds its query again for its headings and its cells: every column of the table, by name
  try {
    for (const { s, q, node } of needs(b, (id) => ctx.qc.remote?.(id) !== undefined)) {
      const fields = whole ? s.design!.fields.map((x) => x.name) : fieldsUsed(q, s);
      const hidden = node ? nullable(node.from) : new Set<string>();
      const where = !whole && node && !hidden.has(s.alias) ? andParts(node.where).filter((e) => aloneOn(e, q, s)) : [];
      const select = (w: Expr[]): SelectQuery => ({ k: 'select', distinct: false, items: fields.map((name) => ({ e: { k: 'id', name } as Expr })),
        from: [{ k: 'source', name: s.name, alias: s.alias }], groupBy: [], orderBy: [], ...(w.length ? { where: w.reduce((l, r): Expr => ({ k: 'bin', op: 'And', l, r })) } : {}) });
      const request = (w: Expr[]) => ({ ...readRequest(ctx, bindQuery({ params: [], body: select(w) }, ctx.qc.catalog), { offset: 0, limit: 0 }), refs: false });   // rows only: no row reference to write back
      const table = `${REMOTE_PREFIX}${++seq}`;
      made.push(table);
      front.exec(`CREATE TEMP TABLE ${quoteIdent(table)} (${fields.map((f) => quoteIdent(f)).join(', ')})`);   // untyped columns: each value as the read layer gives it
      const insert = front.prepare(`INSERT INTO temp.${quoteIdent(table)} VALUES (${fields.map(() => '?').join(', ')})`);
      let keys = node && !whole ? await joinKeys(ctx, q, node, s) : undefined;
      // the keys are sent only when that reads clearly less than the table (half of it at most): else its rows come whole, in one read
      if (keys) {
        const whole = await ctx.remote.run(s.source!, async (c) => { try { return await c.count(c.plan(request(where))); } catch { return Infinity; } }, true);
        if (keys.values.length * 2 > whole) keys = undefined;
      }
      const groups: Expr[][] = keys === undefined ? [where] : Array.from({ length: Math.ceil(keys.values.length / GROUP) }, (_, i) => [...where, inList(keys.mine, keys.values.slice(i * GROUP, (i + 1) * GROUP))]);
      let total = 0;
      for (const w of groups) {
        await ctx.remote.run(s.source!, async (c) => {
          let plan;
          try { plan = c.plan(request(w)); } catch (e) {
            if (!w.length || !refused(e)) throw e;
            // the server cannot take some criterion: each one it takes alone is still sent, the query keeps its whole WHERE
            plan = c.plan(request(w.filter((x) => { try { c.plan(request([x])); return true; } catch (e2) { if (refused(e2)) return false; throw e2; } })));
          }
          const n = await c.count(plan);
          total += n;
          if (total > LIMITS.pull) throw new QueryBindError('serverTooLarge', `${s.name} (${total})`);
          for (let offset = 0; offset < n; offset += PAGE) {
            const { rows } = await c.rows(plan, offset, PAGE);
            front.exec('SAVEPOINT bcx_pull');
            try { for (const r of rows) insert.run(...(r as SqlValue[] as never[])); front.exec('RELEASE bcx_pull'); } catch (e) { front.exec('ROLLBACK TO bcx_pull; RELEASE bcx_pull'); throw e; }
            if (rows.length < PAGE) break;
          }
        }, true);
      }
      for (const field of node ? joinedFields(node.from, q, s) : []) if (fields.some((x) => x.toLowerCase() === field.toLowerCase())) front.exec(`CREATE INDEX temp.${quoteIdent(`${table}.${field}`)} ON ${quoteIdent(table)} (${quoteIdent(field)})`);
      b.materialized.set(s, table);
      b.materialized.names.set(Materialized.key(s), table);
    }
  } catch (e) {
    done();
    throw e;
  }
  return done;
}

/** The affinity SQLite gives a declared type (its own rules, section 3.1): the only part of a file's declared type that is ever written as SQL text. */
export function affinityOf(declared: string): 'INTEGER' | 'REAL' | 'TEXT' | 'BLOB' | 'NUMERIC' {
  const t = declared.toUpperCase();
  if (t.includes('INT')) return 'INTEGER';
  if (/CHAR|CLOB|TEXT/.test(t)) return 'TEXT';
  if (t.trim() === '' || t.includes('BLOB')) return 'BLOB';
  if (/REAL|FLOA|DOUB/.test(t)) return 'REAL';
  return 'NUMERIC';
}

/**
 * An UPDATE through a join of several sources runs on the connection of the source it writes (`home`, `w`): the tables it reads in the other
 * sources (not written) are copied there first, into temp tables with their rowids, and recorded on `b.materialized`; returns what drops them.
 * ponytail: every field of every row is copied, not only the columns used nor the rows the join reaches; a keyed read if one is ever slow.
 */
export function copyOthers(b: BoundQuery, home: string, w: DatabaseSync, read: (source: string) => DatabaseSync): () => void {
  const made: string[] = [];
  const mine = b.materialized!;
  const done = (): void => {
    for (const t of made.splice(0)) w.exec(`DROP TABLE IF EXISTS temp.${quoteIdent(t)}`);
    for (const k of [...mine.names.keys()]) if (k.includes('|')) mine.names.delete(k);
    mine.clear();
  };
  try {
    for (const { s, q, node } of needs(b, () => true)) {
      if (s.source === home || mine.has(s)) continue;
      const fields = s.design!.fields.map((x) => x.name);   // every field: a `*`, or a saved query's column, names some the refs do not
      const src = read(s.source!);
      const types = new Map((src.prepare(`PRAGMA table_info(${quoteIdent(s.design!.name)})`).all() as { name: string; type: string }[]).map((c) => [c.name.toLowerCase(), c.type]));
      const table = `${REMOTE_PREFIX}${++seq}`;
      made.push(table);
      w.prepare(`CREATE TEMP TABLE ${quoteIdent(table)} (${fields.map((f) => `${quoteIdent(f)} ${affinityOf(types.get(f.toLowerCase()) ?? '')}`).join(', ')})`).run();
      const insert = w.prepare(`INSERT INTO temp.${quoteIdent(table)} (rowid, ${fields.map(quoteIdent).join(', ')}) VALUES (?${fields.map(() => ', ?').join('')})`);
      const sel = src.prepare(`SELECT rowid, ${fields.map(quoteIdent).join(', ')} FROM ${quoteIdent(s.design!.name)}`);
      sel.setReadBigInts(true);
      sel.setReturnArrays(true);   // by position: the rowid and an INTEGER PRIMARY KEY of the same table are both named by that key
      w.exec('SAVEPOINT bcx_copy');
      try { for (const r of sel.iterate()) insert.run(...(r as unknown as never[])); w.exec('RELEASE bcx_copy'); } catch (e) { w.exec('ROLLBACK TO bcx_copy; RELEASE bcx_copy'); throw e; }
      for (const field of node ? joinedFields(node.from, q, s) : []) if (fields.some((x) => x.toLowerCase() === field.toLowerCase())) w.exec(`CREATE INDEX temp.${quoteIdent(`${table}.${field}`)} ON ${quoteIdent(table)} (${quoteIdent(field)})`);
      mine.set(s, table);
      mine.names.set(Materialized.key(s), table);
    }
  } catch (e) { done(); throw e; }
  return done;
}
