// "DB constraints from front-end rules" (G6): the rules BaseCraft keeps in its own front end (Required, Allow Zero Length, Validation Rule, table Validation Rule, unique
// indexes, Limit To List lookups, Default Value) as a SQL script for the server tables, so that they hold for a browser client too (Python and macros in the browser can be
// bypassed). The script is shown for review, never run. Expressions are translated from the canonical tree; what cannot be translated is listed, never guessed. Pure module.
import { ExprSyntaxError, type Expr } from '../expr/ast';
import { parseCanonical } from '../expr/parser';
import { sameName, type FieldDef, type FieldProps, type TableDesign } from '../field-types';

export type SqlDialect = 'postgres' | 'sqlserver';
export interface ConstraintTable { /** the name in BaseCraft */ name: string; /** the table on the server (default: `name`) */ remote?: string; schema?: string; design: TableDesign }
export interface ConstraintInput {
  dialect: SqlDialect;
  /** the tables to write constraints for */ tables: ConstraintTable[];
  /** every server table of the base (a lookup's parent is found here); default: `tables` */ all?: ConstraintTable[];
  /** the web whitelist's table rights, written as GRANT templates (roles are database roles by default) */
  grants?: { table: string; select: string[]; insert: string[]; update: string[]; delete: string[] }[];
}
export interface Untranslated { table: string; field?: string; what: 'validationRule' | 'tableRule' | 'defaultValue' | 'lookup' | 'index'; text: string; reason: string }
export interface ConstraintScript { sql: string; statements: number; untranslated: Untranslated[] }

class Skip extends Error {}
const skip = (why: string): never => { throw new Skip(why); };

// ---- identifiers and literals ----
const quote = (d: SqlDialect, s: string) => (d === 'postgres' ? `"${s.replace(/"/g, '""')}"` : `[${s.replace(/]/g, ']]')}]`);
const strLit = (d: SqlDialect, s: string) => (d === 'postgres' ? `'${s.replace(/'/g, "''")}'` : `N'${s.replace(/'/g, "''")}'`);
const isoT = (v: string) => v.replace(' ', 'T');
const dateLit = (d: SqlDialect, v: string) => (d === 'postgres' ? `TIMESTAMP '${v}'` : `CAST('${isoT(v)}' AS datetime2)`);

type Kind = 'text' | 'num' | 'date' | 'bool' | 'unknown';
interface Ctx { d: SqlDialect; fields: FieldDef[]; subject?: { sql: string; field: FieldDef } }

const TEXT_TYPES = new Set(['shortText', 'longText', 'hyperlink']);
const kindOfType = (p: FieldProps): Kind => (TEXT_TYPES.has(p.type) ? 'text' : p.type === 'dateTime' ? 'date' : p.type === 'yesNo' ? 'bool' : p.type === 'attachment' ? 'unknown' : 'num');
const TEXT_FUNCS = new Set(['left', 'right', 'mid', 'trim', 'ltrim', 'rtrim', 'ucase', 'lcase', 'space', 'string', 'chr', 'cstr', 'format', 'replace', 'str']);
function kind(e: Expr, c: Ctx): Kind {
  switch (e.k) {
    case 'str': return 'text';
    case 'num': return 'num';
    case 'date': return 'date';
    case 'bool': return 'bool';
    case 'id': { const f = c.fields.find((x) => sameName(x.name, e.name)); return f ? kindOfType(f.props) : 'unknown'; }
    case 'subject': return c.subject ? kindOfType(c.subject.field.props) : 'unknown';
    case 'call': return TEXT_FUNCS.has(e.name.toLowerCase()) ? 'text' : /^(len|abs|int|fix|round|sgn|sqr|year|month|day|instr)$/i.test(e.name) ? 'num' : e.name.toLowerCase() === 'iif' || e.name.toLowerCase() === 'nz' ? kind(e.args[1] ?? { k: 'null' }, c) : 'unknown';
    case 'bin': return e.op === '&' ? 'text' : ['=', '<>', '<', '<=', '>', '>=', 'And', 'Or', 'Xor'].includes(e.op) ? 'bool' : 'num';
    case 'like': case 'between': case 'in': case 'isnull': return 'bool';
    default: return 'unknown';
  }
}

