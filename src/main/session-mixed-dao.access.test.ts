import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { createTable } from './db/schema';
import { addLinks } from './links/store';
import { Session, type SessionDeps } from './session';
import { f, t } from '../shared/test-fixtures';

// BASECRAFT_DAO_CMP=<folder holding input.json, output.json (rows DAO gave, DAO.DBEngine.120 on two linked .accdb files and a local table) and a.accdb, b.accdb>:
// the same queries on BaseCraft over a local table and the two linked Access databases must give the same rows.
const dir = process.env.BASECRAFT_DAO_CMP;
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };

describe.skipIf(!dir)('queries over a local table and two linked Access files, against DAO', () => {
  it('give the rows DAO gives', async () => {
    const input = JSON.parse(fs.readFileSync(join(dir!, 'input.json'), 'utf8')) as { tables: Record<string, unknown[][]>; queries: string[] };
    const output = JSON.parse(fs.readFileSync(join(dir!, 'output.json'), 'utf8')) as ({ ok: true; rows: unknown[][] } | { ok: false; error: string })[];
    const work = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcdao-')));
    try {
      for (const n of ['a', 'b']) fs.copyFileSync(join(dir!, `${n}.accdb`), join(work, `${n}.accdb`));
      const fe = join(work, 'front.basecraft');
      createBaseFile(fe, '0.0.0');
      const db = openBaseFile(fe, 'write', '0.0.0').db;
      createTable(db, t('L', [f('id', 'number', { numberSize: 'longInteger' }), f('k', 'shortText', { size: 40 }), f('n', 'number', { numberSize: 'longInteger' }), f('d', 'dateTime'), f('m', 'currency')]));
      const ins = db.prepare('INSERT INTO "L" ("id","k","n","d","m") VALUES (?,?,?,?,?)');
      for (const r of input.tables.L!) ins.run(...(r as never[]));
      addLinks(db, fe, 'access', join(work, 'a.accdb'), ['A']);
      addLinks(db, fe, 'access', join(work, 'b.accdb'), ['B']);
      db.close();
      const s = Session.open(fe, deps);
      try {
        let same = 0;
        const diffs: string[] = [];
        for (const [i, sql] of input.queries.entries()) {
          const want = output[i]!;
          if (!want.ok) { diffs.push(`#${i} DAO refused: ${want.error} :: ${sql}`); continue; }
          const got = (await s.pageSource({ kind: 'sql', sql }, { offset: 0, limit: 5000 })).rows;
          if (JSON.stringify(got) === JSON.stringify(want.rows)) same++;
          else diffs.push(`#${i} ${sql}\n  BaseCraft ${got.length} rows, DAO ${want.rows.length}\n  first diff: ${got.findIndex((r, k) => JSON.stringify(r) !== JSON.stringify(want.rows[k]))}\n  ${JSON.stringify(got[0])}\n  ${JSON.stringify(want.rows[0])}`);
        }
        if (process.env.BASECRAFT_DAO_LOG) fs.writeFileSync(process.env.BASECRAFT_DAO_LOG, `same ${same} of ${input.queries.length}\n${diffs.join('\n')}`);
        expect(diffs).toEqual([]);
      } finally { s.close(); }
    } finally { try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* a session closing */ } }
  }, 240_000);
});
