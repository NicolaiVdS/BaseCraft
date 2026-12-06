// Test support (not imported by the server): a published base with the e2e fake server's Clients link, in a temporary folder.
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createBaseFile, openBaseFile } from '../main/db/file-format';
import { addServerLinks } from '../main/links/store';
import type { RemoteTable } from '../main/connectors/connector';
import { f, t } from '../shared/test-fixtures';
import { createTable } from '../main/db/schema';
import { addAttachments } from '../main/db/attachments';
import { saveObject } from '../main/db/objects';

export const FAKE_KEY = 'postgresql://db.example:5432/ventes?tls=verify-full';
const clients: RemoteTable = { name: 'Clients', remote: 'Clients', schema: 'public', key: ['id'], skipped: [],
  design: t('Clients', [f('id', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Nom', 'shortText'), f('Ville', 'shortText')]) };

/** A `.basecraftr` whose Clients table is the fake server's (HostOpen.fakeServer), a local table Docs holding three files in its row 1, in a new temporary folder. */
export function publishedBase(): { dir: string; base: string } {
  const dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcweb-')));
  const base = join(dir, 'demo.basecraftr');
  createBaseFile(base, '0.0.0');
  const db = openBaseFile(base, 'write', '0.0.0').db;
  addServerLinks(db, 'postgresql', { host: 'db.example', port: 5432, database: 'ventes', user: 'ana', tls: 'verify-full', timeout: 60 }, [clients]);
  createTable(db, t('Docs', [f('Nom', 'shortText'), f('Pieces', 'attachment')])); // a local table with files: readable on the web, never writable
  saveObject(db, 'query', 'Q_Clients', { formatVersion: '1.0', sql: 'SELECT id AS Ident, Nom, Ville FROM Clients' }, null); // updatable, its key column renamed
  db.exec("INSERT INTO Docs (Nom) VALUES ('A')");
  addAttachments(db, 'Docs', 'Pieces', 1, [{ name: 'note.txt', data: Buffer.from('hello') }, { name: 'page.html', data: Buffer.from('<script>alert(1)</script>') }, { name: 'run.exe', data: Buffer.from('MZ') }]);
  db.close();
  return { dir, base };
}
