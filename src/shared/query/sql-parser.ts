// Parser of the BaseCraft SQL dialect (close to Access SQL) -> Query tree. Pure module.
// Recursive descent over the canonical tokens; every expression goes through the A2 engine (parseExprAt + QUERY_PARSE).
import { ExprSyntaxError, type Expr } from '../expr/ast';
import { asciiLower, tokenize, type Token } from '../expr/lexer';
import { parseExprAt, type ParseOptions } from '../expr/parser';
import { isReadableSystemTable, isReservedName, sameName, type FieldType, type NumberSize } from '../field-types';
import type { CrosstabQuery, FromItem, JoinKind, OrderItem, ParamDecl, Query, SelectItem, SelectQuery } from './ast';

/** SQL words that end an expression or a name: a bare one is never a field, an alias or a source (`[From]` is). Access
 *  reserves them too. */
export const SQL_WORDS: ReadonlySet<string> = new Set([
  'select', 'distinct', 'distinctrow', 'top', 'percent', 'as', 'into', 'from', 'where', 'group', 'by', 'having', 'order',
  'asc', 'desc', 'union', 'all', 'inner', 'left', 'right', 'outer', 'join', 'on', 'insert', 'values', 'update', 'set',
  'delete', 'parameters', 'transform', 'pivot',
]);
/** First words of the statements SQLite would run but BaseCraft never accepts. */
const FORBIDDEN = new Set([
  'create', 'drop', 'alter', 'attach', 'detach', 'pragma', 'vacuum', 'reindex', 'analyze', 'begin', 'commit', 'rollback',
  'savepoint', 'release', 'replace', 'with', 'explain',
]);
/** `PARAMETERS` types: BaseCraft type, then the accepted words (Access's own included: `Value`, Access's untyped
 *  Variant, reads as text, like an undeclared parameter); the first word is the canonical one (`printSql`). */
export const PARAMETER_TYPES: readonly [FieldType, NumberSize | undefined, string[]][] = [
  ['shortText', undefined, ['Text', 'Value']],
  ['longText', undefined, ['Memo', 'LongText']],
  ['number', 'byte', ['Byte']],
  ['number', 'integer', ['Short', 'SmallInt']],
  ['number', 'longInteger', ['Long', 'Integer', 'Int']],
  ['number', 'single', ['Single', 'Real', 'IEEESingle']],
  ['number', 'double', ['Double', 'Float', 'IEEEDouble']],
  ['number', 'decimal', ['Decimal']],
  ['currency', undefined, ['Currency', 'Money']],
  ['dateTime', undefined, ['DateTime', 'Date']],
  ['yesNo', undefined, ['Bit', 'YesNo', 'Logical']],
];
const TYPE_WORDS = new Map(PARAMETER_TYPES.flatMap(([type, size, words]) => words.map((w) => [asciiLower(w), { type, size }] as const)));

/** Levels a query tree may nest: derived tables, subqueries, parenthesised and chained joins (Access allows 50 nested
 *  subqueries). Expressions keep their own MAX_NESTING, so the deepest tree stays far from a stack overflow. */
const MAX_QUERY_NESTING = 50;
/** Current query nesting, across the subquery hook: parsing is synchronous, every increment is undone in a `finally`. */
let level = 0;
/** True while parsing an action query (INSERT, UPDATE, DELETE): nothing in it, subqueries included, may name a system table. */
let writing = false;
/** Unnamed derived tables of the statement being read (`Subquery1`, …): Access gives them a name of its own. */
let derivedCount = 0;

class SqlParser {
  /** INTO of the SELECT just read (refused in a UNION). */
  private into: Token | undefined;
  /** Reading context (a SELECT, a TRANSFORM, a subquery): the readable system tables (bc_objects…) may be named. */
  private reading = false;
  constructor(private toks: Token[], private p: number) {}

