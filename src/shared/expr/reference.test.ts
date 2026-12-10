// The Access reference table: expressions answered by the Access database engine (DAO, a French PC), kept as data in
// reference/access-reference.json so that this test needs no Access. Every expression runs through the evaluator (forms,
// reports, macros, rules, Python) AND through the SQLite functions (queries), and both must give the engine's answer.
// reference/known-gaps.json lists, by expression, the answers that still differ and why: a new difference fails the test, and
// so does a listed expression that now matches (the list only shrinks).
//
// REFERENCE_REPORT=<file> writes every difference as JSON instead of failing (a work tool for the batch).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ExprRuntimeError, ExprSyntaxError, type Value } from './ast';
import { evaluate, fromStored, recordFields } from './evaluate';
import { parseCanonical } from './parser';
import { compileValue, decodeValue, SQL_FUNCTIONS } from './sql';
import { defaultProps, type FieldDef, type FieldType, type NumberSize } from '../field-types';

type Row = [group: string, expr: string, kind: string, value: unknown, type: string, exact?: string];
// the domain functions read tables: src/main/query/domain-reference.test.ts runs their rows over throwaway tables
const ROWS = (JSON.parse(readFileSync(new URL('./reference/access-reference.json', import.meta.url), 'utf8')) as Row[]).filter((r) => r[0] !== 'domain');
const GAPS_URL = new URL('./reference/known-gaps.json', import.meta.url);
const GAPS: Record<string, string> = (() => { try { return JSON.parse(readFileSync(GAPS_URL, 'utf8')); } catch { return {}; } })();

// The throwaway table of the measures: one row.
const COLUMNS: { name: string; type: FieldType; size?: NumberSize; stored: string | number | null }[] = [
  { name: 'N', type: 'number', size: 'longInteger', stored: null }, { name: 'T', type: 'shortText', stored: 'Hello World' },
  { name: 'D', type: 'dateTime', stored: '2026-03-15 14:30:45' }, { name: 'A', type: 'number', size: 'longInteger', stored: 5 },
  { name: 'B', type: 'number', size: 'double', stored: 2.5 }, { name: 'C', type: 'currency', stored: 1234.5678 },
  { name: 'E', type: 'shortText', stored: '' }, { name: 'Z', type: 'number', size: 'longInteger', stored: 0 },
  { name: 'TX', type: 'shortText', stored: '  pad  ' }, { name: 'S', type: 'number', size: 'single', stored: Math.fround(1.1) },
  { name: 'I', type: 'number', size: 'integer', stored: 7 }, { name: 'BY1', type: 'number', size: 'byte', stored: 200 },
  { name: 'DX', type: 'number', size: 'double', stored: 12.3456 }, { name: 'DD', type: 'dateTime', stored: '2026-03-15 00:00:00' },
  { name: 'TT', type: 'dateTime', stored: '1899-12-30 14:30:00' }, { name: 'NG', type: 'number', size: 'double', stored: -4.6 },
  { name: 'BG', type: 'number', size: 'double', stored: 123456789012345678 }, { name: 'YN', type: 'yesNo', stored: 1 },
  { name: 'TXN', type: 'shortText', stored: '123' }, { name: 'TXD', type: 'shortText', stored: '15/03/2026' },
  { name: 'TXE', type: 'shortText', stored: '1e3' }, { name: 'M', type: 'longText', stored: 'memo text' },
];
const fieldDef = (c: (typeof COLUMNS)[number]): FieldDef => ({ name: c.name, props: { ...defaultProps(c.type), ...(c.size ? { numberSize: c.size } : {}) } });
const VALUES: Record<string, Value> = Object.fromEntries(COLUMNS.map((c) => [c.name, fromStored(fieldDef(c), c.stored)]));
const LOCALE = 'fr-FR';
const NOW = new Date(2026, 5, 15, 10, 20, 30);
const env = { field: recordFields(VALUES), now: () => NOW, locale: LOCALE, lang: 'fr' as const };

