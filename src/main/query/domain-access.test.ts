// The domain functions against Access: domain-access.json holds what a hidden Access answered (Application.Eval over throwaway tables, a French PC),
// so this test needs no Access. Every expression runs through the evaluator (forms, reports, macros, Python: the runner asks the data engine) AND
// through a query column (the SQL function of the connection), and both must give Access's answer. `GAPS` lists, with the reason, the answers that
// still differ; a new difference fails the test, and so does a listed one that now matches (the list only shrinks).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { ExprRuntimeError, ExprSyntaxError, type Value } from '../../shared/expr/ast';
import { evaluate } from '../../shared/expr/evaluate';
import { setDomainRunner } from '../../shared/expr/domain';
import { parseCanonical } from '../../shared/expr/parser';
import { localeInfo } from '../../shared/locale-format';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';
import { domainValue } from './domain';
import { pageQuerySource } from './source';
import type { FieldType, NumberSize } from '../../shared/field-types';

type Case = { e: string; kind: string; value?: unknown; type?: string; note?: string };
const DATA = JSON.parse(fs.readFileSync(new URL('./domain-access.json', import.meta.url), 'utf8')) as {
  tables: Record<string, { cols: [string, string][]; rows: unknown[][] }>; queries: Record<string, string>; cases: Case[];
};
const GAPS_URL = new URL('./domain-access-gaps.json', import.meta.url);
const GAPS: Record<string, string> = JSON.parse(fs.readFileSync(GAPS_URL, 'utf8'));

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
const TYPES: Record<string, [FieldType, NumberSize?]> = {
  COUNTER: ['autoNumber'], LONG: ['number', 'longInteger'], DOUBLE: ['number', 'double'], CURRENCY: ['currency'], DATETIME: ['dateTime'], YESNO: ['yesNo'], MEMO: ['longText'],
};
const typeOf = (sql: string): [FieldType, NumberSize?] => (sql.startsWith('TEXT') ? ['shortText'] : TYPES[sql]!);
let dir: string, session: Session, db: DatabaseSync;
const LOCALE = 'fr-FR';
const NOW = new Date(2026, 11, 8, 10, 20, 30);   // the day of the measures

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcdoma-'));
  session = Session.create(path.join(dir, 't.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  for (const [name, tb] of Object.entries(DATA.tables)) {
    createTable(db, t(name, tb.cols.map(([n, ty]) => { const [type, size] = typeOf(ty); return f(n, type, size ? { numberSize: size } : {}); })));
    const cols = tb.cols.slice(1);
    const ins = db.prepare(`INSERT INTO "${name}" (${cols.map(([n]) => `"${n}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
    for (const row of tb.rows) ins.run(...(row.map((v, k) => (cols[k]![1] === 'YESNO' && typeof v === 'number' ? (v ? 1 : 0) : v)) as never[]));
  }
  for (const [name, sql] of Object.entries(DATA.queries)) if (!/TempVars/.test(sql)) session.saveObject('query', name, { formatVersion: '1.0', sql }, null);
  setDomainRunner(async (req) => domainValue(db, req));
});
afterEach(() => { setDomainRunner(null); session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

type Norm = { k: 'null' } | { k: 'err' } | { k: 'num'; v: number; kind?: string } | { k: 'str'; v: string } | { k: 'date'; v: number } | { k: 'bool'; v: boolean };
const kindOf = (v: { k?: string; d?: string } & object): string | undefined => (v as { k?: string }).k;
function norm(v: Value): Norm {
  if (v === null) return { k: 'null' };
  if (v.t === 'num') return { k: 'num', v: v.v, kind: v.d !== undefined ? 'dec' : kindOf(v) };
  if (v.t === 'str') return { k: 'str', v: v.v };
  if (v.t === 'date') return { k: 'date', v: v.v };
  return v.t === 'bool' ? { k: 'bool', v: v.v } : { k: 'null' };
}
const ctx = (member: boolean) => ({
  field: () => { throw new ExprRuntimeError('unknownField'); }, now: () => NOW, locale: LOCALE, lang: 'fr' as const,
  ...(member ? { member: (p: string[]): Value => { if (p[0] === 'TempVars') return p[1] === 'mini' ? { t: 'num', v: 3 } : null; throw new ExprRuntimeError('notOpen', p[1]); } } : {}),
});
async function viaEvaluator(e: string): Promise<Norm> {
  try { return norm(await evaluate(parseCanonical(e), ctx(true))); } catch (x) { if (x instanceof ExprRuntimeError || x instanceof ExprSyntaxError) return { k: 'err' }; throw x; }
}
let caseNo = 0;
function viaQuery(e: string): Norm {
  try {
    const name = `QCase${++caseNo}`;   // one query a case: a page is kept per query name until a write
    session.saveObject('query', name, { formatVersion: '1.0', sql: `SELECT ${e} AS v FROM Une` }, null);
    const page = pageQuerySource(db, { kind: 'query', name }, { offset: 0, limit: 5 }, { info: localeInfo(LOCALE), writeSeq: () => 0 });
    const v = page.rows[0]?.[0] ?? null;
    return v === null ? { k: 'null' } : typeof v === 'number' ? { k: 'num', v } : typeof v === 'string' ? (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v) ? { k: 'date', v: Number.NaN } : { k: 'str', v }) : { k: 'null' };
  } catch (x) { return { k: 'err' }; }
}
const accessNorm = (c: Case): Norm => (c.kind === 'null' ? { k: 'null' } : c.kind === 'err' ? { k: 'err' } : c.kind === 'num' ? { k: 'num', v: Number(c.value) } : c.kind === 'bool' ? { k: 'bool', v: !!c.value } : { k: c.kind as 'str' | 'date', v: c.value as never });
const near = (a: number, b: number): boolean => a === b || Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
/** Whether our answer is Access's: an error is Null in a query column; a date in a query column is its text. */
function same(a: Norm, ours: Norm, sql: boolean): boolean {
  if (a.k === 'err') return ours.k === 'err' || (sql && ours.k === 'null');
  if (a.k === 'date' && sql) return ours.k === 'date';
  if (a.k === 'num' && ours.k === 'bool') return near(a.v, ours.v ? -1 : 0);   // Access's Yes/No answers are Integers -1 and 0
  if (a.k !== ours.k) return a.k === 'bool' && ours.k === 'num' && near(ours.v, a.v ? -1 : 0);
  if (a.k === 'num') return near(a.v, (ours as { v: number }).v) || (sql && a.v === -1 && (ours as { v: number }).v === 1);   // a query column writes True as 1
  if (a.k === 'date') return near(a.v, (ours as { v: number }).v);
  if (a.k === 'str') return a.v === (ours as { v: string }).v;
  return true;
}
/** The type Access gives a number: Currency, Double, Integer (VBA's 16 bits) and Long. */
function typeFits(c: Case, ours: Norm): boolean {
  if (c.kind !== 'num' || ours.k !== 'num') return true;
  if (c.type === 'Decimal') return ours.kind === 'cur';
  if (c.type === 'Double') return ours.kind === 'dbl';
  if (c.type === 'Short') return ours.kind === 'int';
  return ours.kind === undefined;   // Integer (.NET) = Long: no kind
}
const SKIP_QUERY = (e: string): boolean => /TempVars|\[Forms\]|QTemp|Date\(\)|Eval\(|TypeName/.test(e);   // TypeName: a number keeps its type between the calls of a query only as a Single or a Currency (known, see reference.test.ts)

describe('domain functions against Access', () => {
  it('has the data', () => { expect(DATA.cases.length).toBeGreaterThan(500); });
  it('every expression gives the answer Access gave, in the evaluator and in a query', async () => {
    const diffs: { e: string; access: string; evaluator?: string; query?: string }[] = [];
    for (const c of DATA.cases) {
      if (/QTemp/.test(c.e)) continue;   // a saved query with a TempVars parameter: not read here (see GAPS)
      const access = accessNorm(c);
      const ev = await viaEvaluator(c.e);
      const qr = SKIP_QUERY(c.e) ? null : viaQuery(c.e);
      const okE = same(access, ev, false) && typeFits(c, ev);
      const okQ = qr === null || same(access, qr, true);
      if (okE && okQ) continue;
      diffs.push({ e: c.e, access: JSON.stringify(access), ...(okE ? {} : { evaluator: JSON.stringify(ev) }), ...(okQ ? {} : { query: JSON.stringify(qr) }) });
    }
    if (process.env.DOMAIN_REPORT) { fs.writeFileSync(process.env.DOMAIN_REPORT, JSON.stringify(diffs, null, 1)); return; }
    const now = new Set(diffs.map((d) => d.e));
    const fresh = diffs.filter((d) => !(d.e in GAPS));
    const stale = Object.keys(GAPS).filter((e) => !now.has(e));
    expect({ fresh: fresh.slice(0, 40), stale: stale.slice(0, 40) }).toEqual({ fresh: [], stale: [] });
  }, 120_000);
});