/** A value operand; `cond` below turns a Yes/No value into a condition (SQL Server has no boolean expression type). */
function val(e: Expr, c: Ctx): string {
  const d = c.d;
  switch (e.k) {
    case 'num': return e.v;
    case 'str': return strLit(d, e.v);
    case 'date': return dateLit(d, e.v);
    case 'bool': return d === 'postgres' ? (e.v ? 'true' : 'false') : e.v ? '1' : '0';
    case 'null': return 'NULL';
    case 'id': {
      const f = c.fields.find((x) => sameName(x.name, e.name));
      if (!f) return skip(`the field [${e.name}] is not in the table`);
      if (e.table) return skip('a qualified field name');
      return quote(d, f.name);
    }
    case 'subject': return c.subject ? c.subject.sql : skip('no field to apply the rule to');
    case 'un': return e.op === '-' ? `(-${val(e.e, c)})` : `(NOT ${cond(e.e, c)})`;
    case 'bin': return bin(e, c);
    case 'like': return like(e, c);
    case 'between': {
      const t = kind(e.e, c) === 'text' && d === 'postgres';
      const f = (x: Expr) => (t ? `lower(${val(x, c)})` : val(x, c));
      return `(${f(e.e)} ${e.not ? 'NOT ' : ''}BETWEEN ${f(e.lo)} AND ${f(e.hi)})`;
    }
    case 'in': {
      const t = kind(e.e, c) === 'text' && d === 'postgres';
      const f = (x: Expr) => (t ? `lower(${val(x, c)})` : val(x, c));
      return `(${f(e.e)} ${e.not ? 'NOT ' : ''}IN (${e.list.map(f).join(', ')}))`;
    }
    case 'isnull': return `(${val(e.e, c)} IS ${e.not ? 'NOT ' : ''}NULL)`;
    case 'call': return call(e, c);
    case 'member': return skip('it reads a form, a report or a temporary variable, which the server does not have');
    case 'sub': case 'inSub': return skip('it contains a subquery');
    default: return skip('this expression form');
  }
}

/** A Yes/No operand used as a condition. */
function cond(e: Expr, c: Ctx): string {
  // T-SQL has no boolean value: an IIf whose branches are conditions is written with AND / OR
  if (c.d === 'sqlserver' && e.k === 'call' && /^iif$/i.test(e.name) && e.args.length === 3 && kind(e.args[1]!, c) === 'bool' && kind(e.args[2]!, c) === 'bool') {
    const [q, a, b] = e.args.map((x) => cond(x, c));
    return `((${q} AND ${a}) OR (NOT ${q} AND ${b}))`;
  }
  const s = val(e, c);
  if (c.d === 'postgres') return s;
  return e.k === 'id' || e.k === 'subject' || e.k === 'bool' || (e.k === 'call' && kind(e, c) === 'bool' && !/^isnull$/i.test(e.name)) ? `(${s} = 1)` : s;
}

