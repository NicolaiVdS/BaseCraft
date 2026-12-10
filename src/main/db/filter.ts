// Filtres de la feuille de données : un critère canonique par champ (mode critère, le champ en sujet), combinés par And,
// compilés par compileSql (fonctions bc_*, valeurs en paramètres liés : une valeur n'est jamais du SQL).
import type { FieldFilter } from '../../shared/api';
import { ExprSyntaxError, type Expr } from '../../shared/expr/ast';
import { parseCanonical } from '../../shared/expr/parser';
import { compileSql, type SqlFragment } from '../../shared/expr/sql';
import { textKeyTable } from '../query/text-keys';
import { quoteIdent, sameName, type FieldDef, type FieldType, type NumberSize, type TableDesign } from '../../shared/field-types';

const invalid = (why: string): never => { throw new Error(`bc:invalidFilter ${why}`); };
/** A criterion that does not compile; an unknown function keeps its name (`bc:invalidFilter|unknownFunction|<name>`: R6, the renderer says Python). */
const refuse = (where: string, e: unknown): never => {
  if (e instanceof ExprSyntaxError && e.code === 'unknownFunction' && e.fn) throw new Error(`bc:invalidFilter|unknownFunction|${e.fn}`);
  return invalid(`${where}: ${e instanceof Error ? e.message : String(e)}`);
};

/** `locale`: the data region (text read as a number or a date). sql '' without a criterion nor `where`. `where`: an opening's
 *  Where Condition (compileWhere), ANDed with the criteria. Throws bc:invalidFilter for an unknown field, a criterion that does
 *  not parse, names an unknown field or exceeds SQLite's limits. */
export function compileFilter(design: TableDesign, filter: FieldFilter[], locale: string, where?: string, opts: FilterOptions = {}): SqlFragment {
  const fields = design.fields.map((x) => ({ name: x.name, type: x.props.type, numberSize: x.props.numberSize }));
  const parts = filter.map(({ field, criteria }) => {
    const fd = design.fields.find((x) => sameName(x.name, field)) ?? invalid(`field ${field}`);
    try {
      const e = parseCanonical(criteria, { criteria: true });
      const bc = (): SqlFragment => compileSql(e, { fields, subject: fd.name, locale });
      return (opts.native === false ? null : nativeCriterion(fd, e, opts.noIndex?.(fd, e) === true) ?? (opts.textKeys ? keyedEquals(design, fd, e, bc) : null)) ?? bc();
    } catch (e) {
      return refuse(field, e);
    }
  });
  if (where !== undefined) parts.push(compileWhere(fields, where, locale));
  return { sql: parts.map((p) => `(${p.sql})`).join(' AND '), params: parts.flatMap((p) => p.params) };
}

export interface FilterOptions {
  /** false: every criterion through bc_* (the reference the tests compare with). */
  native?: boolean;
  /** The caller builds the temp key tables the SQL names (text-keys.ts ensureTextKeys) before it runs it: a text equality may use one. */
  textKeys?: boolean;
  /**
   * The rows are read in an order the caller must keep, a derived table's (query/source.ts `filtered`: the datasheet, a form or a report over a query): true for a
   * criterion makes its native comparison carry a unary plus on the column (`+"b" > ?`), which stays native (no bc_* call) but stops SQLite from walking an index of
   * the filtered field, so the rows come in the order of the query read alone, as in 0.9.2 where every criterion was bc_*. `+x` has no affinity, and a column that
   * nativeCriterion reads holds only integers (or Null) as stored, so `+x op ?` compares the stored number with the bound one exactly as the INTEGER affinity did
   * (a Yes/No is 0, 1 or Null: likewise; every whole-number size and the AutoNumber too). A table's datasheet (db/rows.ts) leaves it unset: its order is explicit.
   */
  noIndex?: (field: FieldDef, criterion: Expr) => boolean;
}
/** `<text field> = "literal"` as `rowid IN (SELECT rid FROM <the field's key table> WHERE k = bc_gkey(?) UNION ALL <the rows with a character beyond printable ASCII, by bc_cmp>)`: the
 *  index of the key table serves the usual rows, where bc_cmp would read the text of every row. The key (bc_gkey) and the collator of bc_cmp do not give the same « equal » for
 *  every text (kana, ligatures, ignorable characters: 'ﬁ' = 'fi' for bc_cmp only), so the key decides only between printable ASCII texts, where the two agree (tested on generated
 *  texts in every sort order); a literal beyond ASCII is not keyed at all, and a row beyond it goes through bc_cmp. A table BaseCraft made (no field of another tool's), and the whole
 *  criterion only, never a part of an And / Or / Not (a Null row is False here, Null there: the same kept rows, not the same truth value). */
