// UPDATE over a join that gives a record more than once (one parent, many children), every expectation read from DAO (DAO.DBEngine.120, 2026-12-08):
// each join row is applied in turn and reads the records as the rows before left them; the rows and the WHERE are those read first; the count is the join rows.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { createTable, isTableName, tableDesign } from '../db/schema';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import { f, t } from '../../shared/test-fixtures';
import { bindQuery } from '../../shared/query/bind';
import { parseSql } from '../../shared/query/sql-parser';
import { actionCount, runAction } from './action';
import { compileUpdateRows } from './compile';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/x', windowsDriveType: () => 3 };
const ctx = { info: localeInfo('en-US'), writeSeq: () => 0, now: () => new Date(2026, 9, 23) };
const opts0 = { skipFailures: false, replaceTable: false };
const int = { numberSize: 'longInteger' as const };
let dir: string;
let session: Session;
let db: DatabaseSync;

const setup = (rule?: string) => {
  createTable(db, t('P', [f('ID', 'number', { ...int, primaryKey: true }), f('Total', 'number', { ...int, ...(rule && { validationRule: rule }) }), f('Z', 'number', int)]));
  createTable(db, t('C', [f('ID', 'number', { ...int, primaryKey: true }), f('PID', 'number', int), f('Qty', 'number', int)]));
  db.exec('INSERT INTO P VALUES (1, 0, 100), (2, 10, 200), (3, 5, 300)');
  db.exec('INSERT INTO C VALUES (1, 1, 5), (2, 1, 7), (3, 1, 9), (4, 2, 1)');
};
const P = () => (db.prepare('SELECT ID, Total, Z FROM P ORDER BY ID').all() as { ID: number; Total: number | null; Z: number }[]).map((r) => `${r.ID}/${r.Total ?? ''}/${r.Z}`).join(' ; ');
const run = async (sql: string) => runAction(db, { kind: 'sql', sql }, {}, opts0, ctx);
const J = 'P INNER JOIN C ON P.ID = C.PID';

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcuj-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
});
afterEach(() => { session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('UPDATE through a one-to-many join', () => {
  it('a total that adds up its children, read live (cumulative); the count is the join rows', async () => {
    setup();
    expect(await run(`UPDATE ${J} SET P.Total = P.Total + C.Qty`)).toEqual({ ok: true, count: 4 });
    expect(P()).toBe('1/21/100 ; 2/11/200 ; 3/5/300');
  });
  it('a count of the children; the child alone: the last row wins; a constant', async () => {
    setup(); await run(`UPDATE ${J} SET P.Total = P.Total + 1`); expect(P()).toBe('1/3/100 ; 2/11/200 ; 3/5/300');
    db.exec('DELETE FROM P; DELETE FROM C'); db.exec('INSERT INTO P VALUES (1, 0, 100), (2, 10, 200), (3, 5, 300); INSERT INTO C VALUES (1, 1, 5), (2, 1, 7), (3, 1, 9), (4, 2, 1)');
    await run(`UPDATE ${J} SET P.Total = C.Qty`); expect(P()).toBe('1/9/100 ; 2/1/200 ; 3/5/300');
    await run(`UPDATE ${J} SET P.Total = 99`); expect(P()).toBe('1/99/100 ; 2/99/200 ; 3/5/300');
  });
  it('the fields of one pass read the values before the pass (a swap), the next pass reads the result', async () => {
    setup();
    await run(`UPDATE ${J} SET P.Total = P.Z, P.Z = P.Total`);
    expect(P()).toBe('1/100/0 ; 2/200/10 ; 3/5/300');   // three passes on 1, one on 2
  });
  it('a field reads the other field before the pass', async () => {
    setup();
    await run(`UPDATE ${J} SET P.Total = P.Total + 1, P.Z = P.Total + C.Qty`);
    expect(P()).toBe('1/3/11 ; 2/11/11 ; 3/5/300');
  });
  it('the WHERE is read once: the rows it kept are applied even when the target no longer meets it', async () => {
    setup();
    expect(await run(`UPDATE ${J} SET P.Total = P.Total + C.Qty WHERE P.Total < 10`)).toEqual({ ok: true, count: 3 });
    expect(P()).toBe('1/21/100 ; 2/10/200 ; 3/5/300');
    db.exec('UPDATE P SET Total = 0 WHERE ID = 1');
    await run(`UPDATE ${J} SET P.Total = P.Total + 8 WHERE P.Total < 10`);
    expect(P()).toBe('1/24/100 ; 2/10/200 ; 3/5/300');
    db.exec('UPDATE P SET Total = 0 WHERE ID = 1');
    expect(await run(`UPDATE ${J} SET P.Total = P.Total + C.Qty WHERE C.Qty > 5`)).toEqual({ ok: true, count: 2 });
    expect(P()).toBe('1/16/100 ; 2/10/200 ; 3/5/300');
  });
  it('the comma form, the other order of the join, and a LEFT JOIN (a parent without children gets Null)', async () => {
    setup(); await run('UPDATE P, C SET P.Total = P.Total + C.Qty WHERE P.ID = C.PID'); expect(P()).toBe('1/21/100 ; 2/11/200 ; 3/5/300');
    db.exec('UPDATE P SET Total = 0 WHERE ID = 1; UPDATE P SET Total = 10 WHERE ID = 2');
    await run('UPDATE C INNER JOIN P ON P.ID = C.PID SET P.Total = C.Qty'); expect(P()).toBe('1/9/100 ; 2/1/200 ; 3/5/300');
    db.exec('UPDATE P SET Total = 0 WHERE ID = 1; UPDATE P SET Total = 10 WHERE ID = 2');
    expect(await run('UPDATE P LEFT JOIN C ON P.ID = C.PID SET P.Total = P.Total + C.Qty')).toEqual({ ok: true, count: 5 });
    expect(P()).toBe('1/21/100 ; 2/11/200 ; 3//300');
  });
  it('UPDATE DISTINCTROW: one pass for each combination of the records its SET names', async () => {
    setup(); expect(await run(`UPDATE DISTINCTROW ${J} SET P.Total = P.Total + 1`)).toEqual({ ok: true, count: 2 }); expect(P()).toBe('1/1/100 ; 2/11/200 ; 3/5/300');
    db.exec('UPDATE P SET Total = 0 WHERE ID = 1; UPDATE P SET Total = 10 WHERE ID = 2');
    expect(await run(`UPDATE DISTINCTROW ${J} SET P.Total = P.Total + C.Qty`)).toEqual({ ok: true, count: 4 }); expect(P()).toBe('1/21/100 ; 2/11/200 ; 3/5/300');
    db.exec('UPDATE P SET Total = 0 WHERE ID = 1; UPDATE P SET Total = 10 WHERE ID = 2');
    expect(await run(`UPDATE DISTINCTROW ${J} SET P.Total = P.Total + 1 WHERE C.Qty > 5`)).toEqual({ ok: true, count: 1 }); expect(P()).toBe('1/1/100 ; 2/10/200 ; 3/5/300');
  });
  it('a criterion on an indexed field of the children does not reorder the join rows: the children go by rowid, not by the index', async () => {
    // the order of the rows is part of the result here (each row reads what the one before left): the index on N (N > 0 walked by N) would give 3, 2, 1
    createTable(db, t('P2', [f('ID', 'number', { ...int, primaryKey: true }), f('V', 'number', int)]));
    createTable(db, t('C2', [f('ID', 'number', { ...int, primaryKey: true }), f('P', 'number', int), f('N', 'number', { ...int, indexed: 'yesDuplicates' })]));
    db.exec('INSERT INTO P2 VALUES (1, 0), (2, 0)');
    db.exec('INSERT INTO C2 VALUES (1, 1, 30), (2, 1, 20), (3, 1, 10), (4, 2, 5), (5, 2, 1)');
    const sql = 'UPDATE P2 INNER JOIN C2 ON P2.ID = C2.P SET P2.V = P2.V * 10 + C2.ID WHERE C2.N > 0';
    // no switch reaches the JavaScript path in a run (runAction takes no fastPath): the expectation is computed by hand, children by rowid: 123 and 45
    expect(await run(sql)).toEqual({ ok: true, count: 5 });
    expect((db.prepare('SELECT ID, V FROM P2 ORDER BY ID').all() as { ID: number; V: number }[]).map((r) => `${r.ID}/${r.V}`).join(' ; ')).toBe('1/123 ; 2/45');
    // and the rows read for the run carry the plus (no index of N), as fastPath false orders them
    const bound = bindQuery(parseSql(sql), { table: (n) => (isTableName(db, n) ? tableDesign(db, n) : null), query: () => null });
    const a = compileUpdateRows(bound, {}, { locale: 'en-US' })!.snap, b = compileUpdateRows(bound, {}, { locale: 'en-US', fastPath: false })!.snap;
    expect(a.sql).toMatch(/\+"a\d+"\."N" > \?/);
    const rowsOf = (c: typeof a) => db.prepare(c.sql).all(...c.params).map((r) => JSON.stringify(Object.values(r)));
    expect(rowsOf(a)).toEqual(rowsOf(b));
  });
  it('a rule broken in the middle refuses the whole statement, nothing written', async () => {
    setup('<20');
    expect(await run(`UPDATE ${J} SET P.Total = P.Total + C.Qty`)).toMatchObject({ ok: false, reason: 'rowErrors' });
    expect(P()).toBe('1/0/100 ; 2/10/200 ; 3/5/300');
  });
  it('the count announced before the run is the join rows, as the run reports', () => {
    setup();
    expect(actionCount(db, { kind: 'sql', sql: `UPDATE ${J} SET P.Total = P.Total + C.Qty` }, {}, ctx)).toEqual({ count: 4, table: 'P' });
  });
});