function bin(e: Extract<Expr, { k: 'bin' }>, c: Ctx): string {
  const d = c.d, pg = d === 'postgres';
  const op = e.op;
  if (op === 'And' || op === 'Or') return `(${cond(e.l, c)} ${op.toUpperCase()} ${cond(e.r, c)})`;
  if (op === 'Eqv' || op === 'Imp') return skip(`the ${op} operator`);
  if (op === 'Xor') { const a = cond(e.l, c), b = cond(e.r, c); return `((${a} OR ${b}) AND NOT (${a} AND ${b}))`; }
  if (['=', '<>', '<', '<=', '>', '>='].includes(op)) {
    const text = (kind(e.l, c) === 'text' || kind(e.r, c) === 'text') && pg; // Access compares text without case; SQL Server's default collation does too
    const f = (x: Expr) => (text ? `lower(${val(x, c)})` : val(x, c));
    const sql = op === '<>' ? '<>' : op;
    if (e.l.k === 'null' || e.r.k === 'null') return skip('a comparison with Null (use Is Null)');
    return `(${f(e.l)} ${sql} ${f(e.r)})`;
  }
  const l = val(e.l, c), r = val(e.r, c);
  switch (op) {
    case '&': return pg ? `(coalesce((${l})::text, '') || coalesce((${r})::text, ''))` : `(ISNULL(CAST(${l} AS nvarchar(max)), N'') + ISNULL(CAST(${r} AS nvarchar(max)), N''))`;
    case '^': return `power(${l}, ${r})`;
    case '\\': return pg ? `div((${l})::numeric, (${r})::numeric)` : `(CAST(${l} AS bigint) / CAST(${r} AS bigint))`;
    case 'Mod': return pg ? `mod(${l}, ${r})` : `(${l} % ${r})`;
    case '/': return pg ? `((${l})::numeric / (${r}))` : `(CAST(${l} AS float) / ${r})`;
    case '+': return kind(e.l, c) === 'text' || kind(e.r, c) === 'text' ? (pg ? `(${l} || ${r})` : `(${l} + ${r})`) : `(${l} + ${r})`;
    default: return `(${l} ${op} ${r})`;
  }
}

function like(e: Extract<Expr, { k: 'like' }>, c: Ctx): string {
  if (e.pattern.k !== 'str') return skip('a Like pattern that is not a text constant');
  const p = e.pattern.v;
  if (p.includes('#')) skip('the Like wildcard # (one digit) has no equivalent');
  if (c.d === 'postgres' && /\[[^\]]*\]/.test(p)) skip('a Like character list [..] has no equivalent in PostgreSQL LIKE');
  let out = '';
  for (let i = 0; i < p.length; i++) {
    const ch = p[i]!;
    if (ch === '[' && c.d === 'sqlserver') { const j = p.indexOf(']', i); out += p.slice(i, j < 0 ? p.length : j + 1); i = j < 0 ? p.length : j; continue; }
    out += ch === '*' ? '%' : ch === '?' ? '_' : ch === '%' || ch === '_' || ch === '\\' ? `\\${ch}` : ch;
  }
  const op = c.d === 'postgres' ? (e.not ? 'NOT ILIKE' : 'ILIKE') : e.not ? 'NOT LIKE' : 'LIKE';
  return `(${val(e.e, c)} ${op} ${strLit(c.d, out)} ESCAPE '\\')`;
}