type Norm = { k: 'null' } | { k: 'err'; code: string } | { k: 'num'; v: number } | { k: 'str'; v: string } | { k: 'date'; v: number };
function norm(v: Value): Norm {
  if (v === null) return { k: 'null' };
  switch (v.t) {
    case 'num': case 'date': return { k: v.t, v: v.v };
    case 'bool': return { k: 'num', v: v.v ? -1 : 0 };
    case 'str': return { k: 'str', v: v.v };
    case 'empty': return { k: 'str', v: '' };
  }
}
const errCode = (e: unknown): string => {
  if (e instanceof ExprRuntimeError) return e.code;
  if (e instanceof ExprSyntaxError) return `syntax:${e.code}`;
  throw e;
};
async function viaEvaluator(expr: string): Promise<Norm> {
  try { return norm(await evaluate(parseCanonical(expr), env)); } catch (e) { return { k: 'err', code: errCode(e) }; }
}
const db = new DatabaseSync(':memory:');
for (const [name, { deterministic, fn }] of Object.entries(SQL_FUNCTIONS)) db.function(name, { deterministic, varargs: true, useBigIntArguments: true }, fn as never);
db.exec(`CREATE TABLE one (${COLUMNS.map((c) => `"${c.name}" ${c.type === 'shortText' || c.type === 'longText' || c.type === 'dateTime' ? 'TEXT' : 'REAL'}`).join(', ')})`);
db.prepare(`INSERT INTO one VALUES (${COLUMNS.map(() => '?').join(', ')})`).run(...COLUMNS.map((c) => c.stored));
const ctx = { fields: COLUMNS.map((c) => ({ name: c.name, type: c.type, numberSize: c.size })), locale: LOCALE };
function viaSql(expr: string): Norm {
  try {
    const { sql, params } = compileValue(parseCanonical(expr), ctx);
    const q = db.prepare(`SELECT ${sql} AS v FROM one`);
    q.setReadBigInts(true);
    return norm(decodeValue((q.get(...params) as { v: never }).v));
  } catch (e) {
    if (e instanceof ExprRuntimeError || e instanceof ExprSyntaxError) return { k: 'err', code: errCode(e) };
    if (e instanceof Error && /^bc:/.test(e.message)) return { k: 'err', code: e.message };
    throw e;
  }
}

const near = (a: number, b: number, tol: number): boolean => a === b || Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
/** Whether our answer is the engine's. In a query an error is a Null cell; the engine answers Null for an arithmetic error. */
function same(access: Norm, ours: Norm, sql: boolean): boolean {
  if (access.k === 'err') return ours.k === 'err' || (sql && ours.k === 'null');
  if (access.k === 'null') return ours.k === 'null' || (ours.k === 'err' && !ours.code.startsWith('syntax:'));
  if (ours.k !== access.k) return false;
  if (access.k === 'num') return near(access.v, (ours as { v: number }).v, 1e-13);
  if (access.k === 'date') return near(access.v, (ours as { v: number }).v, 1e-6);
  return access.v === (ours as { v: string }).v;
}
const accessNorm = (r: Row): Norm => {
  const [, , kind, value] = r;
  if (kind === 'null') return { k: 'null' };
  if (kind === 'err') return { k: 'err', code: '' };
  if (kind === 'bool') return { k: 'num', v: value ? -1 : 0 };
  return { k: kind as 'num' | 'str' | 'date', v: value as never };
};
const show = (n: Norm): string => (n.k === 'err' ? `error ${n.code}` : n.k === 'null' ? 'Null' : `${n.k} ${JSON.stringify(n.v)}`);

describe('the Access reference table', () => {
  // the measures were made in 2026: a text without a year is read in that year
  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 5, 15, 10, 20, 30)); });
  afterAll(() => { vi.useRealTimers(); });

  it('has the data', () => { expect(ROWS.length).toBeGreaterThan(5000); });

  it('every expression gives the engine\'s answer in the evaluator and in a query', async () => {
    const diffs: { e: string; group: string; access: string; evaluator?: string; query?: string }[] = [];
    for (const r of ROWS) {
      const access = accessNorm(r);
      const [ev, q] = [await viaEvaluator(r[1]), viaSql(r[1])];
      const [okE, okQ] = [same(access, ev, false), same(access, q, true)];
      if (okE && okQ) continue;
      diffs.push({ e: r[1], group: r[0], access: show(access), ...(okE ? {} : { evaluator: show(ev) }), ...(okQ ? {} : { query: show(q) }) });
    }
    if (process.env.REFERENCE_REPORT) { writeFileSync(process.env.REFERENCE_REPORT, JSON.stringify(diffs, null, 1)); return; }
    const now = new Set(diffs.map((d) => d.e));
    const fresh = diffs.filter((d) => !(d.e in GAPS));
    const stale = Object.keys(GAPS).filter((e) => !now.has(e));
    expect({ fresh: fresh.slice(0, 30), stale: stale.slice(0, 30) }).toEqual({ fresh: [], stale: [] });
  });
});
