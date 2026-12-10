// Data macros against Access: every scenario of tests/fixtures/data-macros/scenarios.json (tables, relations, data macros as Access's own XML, SQL
// statements) was run with DAO on a throwaway .accdb (the engine runs the macros: no Access window) and its answer kept in access-results.json.
// The same scenario runs here through the action-query path (the write layer); the content of every table, which statements failed, and the
// application log (error number and source of each line) must be the same. Differences that are decided are listed in KNOWN with their reason.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { dataMacrosFromXml } from '../../shared/macro/data-macro-xml';
import { localeInfo } from '../../shared/locale-format';
import { defaultProps, type FieldDef, type FieldType } from '../../shared/field-types';
import { actionCount, runAction } from '../query/action';
import { saveRelation } from './relations';
import { createTable, setDataMacros } from './schema';
import { Session } from '../session';
import type { RiskProbe } from './location-risk';

interface Scenario { id: string; desc: string; tables: { n: string; f: string; val?: Record<string, string> }[]; rels: string[][]; seed: string[]; macros?: Record<string, string>; ops: string[]; queries?: { n: string; sql: string }[] }
interface Result { id: string; ops: { ok: boolean; num?: number; err?: string }[]; tables: Record<string, unknown[][]>; log: unknown[][] | null }
const FIX = path.join(__dirname, '../../../tests/fixtures/data-macros');
const scenarios = JSON.parse(fs.readFileSync(path.join(FIX, 'scenarios.json'), 'utf8')) as Scenario[];
const access = JSON.parse(fs.readFileSync(path.join(FIX, 'access-results.json'), 'utf8')) as Record<string, Result>;
/** Decided differences: the scenario's id -> why BaseCraft does not do what Access does. */
const KNOWN: Record<string, string> = {
  'g17-before-multi-update': 'Access leaves the rows before the refused one updated; a statement here is all or nothing (data first)',
};
/** Decided differences that BaseCraft keeps its own answer for: the scenario's id -> the tables it must give (checked, so the documented behaviour cannot drift). */
const OWN: Record<string, Record<string, unknown[][]>> = {
  // INSERT ... SELECT reads its source first (docs/data-macros.md): T2 gets 0, 0, 0 where Access, which reads while it writes, gets 0, 10, 20
  'k17-m1': { T1: [[1, 30], [2, 30], [3, 30]], T2: [[21, 0], [22, 0], [23, 0]] },
};
/** AutoNumbers: Access spends a number on a refused or cancelled insert (a gap); here the number is given again. These compare with the numbers closed up. */
const GAPS = new Set(['e08-raise-before-cond', 'e09-cancel-create', 'k04-stock-refuse', 'k11-before-default']);

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const TYPES: Record<string, [FieldType, Partial<FieldDef['props']>]> = {
  auto: ['autoNumber', {}], long: ['number', { numberSize: 'longInteger' }], double: ['number', { numberSize: 'double' }], text: ['shortText', { size: 100 }], bool: ['yesNo', {}], memo: ['longText', {}], date: ['dateTime', {}], currency: ['currency', {}],
};
const design = (t: Scenario['tables'][number]) => ({
  name: t.n,
  fields: t.f.split(/,\s*/).map((c, i): FieldDef => {
    const m = /^(\w+):(\w+)([*+]*)(?:=(.*))?$/.exec(c)!;
    const [type, extra] = TYPES[m[2]!]!;
    return { name: m[1]!, props: { ...defaultProps(type), ...extra, ...(m[3]!.includes('*') && { primaryKey: true }), ...(m[3]!.includes('+') && { required: true }),
      ...(m[4] !== undefined && { defaultValue: /^[-\d.]+$/.test(m[4]) ? m[4] : `"${m[4]}"` }), ...(t.val?.[m[1]!] && { validationRule: t.val[m[1]!] }) }, ...(i < 0 && {}) };
  }),
});
const cell = (v: unknown): unknown => (v === null || v === undefined ? null : typeof v === 'bigint' ? Number(v) : v);
const norm = (rows: unknown[][]): unknown[][] => rows.map((r) => r.map((v) => (typeof v === 'number' ? Math.round(v * 1e9) / 1e9 : v)));

