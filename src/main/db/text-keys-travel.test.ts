// Text keys (text-keys.ts) follow a table into another file: a copy between databases, a repair.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { DEFAULT_COPY_OPTIONS, emptySelection } from '../../shared/copy-objects';
import { CANON } from '../../shared/coerce';
import { f, t } from '../../shared/test-fixtures';
import { copyObjects } from './copy-objects';
import { createBaseFile, openBaseFile } from './file-format';
import { repairBase } from './repair';
import { insertRow } from './write-layer';
import { createTable, tableDesign } from './schema';
import { applyTextKeys } from './text-keys';
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bckeysmeet-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
const mk = (n: string) => { const p = path.join(dir, n); createBaseFile(p, '0.0.0'); return { p, db: openBaseFile(p, 'write', '0.0.0').db }; };
const seeded = async (n: string) => {
  const s = mk(n);
  createTable(s.db, t('Codes', [f('Id', 'autoNumber'), f('Code', 'shortText', { indexed: 'yesNoDuplicates' })]));
  expect(applyTextKeys(s.db, tableDesign(s.db, 'Codes')).ok).toBe(true);
  for (const c of ['abc', 'straße']) expect((await insertRow(s.db, tableDesign(s.db, 'Codes'), { Code: c }, CANON)).ok).toBe(true);
  expect((await insertRow(s.db, tableDesign(s.db, 'Codes'), { Code: 'ABC' }, CANON)).ok).toBe(false);
  return s;
};
const tries = async (db: ReturnType<typeof openBaseFile>['db']) => { const o: Record<string, boolean> = {}; for (const c of ['ABC', 'STRASSE', 'new']) o[c] = (await insertRow(db, tableDesign(db, 'Codes'), { Code: c }, CANON)).ok; return o; };
it('a copied table keeps its text keys', async () => {
  const s = await seeded('s.basecraft'), d = mk('d.basecraft');
  copyObjects(s.db, d.db, { ...emptySelection(), tables: ['Codes'] } as never, DEFAULT_COPY_OPTIONS);
  const r = await tries(d.db); s.db.close(); d.db.close();
  expect(r).toEqual({ ABC: false, STRASSE: false, new: true });
});
it('a repaired file keeps its text keys', async () => {
  const s = await seeded('r.basecraft'); s.db.close();
  const target = path.join(dir, 'out.basecraft');
  await repairBase(s.p, { target, appVersion: '0.0.0' } as never);
  const db = openBaseFile(target, 'write', '0.0.0').db; const r = await tries(db); db.close();
  expect(r).toEqual({ ABC: false, STRASSE: false, new: true });
});
