// Compilation of a bound query into parameterised SQLite (A3). The user's SQL never reaches SQLite: each expression node
// becomes the bc_* calls of compileValue (the evaluator's semantics), each literal and parameter a bound `?`.
//
// Shape of a compiled SELECT: sources `"Table" AS "a<i>"` or `(<compiled query>) AS "a<i>"`; columns `AS "c<i>"`, in stored
// form (a field raw, a computed value through bc_out), after `"bcx_rowid"` when the query is updatable. A saved query or a
// derived table is read back through `bc_val(<type>, "a<i>"."c<k>")`, like a table field.
import type { Expr } from '../../shared/expr/ast';
import { compileSql, compileValue, type SqlCompileCtx, type SqlFragment, type SqlParam, type SqlRef } from '../../shared/expr/sql';
import type { SqlValue } from '../../shared/coerce';
import { quoteIdent, sameName, type FieldType } from '../../shared/field-types';
import type { FromItem, SelectQuery } from '../../shared/query/ast';
import { actionSelect } from '../../shared/query/action-select';
import { boundArgType, type BoundQuery, type BoundSelect, type BoundSource, type ResolvedRef } from '../../shared/query/bind';
import { FUNCTIONS } from '../../shared/expr/catalog';
import { textKeyTable } from './text-keys';

export interface CompiledSelect { sql: string; params: SqlParam[]; hasRowid: boolean /* 1st column = rowid of keyAlias */ }
export interface CompileOptions { locale: string; fastPath?: boolean /* Task 12, default true */ }

type F = SqlFragment;
const INT_SIZES = new Set(['byte', 'integer', 'longInteger']);
/** Functions that return a text (or Null), whatever their arguments. */
const TEXT_FUNCTIONS = new Set(FUNCTIONS.filter((x) => x.ret === 'shortText' || x.ret === 'longText').map((x) => x.name));
/** Concatenation in text order: a string is SQL, a fragment brings its parameters. */
function cat(...xs: (string | F)[]): F {
  const params: SqlParam[] = [];
  let sql = '';
  for (const x of xs) {
    if (typeof x === 'string') sql += x;
    else { sql += x.sql; for (const p of x.params) params.push(p); }
  }
  return { sql, params };
}
const list = (xs: F[]): F => cat(...xs.flatMap((x, i) => (i ? [', ', x] : [x])));

const dirOf = (dir: 'asc' | 'desc'): string => (dir === 'desc' ? 'DESC' : 'ASC');
const nulls = (dir: 'asc' | 'desc'): string => (dir === 'desc' ? 'NULLS LAST' : 'NULLS FIRST');
/** ORDER BY keys of an encoded value `x`, as the table sort: text folded, a date by its serial, Null first ascending;
 *  ties broken by the grouping key (bc_gkey), so values tie exactly when compareText finds them equal: "zoe" before "Zoé",
 *  and TOP keeps "Lyon" and "LYON" together, as Access. */
const sortKeys = (x: F, dir: 'asc' | 'desc'): F => cat('bc_skey(', x, `) ${dirOf(dir)} ${nulls(dir)}, bc_gkey(`, x, `) ${dirOf(dir)}`);

/** ORDER BY keys of a stored column of type `type` (a query page sorted by one of its columns). The type name, from the
 *  closed FieldType set, is the only text written in the SQL. */
export function orderKeys(columnSql: string, type: FieldType, dir: 'asc' | 'desc'): string {
  if (!/^[A-Za-z]+$/.test(type)) throw new Error(`bad field type: ${type}`);
  return sortKeys({ sql: `bc_val('${type}', ${columnSql})`, params: [] }, dir).sql;
}

/** A SELECT being compiled, with the SQL alias of each of its sources. */
interface Level { b: BoundQuery; sel: BoundSelect; alias: Map<BoundSource, string> }
/** `rowid`: `"bcx_rowid"` first (an updatable query, and its saved source). `encoded`: columns left bc-encoded (a scalar or
 *  In subquery, read by bc_one / bc_list; an action query's values), instead of the stored form. `key`: an action query's
 *  target alias, whose rowid comes first (this level only, never its sources). `locate`: compileLocator's aliases. */
