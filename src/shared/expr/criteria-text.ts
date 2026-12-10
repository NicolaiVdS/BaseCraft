// A criterion as Access completes it when the cell is left: D* -> Like "D*", >=01/10/2026 -> >=#01/10/2026#, Paris Lyon -> "Paris Lyon",
// L'Oréal -> "L'Oréal". What Application.BuildCriteria(field, type, text) gives is the reference (measured on a French PC, see
// criteria-access.fr.json). A text-to-text rewrite done before the lexer, so that every place that takes a criterion shares it. Pure module.
import { ExprSyntaxError } from './ast';
import type { LocaleInfo } from '../locale-format';
import { parseDateTime } from '../locale-format';

/** What the field holds, as far as a criterion cares: Text and Memo (hyperlink too), Number and Currency, Date/Time, Yes/No. */
export type CriteriaType = 'text' | 'number' | 'date' | 'yesNo';
/** The criteria type of a field type (undefined: read from what is typed). */
export const criteriaTypeOf = (t: string | undefined): CriteriaType | undefined =>
  t === 'shortText' || t === 'longText' || t === 'hyperlink' ? 'text' : t === 'number' || t === 'currency' || t === 'autoNumber' ? 'number' : t === 'dateTime' ? 'date' : t === 'yesNo' ? 'yesNo' : undefined;

interface Words { not: string[]; like: string[]; and: string[]; or: string[]; between: string[]; likeShown: string; notShown: string }

const DATE_SHAPE = /^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp][Mm])?)?$|^\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp][Mm])?$/;
const STRICT_DATE = /^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$/;   // d/m/yyyy: nobody means a division of three numbers
const WILD = /[*?]/;
const OPS = /^(<=|>=|<>|=>|=<|==|<|>|=)\s*/;
const OP_FIX: Record<string, string> = { '=>': '>', '=<': '<', '==': '=' };   // as BuildCriteria reads them
const BARE_TEXT = /^\p{L}[\p{L}\p{N}_ '\/\\°-]*$/u;       // words, spaces, hyphen, slash, backslash, apostrophe: one text (A-B, Paris Lyon, L'Oréal)
const q = (s: string): string => `"${s.replace(/"/g, '""')}"`;

/** Splits at the top level (outside "…", […], #…#, (…)) into atoms, with their positions. Null when a quote or bracket is not closed. */
function atoms(text: string): { s: string; a: number; b: number }[] | null {
  const out: { s: string; a: number; b: number }[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    if (/\s/.test(text[i]!)) { i++; continue; }
    const a = i;
    let depth = 0;
    while (i < n && (depth > 0 || !/\s/.test(text[i]!))) {
      const c = text[i]!;
      if (c === '"') { i++; while (i < n && !(text[i] === '"' && text[i + 1] !== '"')) i += text[i] === '"' ? 2 : 1; if (i >= n) return null; }
      else if (c === '[') { const k = text.indexOf(']', i); if (k >= 0) i = k; /* a lone [ is text */ }
      else if (c === '#') { const k = text.indexOf('#', i + 1); if (k < 0) { /* a lone # is text */ } else i = k; }
      else if (c === '(') depth++;
      else if (c === ')' && depth > 0) depth--;
      i++;
    }
    out.push({ s: text.slice(a, i), a, b: i });
  }
  return out;
}

/** d/m/yyyy in the region's order, else the other order (BuildCriteria: 12/31/2026 is December 31 on a French PC), y/m/d; null when no order makes a day. */
function dateOf(r: string, region: LocaleInfo): string | null {
  const ymd = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(\s.*)?$/.exec(r);
  if (ymd) return parseDateTime(`${ymd[1]}-${ymd[2]!.padStart(2, '0')}-${ymd[3]!.padStart(2, '0')}${ymd[4] ?? ''}`, region) ? `${ymd[1]}-${ymd[2]!.padStart(2, '0')}-${ymd[3]!.padStart(2, '0')}${ymd[4] ?? ''}` : null;
  if (parseDateTime(r, region)) return r;
  const m = /^(\d{1,2})([/.-])(\d{1,2})([/.-]\d{1,4}.*)$/.exec(r);
  if (m && parseDateTime(`${m[3]}${m[2]}${m[1]}${m[4]}`, region)) return `${m[3]}${m[2]}${m[1]}${m[4]}`;
  return null;
}
const YES = /^(oui|yes|on|true|vrai)$/i, NO = /^(non|no|off|false|faux)$/i;