function call(e: Extract<Expr, { k: 'call' }>, c: Ctx): string {
  const pg = c.d === 'postgres';
  const n = e.name.toLowerCase();
  const a = e.args.map((x) => val(x, c));
  const need = (min: number, max = min) => { if (a.length < min || a.length > max) skip(`${e.name} with ${a.length} argument(s)`); };
  switch (n) {
    case 'len': need(1); return pg ? `length(${a[0]})` : `LEN(${a[0]})`;
    case 'left': case 'right': need(2); return `${n}(${a[0]}, ${a[1]})`;
    case 'mid': need(2, 3); return pg ? `substr(${a.join(', ')})` : `SUBSTRING(${a[0]}, ${a[1]}, ${a[2] ?? `LEN(${a[0]})`})`;
    case 'ucase': need(1); return pg ? `upper(${a[0]})` : `UPPER(${a[0]})`;
    case 'lcase': need(1); return pg ? `lower(${a[0]})` : `LOWER(${a[0]})`;
    case 'trim': need(1); return pg ? `btrim(${a[0]})` : `LTRIM(RTRIM(${a[0]}))`;
    case 'ltrim': need(1); return pg ? `ltrim(${a[0]})` : `LTRIM(${a[0]})`;
    case 'rtrim': need(1); return pg ? `rtrim(${a[0]})` : `RTRIM(${a[0]})`;
    case 'abs': need(1); return `abs(${a[0]})`;
    case 'int': need(1); return pg ? `floor(${a[0]})` : `FLOOR(${a[0]})`;
    case 'fix': need(1); return pg ? `trunc(${a[0]})` : `ROUND(${a[0]}, 0, 1)`;
    case 'round': need(1, 2); return pg ? `round((${a[0]})::numeric${a[1] ? `, ${a[1]}` : ''})` : `ROUND(${a[0]}, ${a[1] ?? '0'})`;
    case 'sgn': need(1); return pg ? `sign(${a[0]})` : `SIGN(${a[0]})`;
    case 'sqr': need(1); return pg ? `sqrt(${a[0]})` : `SQRT(${a[0]})`;
    case 'nz': need(2); return `coalesce(${a[0]}, ${a[1]})`; // Nz(v) alone gives 0 or '' by type: not guessed
    case 'iif': need(3); return `(CASE WHEN ${cond(e.args[0]!, c)} THEN ${a[1]} ELSE ${a[2]} END)`;
    case 'isnull': need(1); return `(${a[0]} IS NULL)`;
    case 'year': case 'month': case 'day': need(1); return pg ? `extract(${n} from ${a[0]})::int` : `${n.toUpperCase()}(${a[0]})`;
    case 'date': need(0); return pg ? 'current_date' : 'CAST(SYSDATETIME() AS date)';
    case 'now': need(0); return pg ? 'localtimestamp' : 'SYSDATETIME()';
    case 'instr': need(2); return pg ? `strpos(lower(${a[0]}), lower(${a[1]}))` : `CHARINDEX(${a[1]}, ${a[0]})`;
    default: return skip(`the function ${e.name} has no translation`);
  }
}

/** The SQL of a rule (a condition) or a default (a value). Throws Skip. */
function translate(text: string, mode: 'criteria' | 'condition' | 'value', ctx: Ctx): string {
  let e: Expr;
  try { e = parseCanonical(text, mode === 'criteria' ? { criteria: true } : {}); } catch (x) { return skip(x instanceof ExprSyntaxError ? `the expression does not parse (${x.code}); a Python function cannot run on the server` : 'the expression does not parse'); }
  return mode === 'value' ? val(e, ctx) : cond(e, ctx);
}

// ---- the script ----
const identPart = (s: string) => s.replace(/[^\p{L}\p{N}_]/gu, '_');
const textType = (p: FieldProps) => TEXT_TYPES.has(p.type);