interface Mode { rowid: boolean; encoded: boolean; key?: string; locate?: string[] }

/**
 * SELECT or UNION of a bound query -> one parameterised SQLite statement. `values`: the converted parameter values, by
 * name (sameName). Throws Error('bc:notSelectQuery') for an action query, Error('bc:missingParameter') for a parameter
 * without a value, and compileValue's errors (ExprSyntaxError 'tooComplex'…).
 * - WHERE, HAVING, ON: bc_truth, onError 'null' (an error excludes the row), as the A2 filters; integer equalities of the
 *   top-level And natively unless `opts.fastPath` is false (Task 12, `cond`).
 * - GROUP BY, DISTINCT, UNION: grouped on bc_gkey (texts compareText finds equal share a key).
 * - TOP n [PERCENT]: ties kept, as Access, through rank() over the ORDER BY keys (equal for compareText).
 */
export function compileSelect(b: BoundQuery, values: Record<string, SqlValue>, opts: CompileOptions): CompiledSelect {
  const top = b.query.body;
  if (top.k !== 'select' && top.k !== 'union') throw new Error('bc:notSelectQuery');
  const hasRowid = top.k === 'select' && b.updatable && b.keyAlias !== undefined;
  return { ...compiler(b, values, opts).body(b, { rowid: hasRowid, encoded: false }), hasRowid };
}

/**
 * B4 R3: `SELECT "<alias>".rowid…` (one per table of `level.writePlan`, in plan order) `FROM <the level's FROM, ON as
 * compileSelect> WHERE "<key alias>".rowid = ?` — the rows of the query's own join for one key row, without its WHERE. The
 * fragment's params are the ON's (bc_truth's locale…); the caller appends the key rowid.
 */
export function compileLocator(level: BoundQuery, opts: CompileOptions): SqlFragment {
  const q = level.query.body;
  if (q.k !== 'select' || !level.writePlan) throw new Error('bc:invalidArgument');
  return compiler(level, {}, opts).select(q, level, [], { rowid: false, encoded: true, locate: level.writePlan.map((w) => w.alias) });
}

/** `r`, a column of `sel`, holds integers or Null (see nativeInt): an AutoNumber or an integer Number of a table BaseCraft
 *  created, or such a field passed through a saved query or derived table (origin). */
function storedInt(sel: BoundSelect, r: ResolvedRef & { kind: 'column' }): boolean {
  if (r.props.external === true) return false;
  const s = sel.sources.find((x) => x.alias === r.alias);
  // a saved query's or derived table's column: only a table's field passed through (origin), raw in the source's output
  if (s?.kind !== 'table' && !s?.inner?.columns.find((c) => sameName(c.name, r.field))?.origin) return false;
  return r.type === 'autoNumber' || (r.type === 'number' && INT_SIZES.has(r.props.numberSize ?? 'longInteger'));
}

