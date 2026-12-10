// What a read keeps over a LINKED table while a write into that table is under way is not served after it. The link's connection is its own: its PRAGMA data_version does not
// move for its own writes, and the front-end's total_changes() does not see them (Session.writeSeq). Same cases as source-stale.test.ts, over a linked file.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import type { RiskProbe } from '../db/location-risk';
import { addLinks, sourceRows } from '../links/store';
import { Session } from '../session';
import type { SourcePageRequest } from '../../shared/record-source';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';
import type { QueryRef } from './source';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const sqlRef = (sql: string): QueryRef => ({ kind: 'sql', sql });
let dir: string, session: Session, back: string;

/** The back-end file of each kind, seeded with 60 rows of T(id, g, l, txt), in one transaction (a commit each is a disk sync each: seconds on a busy machine, the hook timed out). */
function backEnd(kind: 'basecraft' | 'sqlite'): string {
  const p = path.join(dir, kind === 'basecraft' ? 'back.basecraft' : 'back.sqlite');
  if (kind === 'basecraft') {
    createBaseFile(p, '0.0.0');
    const d = openBaseFile(p, 'write', '0.0.0').db;
    createTable(d, t('T', [f('id', 'autoNumber'), f('g', 'number', { numberSize: 'byte' }), f('l', 'number', { numberSize: 'longInteger' }), f('txt', 'shortText', { size: 20 })]));
    const ins = d.prepare('INSERT INTO T(g,l,txt) VALUES (?,?,?)');
    d.exec('BEGIN');
    for (let k = 0; k < 60; k++) ins.run(k % 3, k % 11, 'w' + (k % 7));
    d.exec('COMMIT');
    d.close();
  } else {
    const d = new DatabaseSync(p);
    d.exec('CREATE TABLE T (id INTEGER PRIMARY KEY, g INTEGER, l INTEGER, txt TEXT)');
    const ins = d.prepare('INSERT INTO T(g,l,txt) VALUES (?,?,?)');
    d.exec('BEGIN');
    for (let k = 0; k < 60; k++) ins.run(k % 3, k % 11, 'w' + (k % 7));
    d.exec('COMMIT');
    d.close();
  }
  return p;
}
function open(kind: 'basecraft' | 'sqlite'): void {
  back = backEnd(kind);
  const fe = path.join(dir, 'front.basecraft');
  createBaseFile(fe, '0.0.0');
  const d = openBaseFile(fe, 'write', '0.0.0').db;
  addLinks(d, fe, kind, back, ['T']);
  d.close();
  session = Session.open(fe, { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' });
  session.setContentEnabled(session.activeContent().fingerprint);
}
afterEach(async () => {
  await session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => { dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bclkstale-'))); });

describe.each(['basecraft', 'sqlite'] as const)('a read kept over a linked %s file while a write is under way', (kind) => {
  const M = ' AND Now() Is Not Null';   // a call of Now(): the plain path answers, the oracle
  const Q = (m: string): [string, string, SourcePageRequest][] => [
    ['union', `SELECT txt FROM T WHERE g = 0${m} UNION SELECT txt FROM T WHERE g = 1`, { offset: 0, limit: 100 }],
    ['union count', `SELECT txt, l FROM T WHERE g = 0${m} UNION SELECT txt, l FROM T WHERE g = 1`, { offset: 0, limit: 0 }],
  ];
  const check = async (when: string, strict = true) => {
    for (const [k, [name, sql, req]] of Q('').entries()) {
      const got = await session.pageSource(sqlRef(sql), req);
      const want = await session.pageSource(sqlRef(Q(M)[k]![1]), req);
      if (strict) expect(got, `${when} [${name}]`).toEqual(want);
    }
  };
  beforeEach(() => open(kind));

  it.each(['insert', 'update', 'delete', 'insertMany', 'action'] as const)('a read issued while %s is in flight', async (op) => {
    await check('warm');
    const p = op === 'insert' ? session.insert('T', { g: 2, l: 77, txt: 'mid' })
      : op === 'update' ? session.update('T', 3, { l: 12345, txt: 'upd' })
      : op === 'delete' ? session.delete('T', [3])
      : op === 'action' ? session.runAction({ kind: 'sql', sql: `UPDATE T SET txt = 'act', g = 1 WHERE l = 4` }, {}, { skipFailures: false, replaceTable: false })
      : session.insertMany('T', [{ g: 0, l: 55, txt: 'a' }, { g: 1, l: 56, txt: 'b' }]);
    const during = check('during', false);
    await Promise.all([p, during]);
    await check('after');
  });

  it('reads between the writes of a script transaction, then its rollback', async () => {
    await check('warm');
    session.scriptTransaction('begin');
    await session.insert('T', { g: 0, l: 91, txt: 'tx1' });
    await check('after the first');
    await session.insert('T', { g: 1, l: 92, txt: 'tx2' });
    await check('after the second');
    session.scriptTransaction('rollback');
    await check('after the rollback');
  });

  it('a read in the middle of a transaction on the link own connection (a statement done, the commit not yet)', async () => {
    await check('warm');
    const ldb = (session as unknown as { links: { open(id: string, w: boolean): { db: DatabaseSync } } }).links.open(sourceRows((session as unknown as { conn(): DatabaseSync }).conn())[0]!.id, true).db;
    ldb.exec('BEGIN');
    try {
      ldb.exec(`INSERT INTO T(g,l,txt) VALUES (0, 2, 'inside')`);
      await check('inside, after a statement');
      ldb.exec(`UPDATE T SET txt = 'inside2' WHERE txt = 'inside'`);
      await check('inside, after the next');
    } finally { ldb.exec('ROLLBACK'); }
    await check('after the rollback');
  });
});