function keyedEquals(design: TableDesign, fd: FieldDef, e: Expr, bc: () => SqlFragment): SqlFragment | null {
  if ((fd.props.type !== 'shortText' && fd.props.type !== 'longText') || design.fields.some((x) => x.props.external === true)) return null;
  if (e.k !== 'bin' || e.op !== '=' || e.l.k !== 'subject' || e.r.k !== 'str' || !/^[ -~]*$/.test(e.r.v)) return null;
  const slow = bc();
  return {
    sql: `rowid IN (SELECT rid FROM temp.${quoteIdent(textKeyTable(design.name, fd.name))} WHERE k = bc_gkey(?) UNION ALL SELECT rowid FROM ${quoteIdent(design.name)} WHERE ${quoteIdent(fd.name)} GLOB '*[^ -~]*' AND (${slow.sql}))`,
    params: [e.r.v, ...slow.params],
  };
}
const INT_SIZES = new Set(['byte', 'integer', 'longInteger']);
const CMP = new Set(['=', '<>', '<', '<=', '>', '>=']);
/** A criterion on a whole-number field (AutoNumber, byte, integer, long integer) or a Yes/No field as SQLite's own comparison, so that the key or an index serves it,
 *  or null: bc_* then compiles it. Only what gives the same True, False or Null as bc_cmp for every stored value: the fields of a table BaseCraft created (not
 *  `external`), whose CHECK keeps integers (Yes/No: 0 or 1) or Null in the column (the rule of query/compile.ts nativeInt), against number literals (Yes/No: True,
 *  False), with = <> < <= > >=, Between, In, Is Null and And / Or / Not of these.
 *  ponytail: an external tool that turns the CHECK off can store a text there; an AutoNumber above 2^53 is compared exactly here, as a double by bc_*. */
function nativeCriterion(fd: FieldDef, e: Expr, noIndex = false): SqlFragment | null {
  const p = fd.props;
  const yn = p.type === 'yesNo';
  if (p.external === true || !(yn || p.type === 'autoNumber' || (p.type === 'number' && INT_SIZES.has(p.numberSize ?? 'longInteger')))) return null;
  const col = `${noIndex ? '+' : ''}${quoteIdent(fd.name)}`;
  const lit = (x: Expr): number | null => {
    if (yn) return x.k === 'bool' ? (x.v ? 1 : 0) : null;
    const neg = x.k === 'un' && x.op === '-';
    const n = x.k === 'num' ? Number(x.v) : neg && x.e.k === 'num' ? -Number(x.e.v) : NaN;
    return Number.isFinite(n) && Math.abs(n) <= 2 ** 53 ? n : null;
  };
  const go = (x: Expr): SqlFragment | null => {
    switch (x.k) {
      case 'bin': {
        if (x.op === 'And' || x.op === 'Or') {
          const a = go(x.l), b = go(x.r);
          return a && b ? { sql: `(${a.sql}) ${x.op === 'And' ? 'AND' : 'OR'} (${b.sql})`, params: [...a.params, ...b.params] } : null;
        }
        const v = x.l.k === 'subject' && CMP.has(x.op) ? lit(x.r) : null;
        return v === null || (yn && x.op !== '=' && x.op !== '<>') ? null : { sql: `${col} ${x.op} ?`, params: [v] };
      }
      case 'un': { const a = x.op === 'Not' ? go(x.e) : null; return a && { sql: `NOT (${a.sql})`, params: a.params }; }
      case 'between': {
        const lo = x.e.k === 'subject' && !yn ? lit(x.lo) : null, hi = lit(x.hi);
        return lo === null || hi === null || lo > hi ? null : { sql: `${col} ${x.not ? 'NOT ' : ''}BETWEEN ? AND ?`, params: [lo, hi] }; // bounds the wrong way round: Access puts them in order, bc_between does
      }
      case 'in': {
        const vs = x.e.k === 'subject' && !yn && x.list.length > 0 && x.list.length <= 500 ? x.list.map(lit) : [null];
        return vs.some((v) => v === null) ? null : { sql: `${col} ${x.not ? 'NOT ' : ''}IN (${vs.map(() => '?').join(', ')})`, params: vs as number[] };
      }
      case 'isnull': return x.e.k === 'subject' ? { sql: `${col} IS ${x.not ? 'NOT ' : ''}NULL`, params: [] } : null;
      default: return null;
    }
  };
  return go(e);
}

/** A record-level condition (an opening's Where Condition, canonical) over `fields`: compileSql without subject. Throws
 *  bc:invalidFilter when it does not parse, names an unknown field or holds a member (`[TempVars]![x]`: values only in SQL). */
export function compileWhere(fields: { name: string; type: FieldType; numberSize?: NumberSize }[], where: string, locale: string): SqlFragment {
  try {
    return compileSql(parseCanonical(where), { fields, locale });
  } catch (e) {
    return refuse('where', e);
  }
}