  private get tok(): Token { return this.toks[this.p]; }
  private at(n: number): Token { return this.toks[Math.min(this.p + n, this.toks.length - 1)]; }
  private fail(t: Token = this.tok): never {
    throw new ExprSyntaxError(t.t === 'eof' ? 'unexpectedEnd' : 'unexpectedToken', { start: t.start, end: t.end });
  }
  private err(code: 'reservedName' | 'tooComplex' | 'forbiddenStatement' | 'badParameterType' | 'badCrosstab', t: Token): never {
    throw new ExprSyntaxError(code, { start: t.start, end: t.end });
  }
  private isOp(v: string, t: Token = this.tok): boolean { return t.t === 'op' && t.v === v; }
  private eatOp(v: string): boolean { if (this.isOp(v)) { this.p++; return true; } return false; }
  private expectOp(v: string): void { if (!this.eatOp(v)) this.fail(); }
  /** Bare SQL word (ASCII case-insensitive). */
  private isWord(w: string, t: Token = this.tok): boolean { return t.t === 'id' && t.bare === true && asciiLower(t.v) === w; }
  private eatWord(w: string): boolean { if (this.isWord(w)) { this.p++; return true; } return false; }
  /** At `WITH OWNERACCESS OPTION` (not a table alias named With). */
  private ownerAccess(): boolean {
    const w = (i: number, s: string) => { const t = this.at(i); return t.t === 'id' && !!t.bare && asciiLower(t.v) === s; };
    return w(0, 'with') && w(1, 'owneraccess') && w(2, 'option');
  }
  private expectWord(w: string): void { if (!this.eatWord(w)) this.fail(); }

  /** One level deeper in the query tree; past MAX_QUERY_NESTING, tooComplex at `t`. */
  private enter(t: Token): void {
    if (level >= MAX_QUERY_NESTING) this.err('tooComplex', t);
    level++;
  }
  private nested<X>(f: () => X): X {
    this.enter(this.tok);
    try { return f(); } finally { level--; }
  }

  /** A name: `[any]` or a bare word that is not a SQL word. */
  private name(): Token {
    const t = this.tok;
    if (t.t !== 'id' || (t.bare ? SQL_WORDS.has(asciiLower(t.v)) : t.v === '')) this.fail();
    this.p++;
    return t;
  }
  /** A table name: a source, a target or a qualifier, never `bc_*`, `bcx_*` or `sqlite_*`. */
  private table(t: Token = this.name(), read = this.reading): string {
    if (isReservedName(t.v) && !(read && isReadableSystemTable(t.v))) this.err('reservedName', t);
    return t.v;
  }
  /** `T.*` at the current token. */
  private isAllOf(): boolean { return this.tok.t === 'id' && this.isOp('.', this.at(1)) && this.isOp('*', this.at(2)); }
  /** Reads `T.*` (isAllOf): T is a name, as any table name. */
  private allOf(): string {
    const table = this.table();
    this.p += 2;
    return table;
  }

  /** An expression; `toks` ends it earlier (PIVOT's expression stops at its IN). */
  private expr(toks: Token[] = this.toks): Expr {
    const { e, end } = parseExprAt(toks, this.p, QUERY_PARSE);
    for (let i = this.p; i < end; i++) if (toks[i].t === 'id' && (this.isOp('.', toks[i + 1]) || this.isOp('!', toks[i + 1]))) this.table(toks[i]);
    this.p = end;
    return e;
  }
  private exprList(): Expr[] {
    const out = [this.expr()];
    while (this.eatOp(',')) out.push(this.expr());
    return out;
  }

  query(): Query {
    const params = this.eatWord('parameters') ? this.parameters() : [];
    const first = this.tok;
    if (first.t === 'id' && first.bare) {
      const w = asciiLower(first.v);
      if (FORBIDDEN.has(w)) this.err('forbiddenStatement', first);
    }
    let body: Query['body'];
    // a Make-Table (SELECT … INTO) is an action query: it reads no system table either
    writing = !(this.isWord('select') || this.isWord('transform')) || this.toks.some((x) => x.t === 'id' && x.bare === true && asciiLower(x.v) === 'into');
    this.reading = !writing;
    if (this.isWord('select')) body = this.selectStatement();
    else if (this.eatWord('transform')) body = this.crosstab();
    else if (this.eatWord('insert')) body = this.insert();
    else if (this.eatWord('update')) body = this.update();
    else if (this.eatWord('delete')) body = this.delete();
    else return this.fail();
    if (this.ownerAccess()) this.p += 3; // Access's `WITH OWNERACCESS OPTION`: accepted, dropped
    const semicolon = this.eatOp(';');
    const t = this.tok;
    if (t.t !== 'eof') {
      if (semicolon) throw new ExprSyntaxError('multipleStatements', { start: t.start, end: this.toks[this.toks.length - 1].start });
      this.fail();
    }
    return { params, body };
  }