export function generateConstraints(input: ConstraintInput): ConstraintScript {
  const d = input.dialect, pg = d === 'postgres';
  const all = input.all ?? input.tables;
  const out: string[] = [];
  const untranslated: Untranslated[] = [];
  let statements = 0;
  const used = new Set<string>();
  const nameOf = (kindText: string, table: string, field?: string) => {
    const max = pg ? 63 : 128;
    const base = `bc_${kindText}_${identPart(table)}${field ? `_${identPart(field)}` : ''}`.slice(0, max - 3);
    let n = base, i = 2;
    while (used.has(n.toLowerCase())) n = `${base}_${i++}`;
    used.add(n.toLowerCase());
    return n;
  };
  const target = (t: ConstraintTable) => (t.schema ?? (pg ? 'public' : 'dbo')) === '' ? quote(d, t.remote ?? t.name) : `${quote(d, t.schema ?? (pg ? 'public' : 'dbo'))}.${quote(d, t.remote ?? t.name)}`;
  const stmt = (s: string) => { out.push(s); statements++; };
  const columnType = (p: FieldProps): string => (pg ? pgType(p) : msType(p));

  out.push(`-- BaseCraft: database constraints for the web (${pg ? 'PostgreSQL' : 'SQL Server'}).`,
    '-- Generated from the rules BaseCraft keeps in its front end. Review every statement before running it: nothing here has been run.',
    '-- A statement fails when rows already in the table break the rule: fix the data first (or add NOT VALID on PostgreSQL, WITH NOCHECK on SQL Server).',
    pg ? '-- Run it in a transaction (BEGIN; ... COMMIT;) as the table owner.' : '-- Run it as the table owner.', '');

  for (const t of input.tables) {
    const des = t.design, tgt = target(t);
    const lines: string[] = [];
    const add = (s: string) => { lines.push(s); statements++; };
    const miss = (u: Omit<Untranslated, 'table'>) => untranslated.push({ table: t.name, ...u });
    const fields = des.fields;
    for (const fd of fields) {
      const p = fd.props, col = quote(d, fd.name);
      if (p.type === 'autoNumber' || p.type === 'attachment' || p.calculated) continue;
      if (p.required && !p.primaryKey && p.type !== 'yesNo') add(pg ? `ALTER TABLE ${tgt} ALTER COLUMN ${col} SET NOT NULL;` : `ALTER TABLE ${tgt} ALTER COLUMN ${col} ${columnType(p)} NOT NULL;`);
      if (p.allowZeroLength === false && textType(p)) add(`ALTER TABLE ${tgt} ${pg ? '' : 'WITH CHECK '}ADD CONSTRAINT ${quote(d, nameOf('nz', t.name, fd.name))} CHECK (${col} <> ${strLit(d, '')});`);
      if (p.defaultValue) {
        try {
          const sql = translate(p.defaultValue, 'value', { d, fields: [] });
          add(pg ? `ALTER TABLE ${tgt} ALTER COLUMN ${col} SET DEFAULT ${sql};` : `ALTER TABLE ${tgt} ADD CONSTRAINT ${quote(d, nameOf('df', t.name, fd.name))} DEFAULT (${sql}) FOR ${col};`);
        } catch (x) { if (!(x instanceof Skip)) throw x; miss({ field: fd.name, what: 'defaultValue', text: p.defaultValue, reason: x.message }); }
      }
      if (p.validationRule) {
        try {
          const sql = translate(p.validationRule, 'criteria', { d, fields, subject: { sql: col, field: fd } });
          add(`ALTER TABLE ${tgt} ${pg ? '' : 'WITH CHECK '}ADD CONSTRAINT ${quote(d, nameOf('chk', t.name, fd.name))} CHECK (${sql});${p.validationText ? ` -- ${p.validationText.replace(/\s+/g, ' ')}` : ''}`);
        } catch (x) { if (!(x instanceof Skip)) throw x; miss({ field: fd.name, what: 'validationRule', text: p.validationRule, reason: x.message }); }
      }
      const lk = p.lookup;
      if (lk?.limitToList) {
        if (lk.kind === 'values') {
          const count = lk.columnCount ?? 1, bound = (lk.boundColumn ?? 1) - 1;
          const rows = lk.values.slice(lk.columnHeads ? count : 0).filter((_, i) => i % count === bound);
          const numeric = !textType(p);
          if (!rows.length) miss({ field: fd.name, what: 'lookup', text: '(empty list)', reason: 'the value list is empty' });
          else if (numeric && rows.some((v) => !/^-?\d+(\.\d+)?$/.test(v.trim()))) miss({ field: fd.name, what: 'lookup', text: rows.join('; '), reason: 'a value of the list is not a number' });
          else {
            const list = rows.map((v) => (numeric ? v.trim() : strLit(d, v))).join(', ');
            const colExpr = pg && !numeric ? `lower(${col})` : col;
            const items = pg && !numeric ? rows.map((v) => `lower(${strLit(d, v)})`).join(', ') : list;
            add(`ALTER TABLE ${tgt} ${pg ? '' : 'WITH CHECK '}ADD CONSTRAINT ${quote(d, nameOf('list', t.name, fd.name))} CHECK (${colExpr} IN (${items}));`);
          }
        } else if (lk.kind === 'table') {
          const parent = all.find((x) => sameName(x.name, lk.table));
          const pf = parent && (lk.boundField ? parent.design.fields.find((x) => sameName(x.name, lk.boundField!)) : parent.design.fields[(lk.boundColumn ?? 1) - 1]);
          if (!parent || !pf) miss({ field: fd.name, what: 'lookup', text: lk.table, reason: parent ? 'the bound column of the Row Source is not a field of that table' : 'the Row Source is not a table of this base on the server (a query, SQL text or a local table)' });
          else add(`ALTER TABLE ${tgt} ${pg ? '' : 'WITH CHECK '}ADD CONSTRAINT ${quote(d, nameOf('fk', t.name, fd.name))} FOREIGN KEY (${col}) REFERENCES ${target(parent)} (${quote(d, pf.name)}); -- needs a primary key or unique constraint on ${pf.name}`);
        } else miss({ field: fd.name, what: 'lookup', text: `field list of ${lk.table}`, reason: 'a field list is not a set of values' });
      }
      if (p.indexed === 'yesNoDuplicates' && !p.primaryKey) {
        const n = quote(d, nameOf('uq', t.name, fd.name));
        if (pg || p.required) add(`ALTER TABLE ${tgt} ADD CONSTRAINT ${n} UNIQUE (${col});`);
        else add(`CREATE UNIQUE INDEX ${n} ON ${tgt} (${col}) WHERE ${col} IS NOT NULL; -- Access allows several empty values: the index ignores NULL`);
      }
    }
    for (const ix of des.indexes ?? []) {
      if (!ix.unique) continue;
      const cols = ix.fields.map((f) => fields.find((x) => sameName(x.name, f.name))).filter((x): x is FieldDef => !!x);
      if (cols.length !== ix.fields.length) { miss({ what: 'index', text: ix.name, reason: 'a field of the index is not in the table' }); continue; }
      const n = quote(d, nameOf('uq', t.name, ix.name));
      const list = cols.map((f) => quote(d, f.name)).join(', ');
      if (pg || cols.every((f) => f.props.required || f.props.primaryKey)) add(`ALTER TABLE ${tgt} ADD CONSTRAINT ${n} UNIQUE (${list});`);
      else add(`CREATE UNIQUE INDEX ${n} ON ${tgt} (${list}) WHERE ${cols.map((f) => `${quote(d, f.name)} IS NOT NULL`).join(' AND ')};`);
    }
    if (des.validationRule) {
      try {
        const sql = translate(des.validationRule, 'condition', { d, fields });
        add(`ALTER TABLE ${tgt} ${pg ? '' : 'WITH CHECK '}ADD CONSTRAINT ${quote(d, nameOf('chk', t.name))} CHECK (${sql});${des.validationText ? ` -- ${des.validationText.replace(/\s+/g, ' ')}` : ''}`);
      } catch (x) { if (!(x instanceof Skip)) throw x; miss({ what: 'tableRule', text: des.validationRule, reason: x.message }); }
    }
    out.push(`-- ${t.name}`, ...(lines.length ? lines : ['-- (no rule to copy)']), '');
  }

  if (untranslated.length) {
    out.push('-- Not translated (write them by hand, or leave them to the application):');
    for (const u of untranslated) out.push(`--   ${u.table}${u.field ? `.${u.field}` : ''} ${u.what}: ${u.text.replace(/\s+/g, ' ')} -- ${u.reason}`);
    out.push('');
  }

  // grants and row level security: templates only, commented out
  out.push('-- ---------------------------------------------------------------------------', '-- Templates (commented out): rights and row level security. Adapt, then uncomment.', '-- The web whitelist limits what the application shows; the database is what holds when the application is bypassed.', '');
  for (const t of input.tables) {
    const tgt = target(t), name = t.remote ?? t.name;
    const g = input.grants?.find((x) => sameName(x.table, t.name));
    if (g) for (const [right, roles] of [['SELECT', g.select], ['INSERT', g.insert], ['UPDATE', g.update], ['DELETE', g.delete]] as const) {
      const rs = roles.filter((r) => r !== '*');
      if (rs.length) out.push(`-- GRANT ${right} ON ${tgt} TO ${rs.map((r) => quote(d, r)).join(', ')};`);
      if (roles.includes('*')) out.push(`-- GRANT ${right} ON ${tgt} TO <a role every web account belongs to>;`);
    }
    const owner = t.design.fields.find((f) => /^(owner|user|username|login|created_?by|author|assigned_?to)\w*$/i.test(f.name) && textType(f.props))?.name ?? 'owner_column';
    if (pg) {
      out.push(`-- ALTER TABLE ${tgt} ENABLE ROW LEVEL SECURITY;`, `-- ALTER TABLE ${tgt} FORCE ROW LEVEL SECURITY;`,
        `-- CREATE POLICY ${quote(d, `${identPart(name)}_own_rows`)} ON ${tgt} USING (${quote(d, owner)} = current_user) WITH CHECK (${quote(d, owner)} = current_user);`);
    } else {
      const fn = `[Security].[bc_${identPart(name)}_rows]`;
      out.push(`-- CREATE SCHEMA [Security];  -- once`, `-- CREATE FUNCTION ${fn}(@owner AS nvarchar(255)) RETURNS TABLE WITH SCHEMABINDING AS RETURN SELECT 1 AS ok WHERE @owner = USER_NAME() OR IS_MEMBER('db_owner') = 1;`,
        `-- CREATE SECURITY POLICY [Security].[bc_${identPart(name)}_policy] ADD FILTER PREDICATE ${fn}(${quote(d, owner)}) ON ${tgt}, ADD BLOCK PREDICATE ${fn}(${quote(d, owner)}) ON ${tgt} AFTER INSERT, ADD BLOCK PREDICATE ${fn}(${quote(d, owner)}) ON ${tgt} AFTER UPDATE WITH (STATE = ON);`);
    }
    out.push('');
  }
  return { sql: out.join('\n').trimEnd() + '\n', statements, untranslated };
}

