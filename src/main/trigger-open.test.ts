// The open's own writes (version stamp, migrations) never fire a trigger of a received base.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './db/file-format';
import { createTable } from './db/schema';
import { saveObject } from './db/objects';
import { f, t } from '../shared/test-fixtures';
import { Session } from './session';

const probe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };

describe('opening a base made by another app version', () => {
  it('fires no trigger of the file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-open-'));
    const p = path.join(dir, 'r.basecraft'); createBaseFile(p, '0.0.0');
    const db = openBaseFile(p, 'write', '0.0.0').db;
    createTable(db, t('Marker', [f('Id', 'autoNumber'), f('X', 'shortText', { size: 20 })]));
    db.exec(`CREATE TRIGGER m1 AFTER UPDATE ON bc_meta BEGIN INSERT INTO Marker (X) VALUES ('m1'); END`);
    db.close();
    const s = Session.open(p, { appVersion: '9.9.9', region: 'en-US', probe, sessionId: 'a' } as never);
    s.close();
    const d = new DatabaseSync(p, { readOnly: true });
    try { expect(d.prepare('SELECT count(*) AS n FROM Marker').get()).toEqual({ n: 0 }); } finally { d.close(); }
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('Split Database', () => {
  it('fires no trigger of the file in the data file it makes, and leaves no target', async () => {
    const { splitDatabase } = await import('./db/split');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-split-'));
    const p = path.join(dir, 'r.basecraft'); createBaseFile(p, '0.0.0');
    const db = openBaseFile(p, 'write', '0.0.0').db;
    createTable(db, t('Marker', [f('Id', 'autoNumber'), f('X', 'shortText', { size: 20 })]));
    db.exec(`CREATE TRIGGER s1 AFTER DELETE ON bc_objects BEGIN INSERT INTO Marker (X) VALUES ('s1'); END`);
    saveObject(db, 'form', 'F', { formatVersion: '1.0' }, null);
    const target = path.join(dir, 'data.basecraft');
    expect(() => splitDatabase(db, p, target, '0.0.0')).toThrow(/contentDisabled|not authorized/);
    expect(fs.existsSync(target)).toBe(false);
    expect(db.prepare('SELECT count(*) AS n FROM Marker').get()).toEqual({ n: 0 });
    db.close(); fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('schema code of a received file', () => {
  it('cannot make a statement build a huge value (expression index)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-lim-'));
    const p = path.join(dir, 'r.basecraft'); createBaseFile(p, '0.0.0');
    const raw = openBaseFile(p, 'write', '0.0.0').db;
    createTable(raw, t('T', [f('Id', 'autoNumber')]));
    raw.close();
    const x = new DatabaseSync(p);   // no limit: the way a hostile file is made
    x.exec(`CREATE INDEX ix ON T (length(printf('%200000000d', Id)))`);   // an empty table: nothing is built yet
    x.close();
    const db = openBaseFile(p, 'write', '0.0.0').db;
    const t0 = Date.now();
    expect(() => db.exec('INSERT INTO T DEFAULT VALUES')).toThrow(/too big/);
    expect(Date.now() - t0).toBeLessThan(400);
    db.close(); fs.rmSync(dir, { recursive: true, force: true });
  });
});
