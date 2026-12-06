import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { createTable } from './db/schema';
import { saveObject } from './db/objects';
import { Session, type SessionDeps } from './session';
import { f, t } from '../shared/test-fixtures';

// A Data Entry form reads its own records again by key (FormRecords.refreshSession): on a big table the source is never scanned from the start.
let dir: string;
let s: Session;
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: '/home/x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
const ROWS = 50_000;

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcentry-')));
  const p = join(dir, 'big.basecraft');
  createBaseFile(p, '0.0.0');
  const db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, t('Gros', [f('N°', 'autoNumber'), f('Nom', 'shortText')]));
  createTable(db, t('Enf', [f('G', 'number', { numberSize: 'longInteger' }), f('X', 'shortText')]));
  createTable(db, t('Dup', [f('G', 'number', { numberSize: 'longInteger' }), f('Y', 'shortText')]));
  db.exec(`INSERT INTO "Dup"("G", "Y") VALUES (1, 'p'), (1, 'q')`);
  db.exec(`INSERT INTO "Enf"("G", "X") VALUES (1, 'a'), (1, 'b'), (2, 'c')`);
  db.exec('BEGIN');
  const ins = db.prepare('INSERT INTO "Gros"("Nom") VALUES (?)');
  for (let i = 0; i < ROWS; i++) ins.run(`n${i}`);
  db.exec('COMMIT');
  saveObject(db, 'query', 'QJoin', { formatVersion: '1.0', sql: 'SELECT X, Y FROM Enf INNER JOIN Dup ON Enf.G = Dup.G;' }, null);
  saveObject(db, 'query', 'QGros', { formatVersion: '1.0', sql: 'SELECT N°, Nom FROM Gros;' }, null);
  db.close();
  s = Session.open(p, deps);
});
afterEach(() => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('page by key (50 000 rows)', () => {
  it('returns only the rows asked, whatever their place in the source', async () => {
    const all = await s.pageSource({ kind: 'table', name: 'Gros' }, { offset: 0, limit: 3 });
    const ids = [all.rowids[2]!, ROWS, 999_999];
    const p = await s.pageSource({ kind: 'table', name: 'Gros' }, { offset: 0, limit: 10, rowids: ids });
    expect(p.rowids.sort()).toEqual([all.rowids[2]!, ROWS].sort());
    const q = await s.pageSource({ kind: 'query', name: 'QGros' }, { offset: 0, limit: 10, rowids: ids });
    expect(q.rowids.sort()).toEqual([all.rowids[2]!, ROWS].sort());
    expect(q.rows.map((x) => x[1]).sort()).toEqual([`n${ROWS - 1}`, 'n2'].sort());
  });

  it('shows what other users did to the records meanwhile, and reads them far faster than a scan of the source', async () => {
    for (const ref of [{ kind: 'table', name: 'Gros' }, { kind: 'query', name: 'QGros' }] as const) {
      const tail = await s.pageSource({ kind: 'table', name: 'Gros' }, { offset: ROWS - 3, limit: 3 });
      const ids = tail.rowids as number[];
      const before = Date.now();
      let p = await s.pageSource(ref, { offset: 0, limit: 3, rowids: ids, count: false });
      const byKey = Date.now() - before;
      expect(p.rowids.sort()).toEqual([...ids].sort());
      await s.update('Gros', ids[0]!, { Nom: `edited${ref.kind}` });   // another user edits one, deletes another
      if (ref.kind === 'query') await s.delete('Gros', [ids[1]!]);
      p = await s.pageSource(ref, { offset: 0, limit: 3, rowids: ids, count: false });
      expect(p.rows.map((x) => x[1])).toContain(`edited${ref.kind}`);
      if (ref.kind === 'query') expect(p.rowids).toEqual([ids[0], ids[2]]);
      expect(byKey).toBeLessThan(3000);   // loose: the rows come by rowid, whatever the size of the source
    }
  });

  it('a join that fans out (several rows per key record) is refused by key, so the caller scans', async () => {
    const q = { kind: 'query', name: 'QJoin' } as const;
    expect((await s.pageSource(q, { offset: 0, limit: 10 })).rows).toHaveLength(4);   // the key table's first two records appear twice each
    await expect(s.pageSource(q, { offset: 0, limit: 500, rowids: [1, 2] })).rejects.toThrow('bc:invalidArgument');
  });
});