/** One value of an operand (what follows the operator, or a side of Between) completed for the field's type. `like`: a wildcard may make it a Like. */
function value(r: string, o: { type?: CriteriaType; region: LocaleInfo; fields: readonly string[] | undefined; like: boolean; op: string }, span: { start: number; end: number }): string | null {
  const { type, region } = o;
  if (r === '') return null;
  if (type === 'text' && /^#/.test(r) && !WILD.test(r)) return q(r);                       // #01/10/2026# typed in a text field is its text
  if (/^["[(#]/.test(r) && !(type === 'text' && /^#/.test(r)) || (r.startsWith("'") && r.length > 1 && r.endsWith("'"))) return null;   // the parser reads these as written
  if (type === 'text' && /^\+/.test(r)) return q(r);                                    // +1 typed in a text field is its text (BuildCriteria), though a unary plus now reads
  if (type === 'date' && /^\d{1,2}\.\d{1,2}(\.\d{1,2})?$/.test(r)) {                  // 1.5 in a date field is a time, 1:05 (BuildCriteria #12/30/1899 1:5:0#)
    const [h, m, sec] = r.split('.') as [string, string, string | undefined];
    if (Number(h) < 24 && Number(m) < 60 && (sec === undefined || Number(sec) < 60)) return `#${h}:${m.padStart(2, '0')}${sec === undefined ? '' : `:${sec.padStart(2, '0')}`}#`;
  }
  if (/^[-+]/.test(r)) return null;
  if (/["]/.test(r) || /^\[/.test(r) || /#[^#]*#/.test(r)) return null;
  if (o.fields?.some((f) => f.toLowerCase() === r.toLowerCase())) return null;
  if (type === 'text' && (YES.test(r) || NO.test(r))) return q(r);                         // Vrai, Oui typed in a text field are text
  if ((type === 'yesNo' || type === 'number' || type === 'date') && /^(oui|yes|on)$/i.test(r)) return 'True';
  if ((type === 'yesNo' || type === 'number' || type === 'date') && /^(non|no|off)$/i.test(r)) return 'False';
  if (DATE_SHAPE.test(r) && type !== 'number' && type !== 'text' && type !== 'yesNo') {
    const d = dateOf(r, region);
    if (d) return `#${d}#`;
    if (STRICT_DATE.test(r)) throw new ExprSyntaxError('badDate', span);   // 31/02/2026: Access reads a division, silently; here it is refused
    return null;
  }
  if (type === 'date' && /^\d{1,2}\/\d{1,2}$/.test(r)) {   // 12/31: the year of today, the day and month in the other order when the first does not fit (as Access)
    const y = new Date().getFullYear(), [a, b] = r.split('/') as [string, string];
    if (parseDateTime(`${r}/${y}`, region)) return `#${r}/${y}#`;
    if (parseDateTime(`${b}/${a}/${y}`, region)) return `#${b}/${a}/${y}#`;
  }
  if (type === 'text' && /^[\d\s.,/:+^-]+$/.test(r) && /\d/.test(r) && !r.includes('*')) return q(r);   // a number or a date typed in a text field is its text
  if (WILD.test(r) && !/[()]/.test(r) && (type === 'text' || r.startsWith('*') || !/^[\d\s.,*/+-]*\d[\d\s.,*/+-]*$/.test(r))) {   // *12 is a Like even in a number field (BuildCriteria)
    if (o.op === '' || o.like) return `${o.like ? '' : '\u0000L'}${q(r)}`;   // \u0000L: asks the caller for « Like »
    return q(r);                                                           // <>D*, >D*: a plain comparison
  }
  if (!/[()=<>&+]/.test(r) && (/[\s'/\\-]/.test(r) && BARE_TEXT.test(r))) return q(r);
  return null;
}

/** The typed criterion completed as Access does. `shown(k)`: the word of the interface language for `Like` / `Not`. Unchanged when nothing applies. */
export function completeCriteria(text: string, shown: (k: 'Like' | 'Not' | 'Between' | 'And') => string, region: LocaleInfo, fields: readonly string[] | undefined, type?: CriteriaType, force?: (operand: string) => boolean): string {
  const at = atoms(text);
  if (!at || !at.length) return text;
  const w: Words = {
    not: ['not', 'pas', shown('Not').toLowerCase()], like: ['like', 'comme', shown('Like').toLowerCase()],
    and: ['and', 'et', shown('And').toLowerCase()], or: ['or', 'ou'], between: ['between', 'entre', shown('Between').toLowerCase()],
    likeShown: shown('Like'), notShown: shown('Not'),
  };
  const word = (s: string, set: string[]): boolean => set.includes(s.toLowerCase());
  // operands: atoms between connectors (And, Or, Xor); the And of a Between belongs to it
  const groups: { start: number; end: number; atoms: typeof at }[] = [];
  const conns: string[] = [];
  let cur: typeof at = [];
  let between = false;
  const close = (): void => { if (cur.length) groups.push({ start: cur[0]!.a, end: cur[cur.length - 1]!.b, atoms: cur }); cur = []; between = false; };
  for (let k = 0; k < at.length; k++) {
    const a = at[k]!;
    const isConn = cur.length > 0 && k < at.length - 1 && (word(a.s, w.or) || word(a.s, w.and) || a.s.toLowerCase() === 'xor' || a.s.toLowerCase() === 'oux');
    if (isConn && word(a.s, w.and) && between) { between = false; cur.push(a); continue; }
    if (isConn) { conns.push(text.slice(a.a, a.b)); close(); continue; }
    if (word(a.s, w.between)) between = true;
    cur.push(a);
  }
  close();
  const parts = groups.map((g) => {
    const o = text.slice(g.start, g.end);
    const done = operand(o, w, region, fields, type, { start: g.start, end: g.end }, force);
    return done ?? o;
  });
  let out = '';
  parts.forEach((p, i) => { out += (i ? ` ${conns[i - 1]} ` : '') + p; });
  return out === text.trim() ? text : out;
}

function operand(o: string, w: Words, region: LocaleInfo, fields: readonly string[] | undefined, type: CriteriaType | undefined, span: { start: number; end: number }, force?: (operand: string) => boolean): string | null {
  let rest = o, neg = '', like = '';
  const kw = (re: RegExp): string | null => { const m = re.exec(rest); if (!m) return null; rest = rest.slice(m[0].length); return m[1]!; };
  const wordRe = (set: string[]) => new RegExp(`^(${set.map((s) => s.replace(/[^\p{L}]/gu, '')).join('|')})\\s+`, 'iu');
  const between = new RegExp(`^(?:(${w.not.join('|')})\\s+)?(${w.between.join('|')})\\s+(.+?)\\s+(${w.and.join('|')})\\s+(.+)$`, 'iu').exec(o);
  if (between) {
    const o2 = { type, region, fields, like: false, op: '' };
    const lo = value(between[3]!.trim(), o2, span), hi = value(between[5]!.trim(), o2, span);
    if (lo === null && hi === null) return null;
    return `${between[1] ? `${between[1]} ` : ''}${between[2]} ${lo ?? between[3]!.trim()} ${between[4]} ${hi ?? between[5]!.trim()}`;
  }
  const n = kw(wordRe(w.not)); if (n) neg = `${n} `;
  const l = kw(wordRe(w.like)); if (l) like = `${l} `;
  const opm = OPS.exec(rest);
  const op = opm ? OP_FIX[opm[1]!] ?? opm[1]! : '';
  if (opm) rest = rest.slice(opm[0].length);
  const r = rest.trim();
  const kwWord = /^(null|true|false|is|in|between|vrai|faux|est|dans|entre|not|pas|like|comme)(\s|$)/i.test(r);
  if (kwWord && /^(vrai|faux|true|false)$/i.test(r) && type !== 'text') return null;
  if (kwWord && !(/^(vrai|faux|true|false)$/i.test(r) && type === 'text')) {
    // a keyword alone (Dans, Et…) that does not read is a text; a keyword that begins an expression is left to the parser
    if (/^\p{L}+$/u.test(r) && force && force(o)) return `${neg}${like}${op ? `${op} ` : ''}${q(r)}`;
    return null;
  }
  // a quoted text with a wildcard is a Like too ("D*" -> Like "D*")
  if (!op && !like && /^"(?:[^"]|"")*"$/.test(r) && WILD.test(r)) return `${neg}${w.likeShown} ${r}`;
  let v = value(r, { type, region, fields, like: like !== '', op }, span);
  // the operand does not read as it stands: Access takes it as a text (a number field refuses what starts with a digit, as 12abc)
  if (v === null && force && !/^"/.test(r) && !/^\[/.test(r) && !/^[\p{L}]+\s*\(/u.test(r) && !/^[<>=]|[<>=]$/.test(r) && (type === 'text' || !/^\d/.test(r)) && force(o)) v = q(r);   // a second operator is no text (> > 1)
  if (v === null) return opm && OP_FIX[opm[1]!] ? `${neg}${like}${op} ${r}` : null;
  if (v.startsWith('\u0000L')) return `${neg}${w.likeShown} ${v.slice(2)}`;
  return `${neg}${like}${op ? `${op} ` : ''}${v}`;
}
