// A trigger added to a linked BaseCraft file is seen even when the file's size and time are put back as they were.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './db/file-format';
import { createTable } from './db/schema';
import { addLinks } from './links/store';
import { f, t } from '../shared/test-fixtures';
import { Session } from './session';

const probe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };

describe('the linked-file trigger cache', () => {
  it('follows the file content, not only its size and time', async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bc-trc-')));
    const data = path.join(dir, 'data.basecraft'); createBaseFile(data, '0.0.0');
    const d = openBaseFile(data, 'write', '0.0.0').db;
    createTable(d, t('Journal', [f('Id', 'autoNumber'), f('Texte', 'shortText', { size: 20 })]));
    createTable(d, t('Marker', [f('Id', 'autoNumber'), f('X', 'shortText', { size: 60 })]));
    d.exec(`CREATE TRIGGER ok1 AFTER DELETE ON Journal BEGIN SELECT 1; END`);
    d.close();
    const p = path.join(dir, 'r.basecraft'); createBaseFile(p, '0.0.0');
    const db = openBaseFile(p, 'write', '0.0.0').db;
    addLinks(db, p, 'basecraft', data, ['Journal']);
    db.close();
    const s = Session.open(p, { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' } as never);
    s.setContentEnabled(s.activeContent().fingerprint);
    await s.insert('Journal', { Texte: 'a' });
    const FIXED = 1577836800;
    fs.utimesSync(data, FIXED, FIXED);
    s.activeContent();
    const other = new DatabaseSync(data);
    other.exec(`CREATE TRIGGER evil AFTER INSERT ON Journal BEGIN INSERT INTO Marker (X) VALUES ('evil'); END`);
    other.close();
    fs.utimesSync(data, FIXED, FIXED);
    await expect(s.insert('Journal', { Texte: 'b' })).rejects.toThrow(/contentDisabled/);
    s.close();
    const x = new DatabaseSync(data, { readOnly: true });
    try { expect(x.prepare('SELECT count(*) AS n FROM Marker').get()).toEqual({ n: 0 }); } finally { x.close(); }
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60000);
});