/** The SELECT compiler of a bound query: `select` (one SELECT node of `b`) and `body` (a whole query). */
function compiler(b: BoundQuery, values: Record<string, SqlValue>, opts: CompileOptions) {
  let next = 0; // source aliases, unique in the statement: a correlated subquery names the enclosing ones

  /** Bound parameter: `bc_val(<type>, ?)`, or the value as is when untyped (a text or a number, as entered). */
  const param = (name: string): SqlRef => {
    const key = Object.keys(values).find((k) => sameName(k, name));
    if (key === undefined) throw new Error('bc:missingParameter');
    return { sql: '?', params: [values[key]], type: b.params.find((p) => sameName(p.name, name))?.type ?? null };
  };
  /** A member the binding made a parameter ([Forms]![F]![C]…, B2 R11): its value bound, never its text. */
  const paramOf = (qb: BoundQuery, node: Expr): SqlRef | null => { const r = qb.refs.get(node); return r?.kind === 'param' ? param(r.name) : null; };
  const column = (stack: Level[], r: Extract<ResolvedRef, { kind: 'column' }>): SqlRef => {
    const l = stack[stack.length - 1 - r.depth];
    const s = l.sel.sources.find((x) => x.alias === r.alias)!;
    const name = s.kind === 'table' ? quoteIdent(r.field) : `"c${s.inner!.columns.findIndex((x) => x.name === r.field)}"`;
    return { sql: `"${l.alias.get(s)}".${name}`, params: [], type: r.type };
  };
  /**
   * Task 12: an operand of a native integer equality, or null. `exact`: its value is a double SQLite and the bc_* path
   * (which reads an integer through Number) both hold exactly: a safe-integer literal or parameter, a bounded Number
   * column. An AutoNumber (a rowid, any 64-bit integer) is native but not exact: `AutoNumber = AutoNumber` stays bc_*, where
   * 2^53 and 2^53 + 1 are equal. A column counts only in a table BaseCraft created: its INTEGER affinity and CHECK range
   * (schema.ts) hold numbers within ±2^31 or NULL, never text (an external tool's REAL, 7.5, passes the CHECK: both paths
   * compare it numerically); an AutoNumber, integers. A saved query's or derived table's column counts when it is such a
   * field passed through (BoundColumn.origin: its stored value, raw, in the source's output; a UNION's columns have none).
   * ponytail: an external tool that turns on ignore_check_constraints, or rewrites the table without its CHECK, can store a
   * text there, which `=` compares case-sensitively and bc_* case-insensitively; isExternal(db) at compile time if it matters.
   */
  const nativeInt = (stack: Level[], e: Expr): { ref: SqlRef; exact: boolean } | null => {
    if (e.k === 'num') return Number.isSafeInteger(Number(e.v)) ? { ref: { sql: '?', params: [Number(e.v)], type: null }, exact: true } : null;
    if (e.k !== 'id' && e.k !== 'member') return null; // a member is a parameter ([Forms]![F]![N°], B2 R11)
    const r = stack[stack.length - 1].b.refs.get(e);
    if (r?.kind === 'param') {
      const p = param(r.name); // bc_val('number', n) and an untyped n both read num(n)
      return (p.type === null || p.type === 'number') && Number.isSafeInteger(p.params[0]) ? { ref: p, exact: true } : null;
    }
    if (r?.kind !== 'column' || !storedInt(stack[stack.length - 1 - r.depth].sel, r)) return null;
    return { ref: column(stack, r), exact: r.type !== 'autoNumber' };
  };
  /** WHERE, HAVING, ON: one bc condition (compileSql) per conjunct of the top-level And, except those that compare two
   *  native integers (Task 12), emitted as SQLite's `=` so an index serves them. A row is kept iff every conjunct is True; for two such
   *  numbers Access's `=` is numeric equality, Null giving Null, and an error in the rest gives NULL (onError 'null'): both
   *  forms exclude the same rows. The one error that fails the statement instead, a scalar subquery with several rows
   *  (bc_one), keeps the whole condition in bc_*: a native conjunct would let SQLite skip it, and the query succeed.
   *  Aggregates throw only on a bug, and are all computed before HAVING anyway. */
  const cond = (e: Expr, stack: Level[], c: SqlCompileCtx): F => {
    if (opts.fastPath === false) return compileSql(e, c);
    const parts: Expr[] = [];
    const split = (x: Expr): void => { if (x.k === 'bin' && x.op === 'And') { split(x.l); split(x.r); } else parts.push(x); };
    split(e);
    const native: F[] = [];
    const rest = parts.filter((x) => {
      const [l, r] = x.k === 'bin' && x.op === '=' ? [nativeInt(stack, x.l), nativeInt(stack, x.r)] : [null, null];
      if (!l || !r || (!l.exact && !r.exact)) return true;
      native.push(cat(l.ref, ' = ', r.ref));
      return false;
    });
    // each other conjunct its own condition (bc_cmp for a simple comparison: one call a row), joined by SQLite's AND: a row
    // is kept iff each is True either way (Null And False is False, an error excludes the row on both forms)
    const each = rest.map((x) => compileSql(x, c));
    if (!native.length && each.length < 2) return compileSql(e, c);
    // a scalar subquery (bc_one, at any depth) can fail the statement: SQLite may skip it after a false conjunct
    if (each.some((x) => x.sql.includes('bc_one('))) return compileSql(e, c);
    return cat(...[...native, ...each].flatMap((x, i) => (i ? [' AND ', x] : [x])));
  };
  /** Expressions of the innermost SELECT of `stack`; `aggregate`: its items, HAVING and ORDER BY when it is grouped. */
  const ctx = (stack: Level[], aggregate: boolean): SqlCompileCtx => {
    const lvl = stack[stack.length - 1];
    const c: SqlCompileCtx = {
      fields: [], locale: opts.locale, aggregate,
      argType: (arg) => boundArgType(arg, lvl.b),
      sub: (q, mode) => sub(q, stack, mode),
      ref: (node) => {
        const r = lvl.b.refs.get(node as Expr);
        if (r?.kind === 'param') return param(r.name);
        if (r?.kind === 'output') return { ...compileValue(lvl.sel.columns[r.index].expr, c), type: null }; // the aliased expression
        return r?.kind === 'column' ? column(stack, r) : null;
      },
      member: (node) => paramOf(lvl.b, node),
    };
    return c;
  };

  /** Exists: native EXISTS. Scalar: bc_one of the single column (Null, the value, or a query error). In: bc_list. */
  function sub(q: SelectQuery, stack: Level[], mode: 'scalar' | 'exists' | 'in'): F {
    const inner = select(q, stack[stack.length - 1].b, stack, { rowid: false, encoded: true });
    return mode === 'exists' ? cat('EXISTS (', inner, ')') : cat(`(SELECT ${mode === 'scalar' ? 'bc_one' : 'bc_list'}("c0") FROM (`, inner, '))');
  }

  function select(q: SelectQuery, qb: BoundQuery, outer: Level[], mode: Mode): F {
    const sel = qb.selects.get(q)!;
    const lvl: Level = { b: qb, sel, alias: new Map(sel.sources.map((s) => [s, `a${next++}`])) };
    const stack = [...outer, lvl];
    const plain = ctx(stack, false);
    const grouped = ctx(stack, sel.grouped);

    // A join ON `text = text`: SQLite cannot index bc_* comparisons, so it would scan one side once per row of the other. The
    // ON compares keys instead (bc_gkey: texts compareText finds equal share it), and a side that is a column of a source
    // brings its key as a column `bcx_k<i>` SQLite finds through an index:
    // - a table BaseCraft made: joined to the field's temp key table (text-keys.ts: the key of each rowid, indexed, kept
    //   until the next write) in a subquery SQLite flattens, so both that index and the table's own serve;
    // - a saved query or derived table: computed in a subquery SQLite will not flatten (LIMIT), which it indexes itself;
    //   another tool's table (its rowid may be missing) the same way, when it is the later of two tables (its rowid kept).
    // The other side may be a text expression (Left([Word], 5)): its key is computed for the row. A Null key never equals:
    // Access's Null = x is Null, the row is out either way.
    // ponytail: a keyed table that is the Null-extended side of an outer join is not flattened: SQLite copies it for the
    // statement (no bc_* call, 130 ms for 170,000 rows); `rowid IN (SELECT rid FROM <key table> WHERE k = …)` if that shows.
    type Col = ResolvedRef & { kind: 'column' };
    /** A side of a keyed equality: a text column (`col`), else a text expression (`key`: its compiled key). */
    type Side = { col: Col; key?: undefined } | { col?: undefined; key: F };
    const keyed = new Map<BoundSource, Set<number>>();
    const srcOf = (c: Col) => sel.sources.find((x) => x.alias === c.alias)!;
    const colIndex = (s: BoundSource, field: string) => (s.kind === 'table' ? s.design!.fields.map((d) => d.name) : s.inner!.columns.map((d) => d.name)).findIndex((n) => sameName(n, field));
    const keyFor = (c: Col) => keyed.set(srcOf(c), (keyed.get(srcOf(c)) ?? new Set()).add(colIndex(srcOf(c), c.field)));
    /** A table BaseCraft made: a real rowid, never shadowed by a field (the designer refuses those names). */
    const own = (s: BoundSource): boolean => s.kind === 'table' && !s.design!.fields.some((d) => d.props.external === true);
    /** `x`'s source brings a key column: always, but another tool's table (copied with its rowid, as before) only facing an
     *  enclosing level's column or an earlier table: never an expression, which it would make it copy, rowid or not. */
    const brings = (x: Side, other: Side): boolean => {
      if (!x.col || x.col.depth > 0) return false; // an expression, an enclosing level's column: computed for the row
      const s = srcOf(x.col), o = other.col?.depth === 0 ? srcOf(other.col) : undefined;
      if (s.kind !== 'table' || own(s)) return true;
      return other.col !== undefined && (!o || (o.kind === 'table' && sel.sources.indexOf(s) > sel.sources.indexOf(o)));
    };
    /** The first `text = text` of a top-level And (the rest, through `cond`), or null: no fast path, none, or the rest holds
     *  a scalar subquery (bc_one) a false native conjunct would let SQLite skip. An ON compares a column of this level with
     *  another column, else with a text expression over columns; a WHERE (`correlated`), a column of this level with one of
     *  an enclosing level, inner side first. */
    const textKey = (e: Expr, correlated: boolean): { pair: [Side, Side]; rest: F | null } | null => {
      if (opts.fastPath === false) return null;
      const parts: Expr[] = [];
      const split = (x: Expr): void => { if (x.k === 'bin' && x.op === 'And') { split(x.l); split(x.r); } else parts.push(x); };
      split(e);
      const text = (x?: ResolvedRef): x is Col => x?.kind === 'column' && (x.type === 'shortText' || x.type === 'longText');
      const colOf = (x: Expr): Col | null => { const r = x.k === 'id' ? qb.refs.get(x) : undefined; return text(r) ? r : null; };
      /** A text or Null whatever the row (a concatenation, a function that returns a text), read from a column: a key to
       *  look up, where a constant is a criterion. Not a scalar subquery (bc_one), which may fail the statement. */
      const exprOf = (x: Expr): F | null => {
        if (!(x.k === 'bin' && x.op === '&') && !(x.k === 'call' && TEXT_FUNCTIONS.has(x.name))) return null;
        const v = compileValue(x, plain);
        return /"a\d+"\./.test(v.sql) && !v.sql.includes('bc_one(') ? cat('bc_gkey(', v, ')') : null;
      };
      let pair: [Side, Side] | null = null;
      const find = (sideOf: (x: Expr) => Side | null): number => parts.findIndex((x) => {
        if (x.k !== 'bin' || x.op !== '=') return false;
        const l = sideOf(x.l), r = sideOf(x.r);
        if (!l || !r) return false;
        const [dl, dr] = [l.col?.depth, r.col?.depth];
        if (correlated) pair = dl === 0 && dr! > 0 ? [l, r] : dr === 0 && dl! > 0 ? [r, l] : null;
        else pair = dl === 0 || dr === 0 ? [l, r] : null;
        return pair !== null && (brings(pair[0], pair[1]) || brings(pair[1], pair[0]));
      });
      const colSide = (x: Expr): Side | null => { const col = colOf(x); return col && { col }; };
      let at = find(colSide);
      // no two columns: a column and an expression (never both expressions: neither side would have an index)
      if (at < 0 && !correlated) at = find((x) => colSide(x) ?? ((key) => key && { key })(exprOf(x)));
      if (at < 0) return null;
      const others = parts.filter((_, k) => k !== at);
      const rest = others.length ? cond(others.reduce((l, r): Expr => ({ k: 'bin', op: 'And', l, r })), stack, plain) : null;
      if (rest?.sql.includes('bc_one(')) return null;
      const [l, r] = pair!;
      if (brings(l, r)) keyFor(l.col!);
      if (brings(r, l)) keyFor(r.col!);
      return { pair: pair!, rest };
    };
    const joins = new Map<Expr, ReturnType<typeof textKey>>(); // by ON: textKey compiles the rest, once
    const keyOf = (x: Side): F => {
      if (x.key) return x.key;
      const s = x.col.depth === 0 ? srcOf(x.col) : undefined; // an enclosing level's column: computed for the row
      if (!s || !keyed.get(s)?.has(colIndex(s, x.col.field))) return cat('bc_gkey(', column(stack, x.col), ')');
      return { sql: `"${lvl.alias.get(s)}"."bcx_k${colIndex(s, x.col.field)}"`, params: [] };
    };
    const scanJoins = (x: FromItem): void => {
      if (x.k !== 'join') return;
      scanJoins(x.l); scanJoins(x.r);
      joins.set(x.on, textKey(x.on, false));
    };
    q.from.forEach(scanJoins);
    // a correlated subquery's WHERE `inner text = outer text` (Exists, a scalar or In subquery): the inner side keyed the same
    // way, each outer row looks its key up
    const whereKey = q.where && outer.length ? textKey(q.where, true) : null;

    let i = 0; // sources in binding order: joins flattened left to right
    const fromItem = (x: FromItem): F => {
      if (x.k === 'join') {
        const l = fromItem(x.l); // before the right side: `i` follows the binding order
        const r = x.r.k === 'join' ? cat('(', fromItem(x.r), ')') : fromItem(x.r);
        const tj = joins.get(x.on);
        const on = tj ? cat(keyOf(tj.pair[0]), ' = ', keyOf(tj.pair[1]), ...(tj.rest ? [' AND ', tj.rest] : [])) : cond(x.on, stack, plain);
        return cat(l, ` ${x.kind.toUpperCase()} JOIN `, r, ' ON ', on);
      }
      const s = sel.sources[i++];
      const as = ` AS "${lvl.alias.get(s)}"`;
      const keys = [...(keyed.get(s) ?? [])];
      const keyCols = keys.map((k) => `bc_gkey("${s.kind === 'table' ? s.design!.fields[k].name.replace(/"/g, '""') : `c${k}`}") AS "bcx_k${k}"`).join(', ');
      if (s.kind === 'table') {
        const table = quoteIdent(s.design!.name);
        if (!keys.length) return cat(table, as);
        if (!own(s)) return cat(`(SELECT rowid AS "bcx_rowid", *, ${keyCols} FROM ${table} LIMIT -1)`, as);
        const key = (k: number) => `temp.${quoteIdent(textKeyTable(s.design!.name, s.design!.fields[k].name))} AS k${k} ON k${k}.rid = t.rowid`;
        return cat(`(SELECT t.rowid AS "bcx_rowid", t.*, ${keys.map((k) => `k${k}.k AS "bcx_k${k}"`).join(', ')} FROM ${table} AS t${keys.map((k) => ` JOIN ${key(k)}`).join('')})`, as);
      }
      const inner = body(s.inner!, { rowid: mode.rowid, encoded: false });
      return keys.length ? cat(`(SELECT *, ${keyCols} FROM (`, inner, ') LIMIT -1)', as) : cat('(', inner, ')', as);
    };
    if (mode.locate) { // a locator: the rowid of each of these sources, on the row whose first one has rowid ?
      const at = (a: string) => { const s = sel.sources.find((x) => x.alias === a)!; return `"${lvl.alias.get(s)}".${keyed.has(s) ? '"bcx_rowid"' : 'rowid'}`; };
      const from = list(q.from.map(fromItem));
      return cat('SELECT ', mode.locate.map((a, k) => `${at(a)} AS "bcx_r${k}"`).join(', '), ' FROM ', from, ` WHERE ${at(mode.locate[0])} = ?`);
    }
    const cols = sel.columns.map((col, k): F => {
      const r = col.expr.k === 'id' ? qb.refs.get(col.expr) : undefined;
      const v = mode.encoded ? compileValue(col.expr, grouped)
        : r?.kind === 'column' ? column(stack, r) // a field: its stored value, raw
          : cat('bc_out(', compileValue(col.expr, grouped), ')');
      return cat(v, ` AS "c${k}"`);
    });
    if (mode.rowid || mode.key !== undefined) {
      // the key (many-most) table's rowid, at every level (B4 R3: a join is written through it)
      const key = mode.key ?? qb.keyAlias;
      const s = sel.sources.find((x) => x.alias === key) ?? sel.sources[0];
      cols.unshift({ sql: `"${lvl.alias.get(s)}".${s.kind === 'table' && !keyed.has(s) ? 'rowid' : '"bcx_rowid"'} AS "bcx_rowid"`, params: [] });
    }
    const gkeys = (es: Expr[]): F[] => es.map((e) => cat('bc_gkey(', compileValue(e, plain), ')'));
    const groupBy = q.groupBy.length ? gkeys(q.groupBy) : q.distinct && !sel.grouped ? gkeys(sel.columns.map((c) => c.expr)) : [];
    const order = q.orderBy.map((o) => ({ x: compileValue(o.e, grouped), dir: o.dir }));
    const dedup = q.distinct && sel.grouped; // DISTINCT after the groups: on the output columns
    const ranked = q.top !== undefined && (order.length > 0 || q.top.percent);
    const wrapped = dedup || ranked;
    // a wrapped SELECT orders by hidden key columns, the only ones its outer level sees
    const hidden = wrapped ? order.flatMap((o, k) => [cat('bc_skey(', o.x, `) AS "bcx_s${k}"`), cat('bc_gkey(', o.x, `) AS "bcx_o${k}"`)]) : [];
    const core = cat(
      'SELECT ', list([...cols, ...hidden]),
      q.from.length ? cat(' FROM ', list(q.from.map(fromItem))) : '',
      q.where ? cat(' WHERE ', whereKey ? cat(keyOf(whereKey.pair[0]), ' = ', keyOf(whereKey.pair[1]), ...(whereKey.rest ? [' AND ', whereKey.rest] : [])) : cond(q.where, stack, plain)) : '',
      groupBy.length ? cat(' GROUP BY ', list(groupBy)) : '',
      q.having ? cat(' HAVING ', cond(q.having, stack, grouped)) : '',
    );
    const limit = (sql: string): F => ({ sql, params: [q.top!.n] });
    if (!wrapped) {
      return cat(core, order.length ? cat(' ORDER BY ', list(order.map((o) => sortKeys(o.x, o.dir)))) : '', q.top ? cat(' LIMIT ', limit('?')) : '');
    }
    const keys = order.map((o, k) => `"bcx_s${k}" ${dirOf(o.dir)} ${nulls(o.dir)}, "bcx_o${k}" ${dirOf(o.dir)}`).join(', ');
    const out = [...(mode.rowid || mode.key !== undefined ? ['"bcx_rowid"'] : []), ...sel.columns.map((_, k) => `"c${k}"`)].join(', ');
    const distinct = dedup ? ` GROUP BY ${sel.columns.map((_, k) => `bc_gkey("c${k}")`).join(', ')}` : '';
    if (!ranked) return cat(`SELECT ${out} FROM (`, core, `)${distinct}`, keys ? ` ORDER BY ${keys}` : '', q.top ? cat(' LIMIT ', limit('?')) : '');
    // window functions run after GROUP BY: rank and count the distinct rows
    const rank = keys ? `rank() OVER (ORDER BY ${keys})` : 'row_number() OVER ()';
    return cat(`SELECT ${out} FROM (SELECT *, ${rank} AS "bcx_rank", count(*) OVER () AS "bcx_n" FROM (`, core, `)${distinct}) WHERE "bcx_rank" <= `,
      limit(q.top!.percent ? '("bcx_n" * ? + 99) / 100' : '?'), ' ORDER BY "bcx_rank"');
  }

  /** The SELECT or UNION of `qb` (the query, a saved source or a derived table: never correlated, so a fresh stack). */
  function body(qb: BoundQuery, mode: Mode): F {
    const q = qb.query.body;
    if (q.k === 'select') return select(q, qb, [], mode);
    if (q.k !== 'union') throw new Error('bc:notSelectQuery');
    // each part in its own SELECT (a compound member takes no ORDER BY or LIMIT); UNION is a deduplicated UNION ALL. Left
    // to right, a UNION dedups every part before it: one GROUP BY up to the last UNION, the UNION ALL parts after it appended.
    const part = (p: SelectQuery): F => cat('SELECT * FROM (', select(p, qb, [], { rowid: false, encoded: mode.encoded }), ')');
    const all = (ps: SelectQuery[]): F => cat(...ps.flatMap((p, k) => (k ? [' UNION ALL ', part(p)] : [part(p)])));
    const last = q.all.lastIndexOf(false) + 1; // the last part a UNION reaches; 0: none
    // a column every deduped part gives as a raw stored integer groups natively (bc_gkey would return it unchanged)
    const int = (p: SelectQuery, k: number): boolean => {
      const sel = qb.selects.get(p)!, r = qb.refs.get(sel.columns[k].expr);
      return r?.kind === 'column' && r.depth === 0 && storedInt(sel, r);
    };
    const head = q.parts.slice(0, last + 1), tail = q.parts.slice(last + 1);
    const dedup = qb.columns.map((_, k) => (!mode.encoded && head.every((p) => int(p, k)) ? `"c${k}"` : `bc_gkey("c${k}")`)).join(', ');
    let rel = last ? cat('SELECT * FROM (', all(head), `) GROUP BY ${dedup}`) : all(head);
    if (tail.length) rel = cat(rel, ' UNION ALL ', all(tail));
    if (!q.orderBy.length) return rel;
    // ORDER BY names output columns
    const c: SqlCompileCtx = {
      fields: [], locale: opts.locale,
      ref: (node) => {
        const r = qb.refs.get(node as Expr);
        if (r?.kind === 'param') return param(r.name);
        return r?.kind === 'output' ? { sql: `"c${r.index}"`, params: [], type: mode.encoded ? null : qb.columns[r.index].type } : null;
      },
      member: (node) => paramOf(qb, node),
    };
    return cat('SELECT * FROM (', rel, ') ORDER BY ', list(q.orderBy.map((o) => sortKeys(compileValue(o.e, c), o.dir))));
  }

  return { select, body };
}

/**
 * The rows an action query writes, as one authorised SELECT of encoded values (decoded by the caller, each converted as its
 * target field stores it); `target`: the table written. Same errors as compileSelect; Error('bc:invalidArgument') for a
 * SELECT or UNION.
 * - DELETE: `"bcx_rowid"` of the target, one row per joined row (the caller keeps each rowid once);
 * - UPDATE: `"bcx_rowid"`, then the SET values in their order (the first row of a rowid wins);
 * - INSERT … SELECT, SELECT … INTO: the SELECT's columns; INSERT … VALUES: one row of the values.
 */
export function compileAction(b: BoundQuery, values: Record<string, SqlValue>, opts: CompileOptions): { select: CompiledSelect; target: string } {
  const { q, target, mode } = actionSelect(b);
  const keyed = mode === 'update' || mode === 'delete';
  const select = compiler(b, values, opts).select(q, b, [], { rowid: false, encoded: true, ...(keyed && { key: b.keyAlias }) });
  return { select: { ...select, hasRowid: keyed }, target };
}
