import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { createTable } from './db/schema';
import { addLinks } from './links/store';
import { Session, type SessionDeps } from './session';
import type { Relation } from '../shared/api';
import { f, t } from '../shared/test-fixtures';

// A relation changed so that one side is a linked table is never enforced: the FOREIGN KEY and the cascade of the enforced one it replaces leave the child table.
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
const rel = (o: Partial<Relation>): Relation => ({ name: '', parentTable: 'P', parentFields: ['id'], childTable: 'C', childFields: ['p'], enforce: true, cascadeUpdate: false, cascadeDelete: false, joinType: 1, ...o });
let dir: string, fe: string, s: Session;
const ddl = () => { const d = new DatabaseSync(fe, { readOnly: true }); try { return (d.prepare(`SELECT sql FROM sqlite_master WHERE name = 'C'`).get() as { sql: string }).sql; } finally { d.close(); } };

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcrel-')));
  fe = join(dir, 'f.basecraft');
  const fb = join(dir, 'b.basecraft');
  createBaseFile(fb, '0.0.0');
  let db = openBaseFile(fb, 'write', '0.0.0').db;
  createTable(db, t('P2', [f('id', 'autoNumber'), f('name', 'shortText')]));
  db.exec(`INSERT INTO P2 (name) VALUES ('a'), ('b')`);
  db.close();
  createBaseFile(fe, '0.0.0');
  db = openBaseFile(fe, 'write', '0.0.0').db;
  createTable(db, t('P', [f('id', 'autoNumber'), f('name', 'shortText')]));
  db.exec(`INSERT INTO P (name) VALUES ('a'), ('b')`);
  createTable(db, t('C', [f('id', 'autoNumber'), f('p', 'number', { numberSize: 'longInteger' }), f('x', 'shortText')]));
  db.exec(`INSERT INTO C (p, x) VALUES (1, 'c1'), (2, 'c2')`);
  addLinks(db, fe, 'basecraft', fb, ['P2']);
  db.close();
  s = Session.open(fe, deps);
  s.setContentEnabled(s.activeContent().fingerprint);
});
afterEach(() => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('an enforced relation changed to a linked table', () => {
  it('the child keeps no FOREIGN KEY and no cascade', async () => {
    expect(s.saveRelation(rel({ cascadeDelete: true }), null)).toMatchObject({ ok: true });
    expect(ddl()).toContain('FOREIGN KEY');
    expect(s.saveRelation(rel({ name: 'PC', parentTable: 'P2', enforce: false }), 'PC')).toMatchObject({ ok: true });
    expect(ddl()).not.toContain('FOREIGN KEY');
    expect(await s.insert('C', { p: 99, x: 'orphan' })).toMatchObject({ ok: true });   // a relation to a linked table is not enforced
    expect(await s.delete('P', [1])).toEqual({ ok: true, count: 1 });
    expect(s.listRelations().map((r) => [r.parentTable, r.enforce])).toEqual([['P2', false]]);
  });
  it('deleting it, once its table is a link, leaves no FOREIGN KEY either', () => {
    s.saveRelation(rel({ cascadeDelete: true }), null);
    s.saveRelation(rel({ name: 'PC', parentTable: 'P2', enforce: false }), 'PC');
    expect(s.deleteRelation('PC')).toEqual({ ok: true });
    expect(ddl()).not.toContain('FOREIGN KEY');
  });
  it('a linked relation changed back to a local enforced one makes the key, and deleting that takes it away', () => {
    expect(s.saveRelation(rel({ parentTable: 'P2', enforce: false }), null)).toMatchObject({ ok: true, relation: { name: 'P2C' } });
    expect(s.saveRelation(rel({ name: 'P2C', cascadeDelete: true }), 'P2C')).toMatchObject({ ok: true });
    expect(ddl()).toContain('ON DELETE CASCADE');
    expect(s.deleteRelation('P2C')).toEqual({ ok: true });
    expect(ddl()).not.toContain('FOREIGN KEY');
  });
});