  private parameters(): ParamDecl[] {
    const out: ParamDecl[] = [];
    do {
      const n = this.name();
      if (out.some((p) => sameName(p.name, n.v))) this.fail(n);
      const t = this.tok;
      if (t.t !== 'id' && t.t !== 'kw') this.fail(); // a keyword (Null, Like…) is a word, just not a type
      const type = t.t === 'id' && t.bare ? TYPE_WORDS.get(asciiLower(t.v)) : undefined;
      if (!type) this.err('badParameterType', t);
      this.p++;
      if (asciiLower(t.v) === 'text' && this.eatOp('(')) { // Access writes `Text (255)`: the size is not kept
        const size = this.tok;
        if (size.t !== 'num' || !/^\d+$/.test(size.v) || Number(size.v) < 1 || Number(size.v) > 255) this.err('badParameterType', size);
        this.p++;
        this.expectOp(')');
      }
      out.push(type.size ? { name: n.v, type: type.type, numberSize: type.size } : { name: n.v, type: type.type });
    } while (this.eatOp(','));
    this.expectOp(';');
    return out;
  }

  /** SELECT … {UNION [ALL] SELECT …} [ORDER BY …], at the top of a statement: the only place INTO is read. */
  private selectStatement(): Query['body'] {
    const first = this.selectCore(true);
    if (!this.unionAhead()) return { ...first, orderBy: ordinals(first.items, this.orderBy()) };
    if (this.into) this.fail(this.into);
    const parts = [first], all: boolean[] = [];
    while (this.unionAhead()) {
      this.eatOp(';');   // Access saves `SELECT … ;` before a UNION
      this.expectWord('union');
      all.push(this.eatWord('all'));
      parts.push(this.selectCore(false));
    }
    return { k: 'union', parts, all, orderBy: ordinals(first.items, this.orderBy(), true) };
  }

  /** At UNION, or at the `;` Access writes before one. */
  private unionAhead(): boolean { return this.isWord('union') || (this.isOp(';') && this.isWord('union', this.at(1))); }

  /** TRANSFORM (read) value [AS a] SELECT … [ORDER BY …] PIVOT e [AS a] [IN (literal, …)]; any other SELECT form is
   *  badCrosstab (B4 R8). */
  private crosstab(): CrosstabQuery {
    const value = this.expr();
    const valueAlias = this.eatWord('as') ? this.name().v : undefined;
    const head = this.at(1);
    if (this.isWord('select') && ['distinct', 'distinctrow', 'top'].some((w) => this.isWord(w, head))) this.err('badCrosstab', head);
    const core = this.selectCore(true);
    if (core.into !== undefined) this.err('badCrosstab', this.into!);
    if (this.isWord('union')) this.err('badCrosstab', this.tok);
    const select = { ...core, orderBy: this.orderBy() };
    if (!this.eatWord('pivot')) return this.tok.t === 'eof' || this.isOp(';') ? this.err('badCrosstab', this.tok) : this.fail();
    const at = topLevelIn(this.toks, this.p);
    const inTok = this.toks[at];
    const pivot = at < 0 ? this.expr() : this.expr([...this.toks.slice(0, at), { t: 'eof', v: '', start: inTok.start, end: inTok.end }]);
    const q: CrosstabQuery = { k: 'crosstab', value, ...(valueAlias !== undefined && { valueAlias }), select, pivot };
    if (this.eatWord('as')) q.pivotAlias = this.name().v;
    if (at >= 0) {
      if (this.p !== at) this.fail();
      this.p++;
      this.expectOp('(');
      q.headings = [];
      do {
        const t = this.tok;
        const h = this.expr();
        if (!isHeadingLiteral(h)) this.err('badCrosstab', t);
        q.headings.push(h);
      } while (this.eatOp(','));
      this.expectOp(')');
    }
    return q;
  }

  /** The expression parser's subquery hook: SELECT at the current token, one query level deeper. */
  subquery(): { q: SelectQuery; end: number } {
    this.reading = !writing;
    return this.nested(() => ({ q: this.select(), end: this.p }));
  }

  /** A subquery, a derived table or INSERT's source: one SELECT with its ORDER BY, without INTO. */
  private select(): SelectQuery {
    const q = this.selectCore(false);
    return { ...q, orderBy: ordinals(q.items, this.orderBy()) };
  }

