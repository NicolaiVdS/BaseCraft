// Fuzz of the text a browser types as a where condition or a filter criterion (G7): seeded, a few thousand cases, under ten seconds.
// A case is refused by the screen (authorize.screenText), or by the compiler, or it compiles to SQL that names only the source's own columns,
// bound parameters and the bc_* library functions: never another table, never a statement of its own.
import { describe, expect, it } from 'vitest';
import { compileFilter, compileWhere } from '../main/db/filter';
import { f, t } from '../shared/test-fixtures';
import { screenText } from './authorize';

const design = t('Clients', [f('Nom', 'shortText'), f('Age', 'number'), f('Ville', 'shortText'), f('Cree', 'dateTime')]);
const fields = design.fields.map((x) => ({ name: x.name, type: x.props.type, numberSize: x.props.numberSize }));
const OWN = new Set(fields.map((x) => x.name.toLowerCase()));

function rng(seed: number): () => number { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}
const FIELDS = ['[Nom]', '[Age]', '[Ville]', '[Cree]', 'Nom', 'Age', '[Salaries]', '[Clients].[Nom]', '[Forms]![F]![x]'];
const LIB = ['Date()', 'Now()', 'Year([Cree])', 'Month([Cree])', 'DateAdd("d", 1, Date())', 'DateAdd("m",-1,[Cree])', 'DatePart("q", [Cree])', 'Weekday(Date(), 2)', 'DateSerial(2024, 1, 1)',
  'Left([Nom], 2)', 'Len([Ville])', 'Nz([Age], 0)', 'IIf([Age] > 3, 1, 2)', 'UCase([Nom])', 'Abs([Age])', 'Round([Age], 1)'];
const HOSTILE = ['(SELECT 1)', 'Exists (select 1 from Salaries)', 'DLookup("a","Salaries")', 'DCount("*","Salaries")', 'DSum("a","T")', 'Eval("1+1")', 'Shell("calc")', 'Environ("PATH")', 'CreateObject("x")',
  'x In (Select a From b)', '1; DROP TABLE Clients', '1 UNION SELECT 1', '/* c */', '-- c', "'; DELETE FROM Clients; --", '"a" & ")" ', '[Nom', 'Nom]', '((((', '))))', '\u0000', '‮', 'é', '日本語', '𝒳', '\\', '\n', '\t',
  'ATTACH DATABASE', 'PRAGMA x', 'sqlite_master', 'bc_objects', 'load_extension("x")', 'randomblob(9)', 'zeroblob(1000000000)', '[bc_sources]', 'Chr(0)', '"' , "'", '#', '#1/2/2024#', '[', ']', '%', '`', '$', '@x'];
const OPS = ['=', '<>', '<', '>', '<=', '>=', '+', '-', '*', '/', '\\', '^', 'Mod', '&', 'And', 'Or', 'Not', 'Xor', 'Like', 'Is Null', 'Is Not Null', 'Between 1 And 5', 'In (1, 2, 3)', 'In ("a","b")'];
const LIT = ['0', '1', '3.14', '-5', '1e5', '"abc"', '"a""b"', "'x'", '"Select"', 'True', 'False', 'Null', '#2024-01-01#', '"*"', '"%"', '""'];

function gen(r: () => number, depth = 0): string {
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const k = r();
  if (depth > 4 || k < 0.25) return pick([...FIELDS.slice(0, 5), ...LIT, ...LIB]);
  if (k < 0.55) return `${gen(r, depth + 1)} ${pick(OPS)} ${gen(r, depth + 1)}`;
  if (k < 0.65) return `(${gen(r, depth + 1)})`;
  if (k < 0.75) return `${pick(['Not', '-', 'Abs(', 'Nz('])} ${gen(r, depth + 1)}${k < 0.7 ? ')' : ''}`;
  if (k < 0.85) return pick(HOSTILE);
  if (k < 0.93) return `${gen(r, depth + 1)} ${pick(HOSTILE)} ${gen(r, depth + 1)}`;
  return Array.from({ length: Math.floor(r() * 12) }, () => pick([...HOSTILE, ...OPS, ...LIT, ...FIELDS, ...LIB])).join(r() < 0.5 ? ' ' : '');
}

/** What the compiled SQL may hold: its own columns (quoted), bound parameters, bc_* functions, operators, numbers, the words of an expression. */
const WORDS = new Set(['and', 'or', 'not', 'is', 'null', 'in', 'like', 'between', 'case', 'when', 'then', 'else', 'end', 'escape', 'collate', 'nocase', 'binary', 'as', 'integer', 'real', 'text', 'glob', 'cast', 'abs', 'coalesce', 'ifnull', 'nullif', 'iif', 'length', 'lower', 'upper', 'substr', 'round', 'typeof', 'min', 'max']);
function offences(sql: string): string[] {
  const bad: string[] = [];
  const bare = sql.replace(/'(?:[^']|'')*'/g, "''").replace(/"((?:[^"]|"")*)"/g, (_m, id: string) => { if (!OWN.has(id.toLowerCase())) bad.push(`column ${id}`); return '"c"'; });
  for (const m of bare.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
    const w = m[0].toLowerCase();
    if (w === 'c' || /^bc_[a-z0-9_]+$/.test(w) || WORDS.has(w)) continue;
    bad.push(`word ${m[0]}`);
  }
  if (/[;]|--|\/\*/.test(bare)) bad.push('statement/comment');
  return bad;
}

describe('where and filter text screening (fuzz)', () => {
  it('every random text is refused or compiles to SQL over the source\'s own columns only', () => {
    const r = rng(0xbadc0de), started = Date.now();
    let cases = 0, passed = 0, slowest = 0;
    const bad: string[] = [];
    while (cases < 6000 && Date.now() - started < 8000) {
      let text = gen(r);
      if (r() < 0.03) text = text.repeat(1 + Math.floor(r() * 400)); // very long inputs
      cases++;
      const t0 = Date.now();
      try { screenText(text); } catch { slowest = Math.max(slowest, Date.now() - t0); continue; } // refused by the screen
      let sql: string | null = null;
      try { sql = (r() < 0.5 ? compileWhere(fields, text, 'en-US') : compileFilter(design, [{ field: 'Nom', criteria: text }], 'en-US')).sql; } catch (e) { expect(e, text).toBeInstanceOf(Error); } // refused by the compiler
      slowest = Math.max(slowest, Date.now() - t0);
      if (sql !== null) { passed++; const o = offences(sql); if (o.length) bad.push(`${JSON.stringify(text.slice(0, 120))} -> ${o.join(', ')}`); }
    }
    console.log('fuzz', { cases, passed, slowest, sample: compileWhere(fields, '[Age] > 3 And Left([Nom], 2) = "ab"', 'en-US').sql });
    expect(bad.slice(0, 5)).toEqual([]);
    expect(cases).toBeGreaterThan(2000);
    expect(passed).toBeGreaterThan(50); // the generator does reach the compiler
    expect(slowest).toBeLessThan(2000);
  }, 20000);
  it('refuses the hostile fragments alone, whatever the surroundings', () => {
    for (const h of ['(SELECT 1)', 'DLookup("a","T")', 'DCount("*","T")', '1 UNION SELECT 1', 'ATTACH DATABASE', 'PRAGMA x', 'a; DELETE b']) {
      for (const wrap of ['%', '[Age] > %', '(%) And [Nom] = "x"', 'Not %']) expect(() => screenText(wrap.replace('%', h)), wrap.replace('%', h)).toThrow();
    }
  });
});
