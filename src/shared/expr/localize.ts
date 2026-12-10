// Forme affichée <-> forme canonique des expressions. Module pur.
// Affichée : noms et mots-clés dans la langue de l'interface ; décimale, séparateur de liste et ordre des dates dans la région.
import { fold } from '../fold';
import { ExprSyntaxError, type Expr } from './ast';
import type { LocaleInfo } from '../locale-format';
import { localeInfo, parseDateTime } from '../locale-format';
const EN_REGION = localeInfo('en-US');
import type { SelectQuery } from '../query/ast';
import { FR_ALIASES, FUNCTIONS, KEYWORDS, type KeywordName } from './catalog';
import { completeCriteria, type CriteriaType } from './criteria-text';
import { tokenize, type LexConfig } from './lexer';
import { MEMBER_ROOTS, type MemberRoot } from './members';
import {
  CANONICAL_DIALECT, hasAggregate, parseCanonical, parseTokens, sameTree, serializeCriteria, serializeWith, type Dialect, type ParseOptions,
} from './parser';

export interface DisplayContext { lang: 'fr' | 'en'; region: LocaleInfo }
/** `printSub`: canonical SQL of a subquery, kept as is inside the display form (needed with `subquery`).
 *  `aggregates` false: an aggregate (Sum, Count(*)…) is refused at entry with aggregateContext, the whole text as its span:
 *  a field or table rule, a default value, a filter has no group to evaluate it in (A3 and A5 leave it out). */
export type LocalizeOptions = Pick<ParseOptions, 'criteria' | 'functions' | 'qualified' | 'subquery' | 'fields'> & {
  printSub?: (q: SelectQuery) => string;
  aggregates?: boolean;
  /** A criterion only: the type of the field it is typed for (Access reads >=01/10/2026 as a date for a date, as a text for a text). Left out: read from what is typed. */
  fieldType?: CriteriaType;
};

export function listSeparator(region: LocaleInfo): ',' | ';' {
  return region.decimalSep === ',' ? ';' : ',';
}

/** Sans casse ni accents. */
const pad = (n: string | number): string => String(n).padStart(2, '0');

function names(lang: 'fr' | 'en'): { kw: [string, string][]; fn: [string, string][] } {
  const kw = Object.entries(KEYWORDS) as [KeywordName, { fr: string }][];
  return {
    kw: kw.map(([k, v]) => [k, lang === 'fr' ? v.fr : k]),
    fn: FUNCTIONS.map((f) => [f.name, lang === 'fr' ? f.fr : f.name]),
  };
}

/** `english`: a criterion also reads the English keywords in the French display (Like D*, Not Null, Is Null, Or), as Access's grid does. */
export function lexConfig(ctx: DisplayContext, english = false): LexConfig {
  const n = names(ctx.lang);
  return {
    keywords: new Map([...(english && ctx.lang === 'fr' ? n.kw.map(([canon]): [string, string] => [fold(canon), canon]) : []), ...n.kw.map(([canon, shown]): [string, string] => [fold(shown), canon])]),
    functions: new Map([...(ctx.lang === 'fr' ? Object.entries(FR_ALIASES).map(([alias, canon]) => [fold(alias), canon] as [string, string]) : []), ...n.fn.map(([canon, shown]) => [fold(shown), canon] as [string, string])]),
    fold,
    decimalSep: ctx.region.decimalSep,
    listSep: listSeparator(ctx.region),
    parseDate: (text) => parseDateTime(text, ctx.region) ?? (ctx.region.dateOrder.startsWith('M') ? null : parseDateTime(text, EN_REGION)),   // #12/31/2026# on a day-first PC: month first when the day cannot be 31 (as Access)
  };
}

function dialect(ctx: DisplayContext): Dialect {
  const n = names(ctx.lang);
  const kw = new Map(n.kw), fn = new Map(n.fn);
  const { decimalSep, dateOrder, dateSep } = ctx.region;
  return {
    kw: (k) => kw.get(k) ?? k,
    fn: (name) => fn.get(name) ?? name,
    num: (v) => v.replace('.', decimalSep),
    root: (r) => (ctx.lang === 'fr' ? MEMBER_ROOTS[r as MemberRoot].fr : r),
    // Format fixe (jj/mm/aaaa, mm/jj/aaaa ou aaaa/mm/jj ; HH:MM:SS), indépendant de la ponctuation que choisit Intl.
    date: (v) => {
      const [y, mo, d, h, mi, s] = v.split(/[- :]/);
      const day = { D: d, M: mo, Y: y };
      const date = [...dateOrder].map((c) => day[c as 'D' | 'M' | 'Y']).join(dateSep);
      return `#${date}${v.endsWith(' 00:00:00') ? '' : ` ${pad(h)}:${pad(mi)}:${pad(s)}`}#`;
    },
    sep: `${listSeparator(ctx.region)} `,
  };
}

/** Without `printSub`, a subquery read through `subquery` cannot be printed: a typed error on the whole text. */
function withPrinter(opts: LocalizeOptions, text: string): LocalizeOptions & { printSub: (q: SelectQuery) => string } {
  return {
    ...opts,
    printSub: opts.printSub ?? (() => { throw new ExprSyntaxError('subqueryNotAllowed', { start: 0, end: text.length }); }),
  };
}

/** Texte saisi -> forme canonique stockée (`ExprSyntaxError` dont les positions renvoient au texte saisi). */
export function toCanonical(display: string, ctx: DisplayContext, opts: LocalizeOptions = {}): string {
  const o = withPrinter(opts, display);
  // a criterion as Access completes it when the cell is left: wildcards -> Like "…", a date -> #…#, a text with spaces or hyphens -> "…" (criteria-text.ts)
  const kw = new Map(names(ctx.lang).kw);
  const complete = (force?: (operand: string) => boolean) => completeCriteria(display, (k) => kw.get(k) ?? k, ctx.region, o.fields, o.fieldType, force);
  const read = (text: string) => parseTokens(tokenize(text, lexConfig(ctx, o.criteria === true)), o);
  let e: Expr;
  try { e = read(o.criteria ? complete() : display); } catch (x) {
    if (!o.criteria || !(x instanceof ExprSyntaxError) || x.code === 'tooComplex') throw x;
    // a part that does not read is text, as Access takes it (A:B, 50%, 5€, a[, Et): only the parts that fail alone
    const fails = (operand: string): boolean => { try { read(operand); return false; } catch { return true; } };
    try { e = read(complete(fails)); } catch { throw x; }
  }
  if (o.aggregates === false && hasAggregate(e)) throw new ExprSyntaxError('aggregateContext', { start: 0, end: display.length });
  return o.criteria ? serializeCriteria(e, o) : serializeWith(e, { ...CANONICAL_DIALECT, sub: o.printSub });
}

/** Forme canonique stockée -> texte affiché. Un critère s'affiche sans son sujet implicite ; une sous-requête reste en SQL
 *  canonique (`printSub`). */
export function toDisplay(canonical: string, ctx: DisplayContext, opts: LocalizeOptions = {}): string {
  opts = withPrinter(opts, canonical);
  const e = parseCanonical(canonical, opts);
  const out = serializeWith(e, { ...dialect(ctx), sub: opts.printSub }, opts.criteria);
  // Garde-fou : le texte affiché doit se relire en la même expression.
  if (opts.criteria && !sameTree(parseTokens(tokenize(out, lexConfig(ctx)), opts), e)) throw new ExprSyntaxError('unexpectedToken', { start: 0, end: out.length });
  return out;
}