  private selectCore(allowInto: boolean): SelectQuery {
    this.expectWord('select');
    const distinct = this.eatWord('distinct');
    const distinctRow = !distinct && this.eatWord('distinctrow');   // Access: one of the two, never both
    if (!distinct && !distinctRow) this.eatWord('all');   // SELECT ALL: the default
    let top: SelectQuery['top'];
    if (this.eatWord('top')) {
      const n = this.tok;
      if (n.t !== 'num' || !/^\d+$/.test(n.v) || !Number.isSafeInteger(Number(n.v)) || Number(n.v) < 1) this.fail();
      this.p++;
      top = { n: Number(n.v), percent: this.eatWord('percent') };
    }
    const items: SelectItem[] = [];
    do items.push(this.item()); while (this.eatOp(','));
    const intoTok = this.isWord('into') ? this.tok : undefined;
    let into: string | undefined;
    if (allowInto && this.eatWord('into')) into = this.table(this.name(), false);
    this.expectWord('from');
    const from = [this.from()];
    while (this.eatOp(',')) from.push(this.from());
    const q: SelectQuery = { k: 'select', distinct, ...(distinctRow && { distinctRow: true as const }), ...(top && { top }), items, from, groupBy: [], orderBy: [] };
    if (into !== undefined) q.into = into;
    if (this.eatWord('where')) q.where = this.expr();
    if (this.eatWord('group')) { this.expectWord('by'); q.groupBy = this.exprList(); }
    if (this.eatWord('having')) q.having = this.expr();
    this.into = intoTok; // after the derived tables and subqueries, which read their own SELECT
    return q;
  }

  private item(): SelectItem {
    if (this.eatOp('*')) return { all: true };
    if (this.isAllOf()) return { all: true, table: this.allOf() };
    const e = this.expr();
    return this.eatWord('as') ? { e, alias: this.name().v } : { e };
  }

  private orderBy(): OrderItem[] {
    if (!this.eatWord('order')) return [];
    this.expectWord('by');
    const out: OrderItem[] = [];
    do {
      const e = this.expr();
      const dir = this.eatWord('desc') ? 'desc' : 'asc';
      if (dir === 'asc') this.eatWord('asc');
      out.push({ e, dir });
    } while (this.eatOp(','));
    return out;
  }

  /** source {INNER | LEFT [OUTER] | RIGHT [OUTER] JOIN source ON e}: left-associative, each join one level deeper. */
  private from(): FromItem {
    let l = this.fromPrimary();
    let joins = 0;
    try {
      for (;;) {
        const t = this.tok;
        const kind: JoinKind | null = this.eatWord('inner') ? 'inner' : this.eatWord('left') ? 'left' : this.eatWord('right') ? 'right' : null;
        if (!kind) return l;
        if (kind !== 'inner') this.eatWord('outer');
        this.expectWord('join');
        this.enter(t);
        joins++;
        const r = this.fromPrimary();
        this.expectWord('on');
        l = { k: 'join', kind, l, r, on: this.expr() };
      }
    } finally { level -= joins; }
  }

  private fromPrimary(): FromItem {
    if (this.isOp('(')) {
      return this.nested(() => {
        this.p++;
        if (this.isWord('select')) {
          const q = this.select();
          this.expectOp(')');
          const as = this.eatWord('as');
          const named = as || (this.tok.t === 'id' && !(this.tok.bare && SQL_WORDS.has(asciiLower(this.tok.v))));
          return { k: 'derived', q, alias: named ? this.table(this.name(), false) : `Subquery${++derivedCount}` };   // Access names an unnamed derived table itself
        }
        const f = this.from();
        this.expectOp(')');
        return f;
      });
    }
    const name = this.table();
    const t = this.tok;
    if (this.eatWord('as') || (t.t === 'id' && !(t.bare && SQL_WORDS.has(asciiLower(t.v))) && !this.ownerAccess())) return { k: 'source', name, alias: this.table(this.name(), false) };
    return { k: 'source', name };
  }

  private insert(): Query['body'] {
    this.expectWord('into');
    const target = this.table();
    const columns: string[] = [];
    if (this.eatOp('(')) {
      do columns.push(this.name().v); while (this.eatOp(','));
      this.expectOp(')');
    }
    if (!this.eatWord('values')) return { k: 'insert', target, columns, source: this.select() };
    this.expectOp('(');
    const values = this.exprList();
    this.expectOp(')');
    return { k: 'insert', target, columns, source: { values } };
  }

  private update(): Query['body'] {
    const distinctRow = this.eatWord('distinctrow');
    let from = this.from();
    while (this.eatOp(',')) from = { k: 'join', kind: 'inner', l: from, r: this.from(), on: { k: 'bool', v: true } };   // Access: tables separated by commas, joined by the WHERE
    this.expectWord('set');
    const set: { target: Expr; value: Expr }[] = [];
    do {
      const n = this.name();
      let target: Expr = { k: 'id', name: n.v };
      if (this.eatOp('.') || this.eatOp('!')) {
        const f = this.tok;
        if (f.t !== 'id' || (!f.bare && f.v === '')) this.fail();
        this.p++;
        target = { k: 'id', name: f.v, table: this.table(n) };
      }
      this.expectOp('=');
      set.push({ target, value: this.expr() });
    } while (this.eatOp(','));
    const dr = distinctRow ? { distinctRow: true as const } : {};
    return this.eatWord('where') ? { k: 'update', ...dr, from, set, where: this.expr() } : { k: 'update', ...dr, from, set };
  }

