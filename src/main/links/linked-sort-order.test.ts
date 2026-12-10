// A linked file is read in the text order of the database that links it, never in its own: a data file split before 0.9.3 has no order
// of its own, and a text or Access link is an in-memory copy with none (Access sorts by the database that runs the query).
import { afterEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createBaseFile, openBaseFile, updateOptions } from '../db/file-format';
import { createTable } from '../db/schema';
import { splitDatabase } from '../db/split';
import { addLinks } from './store';
import { Session } from '../session';
import { f, t } from '../../shared/test-fixtures';

const probe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 } as never;
const NAMES = ['Zoe', 'ß', 'éa', 'Eb', 'Æ', 'ae', 'z', 'œ'];
const WORD = 'Æ ae éa Eb œ ß z Zoe';
const opened: Session[] = [];
afterEach(() => { for (const s of opened.splice(0)) s.close(); });
const names = async (s: Session, sql: string) => ((await s.pageSource({ kind: 'sql', sql }, { offset: 0, limit: 50 })).rows.map((r) => r[0]).join(' '));

it.each(['local', 'linked, the data file without an order (split before 0.9.3)', 'split now', 'text file'] as const)('%s: ORDER BY a text follows the database', async (how) => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'bcsortlink-')), fe = join(dir, 'fe.basecraft'), be = join(dir, 'be.basecraft'), csv = join(dir, 'C.csv');
  createBaseFile(fe, '0.0.0');
  const front = openBaseFile(fe, 'write', '0.0.0').db;
  const c = t('C', [f('id', 'number', { numberSize: 'longInteger', primaryKey: true }), f('name', 'shortText')]);
  if (how === 'text file') {
    fs.writeFileSync(csv, 'id;name\r\n' + NAMES.map((n, i) => `${i + 1};${n}`).join('\r\n'), 'utf8');
    front.close();
  } else if (how === 'local' || how === 'split now') {
    createTable(front, c);
    NAMES.forEach((n, i) => front.prepare('INSERT INTO C VALUES (?, ?)').run(i + 1, n));
    if (how === 'split now') splitDatabase(front, fe, be, '0.0.0');
    front.close();
  } else {
    createBaseFile(be, '0.0.0');
    const back = openBaseFile(be, 'write', '0.0.0').db;
    createTable(back, c);
    NAMES.forEach((n, i) => back.prepare('INSERT INTO C VALUES (?, ?)').run(i + 1, n));
    updateOptions(back, (o) => { delete o.sortOrder; });
    back.close();
    addLinks(front, fe, 'basecraft', be, ['C']);
    front.close();
  }
  const s = Session.open(fe, { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' } as never);
  opened.push(s);
  if (how === 'text file') {
    const { defaultSpec } = await import('../../shared/import-text');
    const { localeInfo } = await import('../../shared/locale-format');
    const fields = [{ name: 'id', type: 'longInteger', indexed: 'no', skip: false }, { name: 'name', type: 'shortText', indexed: 'no', skip: false }];
    expect(s.linkTextFile(csv, { ...defaultSpec(localeInfo('fr-FR')), delimiter: ';', hasHeader: true, encoding: 'utf-8', fields } as never, 'C', null)).toMatchObject({ ok: true });
  }
  expect(await names(s, 'SELECT C.name FROM C ORDER BY C.name')).toBe(WORD);
  expect(await names(s, 'SELECT C.name FROM C ORDER BY C.name DESC')).toBe('Zoe z ß œ Eb éa Æ ae');   // Æ and ae tie: their own order, as in the local table
  expect(await names(s, 'SELECT TOP 3 C.name FROM C ORDER BY 1')).toBe('Æ ae éa');
});