// the column type of a field, for ALTER COLUMN ... NOT NULL on SQL Server and as a reminder: the same mapping as the migration wizard (connectors/*/ddl.ts)
const NUM_PG: Record<string, string> = { byte: 'smallint', integer: 'smallint', longInteger: 'integer', single: 'real', double: 'double precision' };
const NUM_MS: Record<string, string> = { byte: 'tinyint', integer: 'smallint', longInteger: 'int', single: 'real', double: 'float' };
const clamp = (v: number | undefined, def: number, min: number, max: number) => { const n = v ?? def; return Number.isInteger(n) && n >= min && n <= max ? n : def; };
function pgType(p: FieldProps): string {
  switch (p.type) {
    case 'shortText': return `varchar(${clamp(p.size, 255, 1, 255)})`;
    case 'number': return p.numberSize === 'decimal' ? `numeric(${clamp(p.precision, 18, 1, 28)},${clamp(p.scale, 0, 0, 28)})` : NUM_PG[p.numberSize ?? 'longInteger'] ?? 'integer';
    case 'currency': return 'numeric(19,4)';
    case 'dateTime': return 'timestamp(0)';
    case 'yesNo': return 'boolean';
    default: return 'text';
  }
}
function msType(p: FieldProps): string {
  switch (p.type) {
    case 'shortText': return `nvarchar(${clamp(p.size, 255, 1, 255)})`;
    case 'number': return p.numberSize === 'decimal' ? `decimal(${clamp(p.precision, 18, 1, 28)},${clamp(p.scale, 0, 0, 28)})` : NUM_MS[p.numberSize ?? 'longInteger'] ?? 'int';
    case 'currency': return 'money';
    case 'dateTime': return 'datetime2(0)';
    case 'yesNo': return 'bit';
    default: return 'nvarchar(max)';
  }
}