  private delete(): Query['body'] {
    const distinctRow = this.eatWord('distinctrow');
    let target: string | undefined;
    if (!this.isWord('from')) {   // DELETE *, DELETE T.*, DELETE T.f1, T.f2 (the Query Builder's form: the whole record goes, the fields are not read)
      do {
        if (this.eatOp('*')) continue;
        if (this.isAllOf()) { target ??= this.allOf(); continue; }
        const n = this.name();
        if (this.eatOp('.') || this.eatOp('!')) this.name();   // T.f1, T.f2: the fields are not read; they name no table to delete from
      } while (this.eatOp(','));
    }
    this.expectWord('from');
    const from = this.from();
    const q: Query['body'] = { k: 'delete', ...(distinctRow && { distinctRow: true as const }), ...(target !== undefined && { target }), from };
    return this.eatWord('where') ? { ...q, where: this.expr() } : q;
  }
}

/** ORDER BY 2: the number of an output column (Access, in a UNION too). Taken as the column's expression, or in a UNION its name; a number that names no column, or a `*`, stays as written. */
function ordinals(items: SelectItem[], order: OrderItem[], union = false): OrderItem[] {
  return order.map((o) => {
    if (o.e.k !== 'num' || !/^\d+$/.test(o.e.v)) return o;
    const it = items[Number(o.e.v) - 1];
    if (!it || 'all' in it || it.e.k === 'num' && !union) return o;   // a number put here would be read again as a position (bind.ts)
    const name = it.alias ?? (it.e.k === 'id' ? it.e.name : undefined);
    if (union) return name === undefined ? o : { ...o, e: { k: 'id', name } };
    return { ...o, e: structuredClone(it.e) };
  });
}

const LITERALS = new Set<Expr['k']>(['num', 'str', 'date', 'bool', 'null']);
/** A column heading of PIVOT … IN (B4 R8): a literal, or `-` on a number (-1: literalOf's form). */
export const isHeadingLiteral = (h: Expr): boolean => LITERALS.has(h.k) || (h.k === 'un' && h.op === '-' && h.e.k === 'num' && !h.e.v.startsWith('-'));

/** Position of the first `In` at parenthesis depth 0 from `pos` to the statement's end (`;`), or -1: after PIVOT, its column headings list (Access
 *  reads `PIVOT x In (…)` so; the printer parenthesises a pivot expression that would read so). */
export function topLevelIn(toks: Token[], pos: number): number {
  for (let depth = 0, i = pos; toks[i].t !== 'eof'; i++) {
    const t = toks[i];
    if (t.t === 'op' && t.v === ';') return -1;
    if (t.t === 'op' && t.v === '(') depth++;
    else if (t.t === 'op' && t.v === ')') depth--;
    else if (depth === 0 && t.t === 'kw' && t.v === 'In') return i;
  }
  return -1;
}

/** Subquery hook of the expression parser: `toks[pos]` is SELECT; `end` is the closing parenthesis. */
const readSubquery = (toks: Token[], pos: number): { q: SelectQuery; end: number } => new SqlParser(toks, pos).subquery();

/** Expression options of the dialect, also used by the design grid cells (Field, Criteria, Update To…): qualified
 *  references, SQL words as stop words, subqueries read by this parser. */
export const QUERY_PARSE: ParseOptions = { qualified: true, stopWords: SQL_WORDS, subquery: readSubquery };

/** The dialect has no comments: two touching `-` become one `--` token, which no rule accepts, so it is refused where it
 *  stands (a double negation is written `- -`, as the printer does). */
function noComments(toks: Token[]): Token[] {
  const out: Token[] = [];
  for (const t of toks) {
    const prev = out[out.length - 1];
    if (t.t === 'op' && t.v === '-' && prev?.t === 'op' && prev.v === '-' && prev.end === t.start) out[out.length - 1] = { ...prev, v: '--', end: t.end };
    else out.push(t);
  }
  return out;
}

/** BaseCraft SQL -> query tree. Throws ExprSyntaxError (code, span in the text). */
export function parseSql(text: string): Query {
  try {
    return new SqlParser(noComments(tokenize(text)), 0).query();
  } finally { writing = false; derivedCount = 0; }
}
