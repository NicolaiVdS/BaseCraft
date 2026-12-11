// A data macro that runs inside an update (also one through a join) reads live values, whatever a read kept before: the totals query read once (so kept by
// write sequence) is looked up by the macro (it runs the query itself, never through the kept rows), and a page read while the update is under way is not
// served after it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { createTable } from '../db/schema';
import { Session } from '../session';
import type { MacroDef, MacroItem } from '../../shared/macro/model';
import { f, t } from '../../shared/test-fixtures';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const int = { numberSize: 'longInteger' as const };
const act = (action: string, args: Record<string, string> = {}, items?: MacroItem[]): MacroItem => ({ k: 'action', action, args, ...(items && { items }) });
const def = (...items: MacroItem[]): MacroDef => ({ formatVersion: '1.0', items });
const opts = { skipFailures: false, replaceTable: false };
let dir: string, session: Session, db: DatabaseSync;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcmk-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('A', [f('id', 'autoNumber'), f('v', 'number', int)]));
  createTable(db, t('B', [f('id', 'autoNumber'), f('aid', 'number', int)]));
  createTable(db, t('Log', [f('id', 'autoNumber'), f('seen', 'number', int)]));
  for (const v of [1, 2, 4]) await session.insert('A', { v });
  for (const aid of [1, 2, 3]) await session.insert('B', { aid });
  session.saveObject('query', 'QTot', { formatVersion: '1.0', sql: 'SELECT Sum(v) AS s, Count(*) AS n FROM A' }, null);
  // after every update of A, the macro looks the totals query up and writes what it gives now
  session.saveDataMacros('A', { events: { afterUpdate: def(act('LookUpRecord', { TableName: 'QTot' }, [act('CreateRecord', { TableName: 'Log' }, [act('SetField', { Name: 'seen', Value: '[QTot].[s] * 1000 + [QTot].[n]' })])])) } });
  session.setContentEnabled(session.activeContent().fingerprint);   // the data macro is active content: enabled after it is saved
});
afterEach(async () => { await session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const total = async () => (await session.pageSource({ kind: 'query', name: 'QTot' }, { offset: 0, limit: 10 })).rows[0];
const logged = () => (db.prepare('SELECT seen FROM Log ORDER BY id').all() as { seen: number }[]).map((r) => r.seen);

describe('a data macro reads live values over a totals query that was kept', () => {
  it('an update of one row', async () => {
    expect(await total()).toEqual([7, 3]);   // read once: kept
    expect(await total()).toEqual([7, 3]);
    const p = session.update('A', 1, { v: 100 });
    const during = total();   // a page read while the update runs
    await Promise.all([p, during]);
    expect(logged().at(-1)).toBe(106 * 1000 + 3);
    expect(await total()).toEqual([106, 3]);
  });

  it('an update through a join: each pass of the macro sees the rows the passes before wrote', async () => {
    expect(await total()).toEqual([7, 3]);
    const p = session.runAction({ kind: 'sql', sql: 'UPDATE A INNER JOIN B ON A.id = B.aid SET A.v = A.v + 10' }, {}, opts);
    const during = total();
    await Promise.all([p, during]);
    expect(logged().slice(-3)).toEqual([17 * 1000 + 3, 27 * 1000 + 3, 37 * 1000 + 3]);
    expect(await total()).toEqual([37, 3]);
  });
});
