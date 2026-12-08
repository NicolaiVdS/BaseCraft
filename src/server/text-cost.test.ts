// The text a browser sends is read in one pass and only up to its known length: the cost grows with the length, not with its square (the server has one main thread),
// and what is refused or accepted does not change. The reference functions below are the regular-expression versions this one replaced.
import { describe, expect, it } from 'vitest';
import { MAX_CRITERIA_CHARS, MAX_FILTERS, MAX_WHERE_CHARS } from '../shared/api';
import { Refused, screenText, guard, type Principal } from './authorize';
import { sanitizeReportHtml } from './output';
import { emptyWebApp } from '../shared/web-app';

const ms = (f: () => void) => { const t = performance.now(); f(); return performance.now() - t; };
const refused = (f: () => void) => { try { f(); return false; } catch (e) { if (e instanceof Refused) return true; throw e; } };

const DOMAIN = /\bd(lookup|count|sum|avg|min|max|first|last|stdev|stdevp|var|varp)\s*\(/i;
function refScreenText(t: string): void {
  const bare = t.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'|#[^#]*#|\[[^\]]*\]/g, ' ');
  if (/\b(select|insert|update|delete|union|attach|pragma)\b/i.test(bare) || DOMAIN.test(bare)) throw new Refused('x', 'bc:invalidArgument');
}

function refSanitize(html: string, keepOrigin = 'http://bc-print.invalid'): string {
  const external = (u: string) => { const v = u.replace(/[\s\u0000-\u001f]+/g, '').toLowerCase(); return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/.test(v) && !v.startsWith('data:') && !v.startsWith(keepOrigin.toLowerCase() + '/'); };
  let h = html;
  for (let i = 0; i < 3; i++) {
    const before = h;
    h = h.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
      .replace(/<(script|iframe|frameset|object|applet|noscript|template|math|foreignObject)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
      .replace(/<\/?(?:script|iframe|frame|frameset|object|embed|applet|link|base|use|set|animate|animateTransform|form|input|button|textarea|select|portal)\b[^>]*>?/gi, '')
      .replace(/<meta\b[^>]*\bhttp-equiv\b[^>]*>?/gi, '')
      .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi, '')
      .replace(/\s+(?:src|href|xlink:href|srcset|action|formaction|poster|background|data|ping|codebase)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*))/gi, (m, a, b, c) => (external(String(a ?? b ?? c ?? '')) ? '' : m))
      .replace(/@import\b[^;{]*;?/gi, '')
      .replace(/url\(\s*(["']?)([^)"']*)\1\s*\)/gi, (m, _q, u) => (external(String(u)) ? 'url()' : m))
      .replace(/expression\s*\(|javascript\s*:|vbscript\s*:|-moz-binding|behavior\s*:/gi, '');
    if (h === before) break;
  }
  return h;
}

function rng(seed: number): () => number { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}
const soup = (r: () => number, parts: readonly string[], max: number) => Array.from({ length: Math.floor(r() * max) }, () => parts[Math.floor(r() * parts.length)]!).join('');

const WHERE_PARTS = ['"', "'", '""', "''", '#', '[', ']', '(', ')', ' ', 'a', 'select', ' Select ', 'DSum(', 'dlookup (', 'union', 'x', '=', '"a"', "'b'", '#1/1/2024#', '[Nom]', '\n', '&', 'in'];
const HTML_PARTS = ['<', '>', '"', "'", '=', ' ', '\t', '\n', '\u0000', '<!--', '-->', '<script', '</script>', '</script ', '<meta', ' http-equiv', 'url(', ')', ' src', ' href', ' onclick', ' onx=', 'javascript:', 'http://x/', '//e/', 'data:', 'a', '<img', '<a', '@import', ';', '{', 'expression(', '<svg', '<style>', '</style>', '&amp;', '&#106;', 'JAVASCRIPT', ' SRC=', '<iframe', '<form', ' on', 'bc-print.invalid/', 'http://bc-print.invalid/f.ttf'];

describe('screenText', () => {
  it('refuses and accepts exactly what the regular expressions did (generated texts)', () => {
    const r = rng(7);
    let nref = 0;
    for (let i = 0; i < 150_000; i++) {
      const t = soup(r, WHERE_PARTS, 40);
      const want = refused(() => refScreenText(t));
      if (want) nref++;
      expect(refused(() => screenText(t)), JSON.stringify(t)).toBe(want);
    }
    expect(nref).toBeGreaterThan(5000);
  });
  it('and on the cases the rules were written for', () => {
    for (const ok of ['[Age] > 3', '[Select] = 1', '"select" & [delete]', "'it''s' = [x]", '#1/2/2024# < [d]', '"a""select"', '[a', 'a]', '"unclosed select'.slice(0, 0) + '"abc', "x = 'it's"]) expect(refused(() => screenText(ok)), ok).toBe(refused(() => refScreenText(ok)));
    for (const bad of ['(select 1)', 'DLookup("a","T")', '"a" & select', '[x] and "unclosed select', '"a"" select', '[a] union [b] x union y']) expect(refused(() => screenText(bad)), bad).toBe(refused(() => refScreenText(bad)));
    expect(refused(() => screenText('1 union 2'))).toBe(true);
    expect(refused(() => screenText('"1 union 2"'))).toBe(false);
  });
  it('a text longer than the Where Condition limit is refused before it is read; one at the limit is read in linear time', () => {
    expect(refused(() => screenText('a'.repeat(MAX_WHERE_CHARS + 1)))).toBe(true);
    for (const unit of ['[', '"a', "'", '#', '""', '[[a', '#a[', '"""']) {
      const t = unit.repeat(Math.floor(MAX_WHERE_CHARS / unit.length));
      expect(ms(() => { try { screenText(t); } catch { /* refused or not: the time is measured */ } }), `${unit} x n`).toBeLessThan(250);
    }
  });
  it('the web guard applies the limits of the validators to every text it screens, before reading it', () => {
    const app = emptyWebApp();
    const who: Principal = { user: 'u', roles: ['*'] };
    const long = '['.repeat(MAX_WHERE_CHARS + 1);
    app.tables.push({ name: 'T', read: ['*'], insert: [], update: [], delete: [] });
    const t0 = performance.now();
    expect(() => guard(app, who, 'sourcesPage', [{ kind: 'table', name: 'T' }, { where: long }])).toThrow();
    expect(() => guard(app, who, 'rowsCount', ['T', [{ field: 'a', criteria: '['.repeat(MAX_CRITERIA_CHARS + 1) }]])).toThrow();
    expect(() => guard(app, who, 'rowsCount', ['T', Array.from({ length: MAX_FILTERS + 1 }, () => ({ field: 'a', criteria: '1' }))])).toThrow();
    expect(performance.now() - t0).toBeLessThan(250);
  });
});

describe('sanitizeReportHtml', () => {
  it('gives the same document as the regular expressions did (generated and hostile documents)', () => {
    const r = rng(11);
    let changed = 0;
    for (let i = 0; i < 60_000; i++) {
      const h = soup(r, HTML_PARTS, 40);
      const want = refSanitize(h);
      if (want !== h) changed++;
      expect(sanitizeReportHtml(h), JSON.stringify(h)).toBe(want);
    }
    expect(changed).toBeGreaterThan(5000);
  });
  it('and on written cases: unclosed tags, unquoted attributes, entities, mixed case, comments, null characters', () => {
    for (const h of ['<meta http-equiv=refresh content="0;url=http://x"', '<META HTTP-EQUIV="refresh">', '<meta charset=utf-8><meta\thttp-equiv=x>', '<meta a <meta http-equiv=x>', '<metahttp-equiv=x>',
      'a<img src=http://x/a.png>b', '<img\u0000src="http://x">', '<a href=&#106;avascript:x>', '<p ONCLICK = "x" style=y>', '<a   \n  href  =  "//e/x" >', 'x     onload=alert(1)',
      'url( "http://x" ) url(  data:abc ) url(a) url( a url(b)', 'url(url(http://x))', 'url("a" url(\'b\')', 'url(\'http://x"  )', 'url(   )', 'b{background:url(//e/x.png)}', 'url(http://bc-print.invalid/f.ttf)',
      '<!-- x --><!-- unclosed', '<scr<script>ipt>', '<script>x', '<SCRIPT >x</SCRIPT  ', '@import "x"; a{}', 'expression (1) javascript : x', '<svg><use href="http://x"/></svg>']) {
      expect(sanitizeReportHtml(h), JSON.stringify(h)).toBe(refSanitize(h));
    }
  });
  it('costs time in proportion to the length, whatever it is made of', () => {
    const units = [' ', '\t', '\n', '<meta', '<meta ', 'url(', 'url( ', 'url(" ', ' on', ' onx', ' src', ' src=', ' src="', ' href=\'', '<a ', '<', '>', '<!--', '<script', '</script ', '@import', '"', "'", 'data:', 'expression ', 'javascript ', ' a=" ', '\u0000', 'url(a url(b '];
    const slow: string[] = [];
    for (const u of units) {
      const doc = u.repeat(Math.floor(65_536 / u.length));
      const t = ms(() => sanitizeReportHtml(doc));
      if (t > 250) slow.push(`${JSON.stringify(u)}: ${Math.round(t)} ms`);
    }
    expect(slow).toEqual([]);
  });
});
