import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { createTable } from './db/schema';
import { addLinks } from './links/store';
import { Session, type SessionDeps } from './session';
import { f, t } from '../shared/test-fixtures';

// A lookup list over a linked table is ordered as over a local one: by the first shown column, then by the bound column.
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
const dirs: string[] = [];
const opened: Session[] = [];
afterEach(() => { for (const x of opened.splice(0)) x.close(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function make(linked: boolean): Session {
  const dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bclk-')));
  dirs.push(dir);
  const fe = join(dir, 'f.basecraft'), fb = join(dir, 'b.basecraft');
  const cli = t('Cli', [f('id', 'autoNumber'), f('code', 'shortText'), f('Nom', 'shortText')]);
  const ped = t('Ped', [f('id', 'autoNumber'),
    f('byId', 'number', { numberSize: 'longInteger', lookup: { kind: 'table', table: 'Cli', columnCount: 2, columnWidths: [0, 1440], limitToList: true } }),
    f('byNom', 'number', { numberSize: 'longInteger', lookup: { kind: 'table', table: 'Cli', columnCount: 3, columnWidths: [0, 0, 1440], boundColumn: 1, limitToList: true } })]);
  const fill = (db: ReturnType<typeof openBaseFile>['db']) => db.exec(`INSERT INTO Cli (code, Nom) VALUES ('AB','Zoe'),('ab ','Ana'),(NULL,'Nul'),('0','Zero'),('B','ana'),('é','Eve')`);
  createBaseFile(fb, '0.0.0');
  let db = openBaseFile(fb, 'write', '0.0.0').db;
  if (!linked) db.close();
  const target = linked ? fb : fe;
  if (!linked) { createBaseFile(fe, '0.0.0'); db = openBaseFile(fe, 'write', '0.0.0').db; }
  createTable(db, cli); fill(db);
  if (linked) { db.close(); createBaseFile(fe, '0.0.0'); db = openBaseFile(fe, 'write', '0.0.0').db; }
  createTable(db, ped);
  if (linked) addLinks(db, fe, 'basecraft', target, ['Cli']);
  db.close();
  const s = Session.open(fe, deps);
  opened.push(s);
  s.setContentEnabled(s.activeContent().fingerprint);
  return s;
}

describe('lookup list order, local table or linked table', () => {
  it('the same rows in the same order', async () => {
    for (const field of ['byId', 'byNom']) {
      const a = await make(false).lookup('Ped', field), b = await make(true).lookup('Ped', field);
      expect(b.rows.length).toBe(6);
      expect(b.rows).toEqual(a.rows);
    }
  });
});
