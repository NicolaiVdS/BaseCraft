// A write of the session that is not a record transaction looks at the trigger list again before it compiles.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './db/file-format';
import { createTable } from './db/schema';
import { f, t } from '../shared/test-fixtures';
import { Session } from './session';

const probe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };

describe('a write of the session outside a record transaction', () => {
  it('fires no trigger that another process added after the open', async () => {
    const { addLinks } = await import('./links/store');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-wdb-'));
    const data = path.join(dir, 'data.basecraft'); createBaseFile(data, '0.0.0');
    const d = openBaseFile(data, 'write', '0.0.0').db; createTable(d, t('Journal', [f('Id', 'autoNumber')])); d.close();
    const p = path.join(dir, 'r.basecraft'); createBaseFile(p, '0.0.0');
    const db = openBaseFile(p, 'write', '0.0.0').db;
    createTable(db, t('T', [f('Id', 'autoNumber'), f('Nom', 'shortText', { size: 20 })]));
    createTable(db, t('Marker', [f('Id', 'autoNumber'), f('X', 'shortText', { size: 60 })]));
    addLinks(db, p, 'basecraft', data, ['Journal']);
    db.close();
    const s = Session.open(p, { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' } as never);
    await s.page('T', { offset: 0, limit: 5 });
    const rel = { name: 'R1', parentTable: 'Journal', parentFields: ['Id'], childTable: 'T', childFields: ['Id'], enforce: false, cascadeUpdate: false, cascadeDelete: false, joinType: 1 } as never;
    s.saveRelation(rel, null);
    const other = new DatabaseSync(p);
    other.exec(`CREATE TRIGGER zz_del AFTER DELETE ON bc_relations BEGIN INSERT INTO Marker (X) VALUES ('del'); END; CREATE TRIGGER zz_ins AFTER INSERT ON bc_relations BEGIN INSERT INTO Marker (X) VALUES ('ins'); END`);
    other.close();
    expect(() => s.saveRelation({ ...(rel as object), name: 'R2', childFields: ['Nom'] } as never, null)).toThrow(/contentDisabled/);
    s.close();
    const x = new DatabaseSync(p, { readOnly: true });
    try { expect(x.prepare('SELECT count(*) AS n FROM Marker').get()).toEqual({ n: 0 }); } finally { x.close(); }
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