let dir: string;
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcdmp-')); });
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('data macros: the same answers as Access (DAO, measured)', () => {
  for (const s of scenarios) {
    const want = access[s.id];
    if (!want) continue;
    it(`${s.id}: ${s.desc}`, async () => {
      const session = Session.create(path.join(dir, `${s.id}.basecraft`), { appVersion: '0.0.0', region: 'en-US', probe, sessionId: s.id });
      const db = (session as unknown as { db: DatabaseSync }).db;
      try {
        const info = localeInfo('en-US'), ctx = { info, writeSeq: () => 0, now: () => new Date(2026, 11, 8) };
        const run = (sql: string) => runAction(db, { kind: 'sql', sql }, {}, { skipFailures: false, replaceTable: false }, ctx);
        for (const t of s.tables) createTable(db, design(t));
        for (const r of s.rels) {
          const rel = saveRelation(db, { name: '', parentTable: r[0]!, parentFields: [r[1]!], childTable: r[2]!, childFields: [r[3]!], enforce: true, cascadeUpdate: r[4]!.includes('u'), cascadeDelete: r[4]!.includes('d'), joinType: 1 }, null, info);
          if (!rel.ok) throw new Error(`relation: ${rel.reason}`);
        }
        for (const q of s.queries ?? []) expect(session.saveObject('query', q.n, { formatVersion: '1.0', sql: q.sql }, null)).toEqual({ ok: true });
        for (const sql of s.seed) { const r = await run(sql); if (!r.ok) throw new Error(`seed ${sql}: ${JSON.stringify(r)}`); }
        for (const [table, xml] of Object.entries(s.macros ?? {})) {
          const read = dataMacrosFromXml(xml);
          if (!read) throw new Error(`the XML of ${table} does not read`);
          expect(setDataMacros(db, table, read.macros)).toBe(true);
        }
        const got: { ok: boolean }[] = [];
        for (const sql of s.ops) { void actionCount; const r = await run(sql); got.push({ ok: r.ok }); }
        const tables: Record<string, unknown[][]> = {};
        for (const t of s.tables) {
          const first = t.f.split(':')[0]!;
          const st = db.prepare(`SELECT * FROM "${t.n}" ORDER BY "${first}"`);
          st.setReturnArrays(true);
          tables[t.n] = (st.all() as unknown as unknown[][]).map((r) => r.map(cell));
        }
        let log: unknown[][] = [];
        try { const st = db.prepare('SELECT "Error Number", "Category", "SourceObject" FROM "USysApplicationLog" ORDER BY ID'); st.setReturnArrays(true); log = st.all() as unknown as unknown[][]; } catch { /* no log table */ }
        const close = (t: Record<string, unknown[][]>): Record<string, unknown[][]> => (GAPS.has(s.id) ? Object.fromEntries(Object.entries(t).map(([k, rows]) => [k, rows.map((r, i) => (s.tables.find((x) => x.n === k)?.f.includes(':auto') ? [i + 1, ...r.slice(1)] : r))])) : t);
        const accessLog = (want.log ?? []).map((l) => [l[3], l[4], l[1]]);
        const mine = { ops: got.map((o) => o.ok), tables: close(Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, norm(v)]))), log: log.map((l) => l.map(cell)) };
        const theirs = { ops: want.ops.map((o) => o.ok), tables: close(Object.fromEntries(Object.entries(want.tables).map(([k, v]) => [k, norm((v as unknown[][]).map((r) => r.map(cell)))]))), log: accessLog };
        if (OWN[s.id]) { expect(mine.tables).toEqual(OWN[s.id]); return; }
        if (KNOWN[s.id]) return;   // decided difference: see KNOWN
        if (JSON.stringify(mine) !== JSON.stringify(theirs)) {
          let detail: unknown[] = [];
          try { detail = db.prepare('SELECT "Error Number", "Description", "Context" FROM "USysApplicationLog" ORDER BY ID').all(); } catch { /* none */ }
          console.error(`${s.id}: BaseCraft's log`, JSON.stringify(detail));
        }
        expect(mine).toEqual(theirs);
      } finally { session.close(); }
    });
  }
});
