// The data session of the separate web server (Session `web: true`) opens no linked file but a BaseCraft data file in the folder of the served base (or below it): any other linked file is refused
// whatever it holds or whether it exists. The desktop's own session (also what "Serve on the network" uses) reads them as always.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createBaseFile, openBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { createTable } from './db/schema';
import { addFileLinks, addLinks } from './links/store';
import { Session, type SessionDeps } from './session';
import { defaultSpec } from '../shared/import-text';
import { localeInfo } from '../shared/locale-format';
import { f, t } from '../shared/test-fixtures';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'en-US', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };

let dir: string, fe: string, csv: string, data: string;
const opened: Session[] = [];
const open = (d: Partial<SessionDeps> = {}) => { const x = Session.open(fe, { ...deps, ...d }); opened.push(x); return x; };

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcwebfiles-')));
  fe = join(dir, 'front.basecraft');
  csv = join(dir, 'liste.csv');
  data = join(dir, 'data.basecraft');
  fs.writeFileSync(csv, 'id;nom\r\n1;A\r\n2;B');
  createBaseFile(data, '0.0.0');
  const back = openBaseFile(data, 'write', '0.0.0').db;
  createTable(back, t('Items', [f('Nom', 'shortText')]));
  back.exec("INSERT INTO Items (Nom) VALUES ('x')");
  back.close();
  createBaseFile(fe, '0.0.0');
  const front = openBaseFile(fe, 'write', '0.0.0').db;
  const info = localeInfo('en-US');
  const fields = [{ name: 'id', type: 'longInteger' as const, indexed: 'no' as const, skip: false }, { name: 'nom', type: 'shortText' as const, indexed: 'no' as const, skip: false }];
  addFileLinks(front, fe, 'text', csv, [{ name: 'Liste', remote: 'liste', props: { spec: { ...defaultSpec(info), delimiter: ';', hasHeader: true, encoding: 'utf-8', fields }, columns: ['id', 'nom'] } }]);
  addLinks(front, fe, 'basecraft', data, ['Items']);
  front.close();
});
afterEach(async () => { for (const x of opened.splice(0)) await x.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const backEnd = (file: string, table = 'Items') => {
  createBaseFile(file, '0.0.0');
  const db = openBaseFile(file, 'write', '0.0.0').db;
  createTable(db, t(table, [f('Nom', 'shortText')]));
  db.exec(`INSERT INTO ${table} (Nom) VALUES ('x')`);
  db.close();
};
const link = (table: string, file: string) => { const db = openBaseFile(fe, 'write', '0.0.0').db; addLinks(db, fe, 'basecraft', file, [table]); db.close(); };
const OFF = /^bc:linkUnavailable\|unsupportedKind\|$/;
const reads = async (s: Session, name: string) => (await s.page(name, { offset: 0, limit: 10 })).rows.length;

describe('linked files in a data session', () => {
  it('the desktop session reads a text file and a data file (control)', async () => {
    const s = open();
    expect(await reads(s, 'Liste')).toBe(2);
    expect(await reads(s, 'Items')).toBe(1);
  });
  it('the web session refuses a text file with no path in the message and no look at the file, and reads the data file beside the base', async () => {
    const s = open({ web: true });
    await expect(reads(s, 'Liste')).rejects.toThrow(OFF);
    expect(await reads(s, 'Items')).toBe(1);
    fs.rmSync(csv); // gone: still the same answer, not `missingFile`: the path is never read
    await expect(reads(s, 'Liste')).rejects.toThrow(OFF);
  });
  it('a data file below the folder of the base is read; one outside it, by `..` or an absolute path, is not; nor is another base nobody linked', async () => {
    fs.mkdirSync(join(dir, 'sub'));
    backEnd(join(dir, 'sub', 'in.basecraft'), 'Inner');
    backEnd(join(dir, 'unlinked.basecraft'), 'Secret');
    const outer = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcout-')));
    try {
      backEnd(join(outer, 'out.basecraft'), 'Outer');
      link('Inner', join(dir, 'sub', 'in.basecraft')); link('Outer', join(outer, 'out.basecraft'));
      const s = open({ web: true });
      expect(await reads(s, 'Inner')).toBe(1);
      await expect(reads(s, 'Outer')).rejects.toThrow(OFF);
      await expect(reads(s, 'Secret')).rejects.toThrow(); // no link: not a table
    } finally { fs.rmSync(outer, { recursive: true, force: true }); }
  });
  it('a link that leads out of the folder (a directory link) is refused, also when the folder is replaced while serving', async () => {
    const outer = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcout-')));
    try {
      backEnd(join(outer, 'data.basecraft'), 'Elsewhere');
      fs.mkdirSync(join(dir, 'rep')); backEnd(join(dir, 'rep', 'data.basecraft'), 'Rep');
      link('Rep', join(dir, 'rep', 'data.basecraft'));
      fs.symlinkSync(outer, join(dir, 'sub'), 'junction');
      link('Elsewhere', join(dir, 'sub', 'data.basecraft'));
      const s = open({ web: true });
      await expect(reads(s, 'Elsewhere')).rejects.toThrow(OFF);
      fs.rmSync(join(dir, 'rep'), { recursive: true }); fs.symlinkSync(outer, join(dir, 'rep'), 'junction'); // replaced before its first read
      await expect(reads(s, 'Rep')).rejects.toThrow(OFF);
    } finally { try { fs.rmSync(join(dir, 'sub'), { recursive: true }); fs.rmSync(join(dir, 'rep'), { recursive: true }); } catch { /* left to the folder's removal */ } fs.rmSync(outer, { recursive: true, force: true }); }
  });
  it('a page over the cap of the web answers tooLarge before it is built, a single row never, and the halves make the page', async () => {
    const db = openBaseFile(fe, 'write', '0.0.0').db;
    createTable(db, t('Mix', [f('Txt', 'longText')]));
    const ins = db.prepare('INSERT INTO Mix (Txt) VALUES (?)');
    for (let i = 0; i < 12; i++) ins.run('m'.repeat(1_000_000) + i);
    db.close();
    const s = open({ web: true });
    await expect(s.page('Mix', { offset: 0, limit: 12, maxBytes: 4_000_000 })).rejects.toThrow('bc:tooLarge');
    await expect(s.pageSource({ kind: 'table', name: 'Mix' }, { offset: 0, limit: 12, maxBytes: 4_000_000 })).rejects.toThrow('bc:tooLarge');
    expect((await s.page('Mix', { offset: 3, limit: 1, maxBytes: 100 })).rows).toHaveLength(1);
    const whole = await s.page('Mix', { offset: 0, limit: 12 });
    const halves = [...(await s.page('Mix', { offset: 0, limit: 6, maxBytes: 8_000_000 })).rows, ...(await s.page('Mix', { offset: 6, limit: 6, maxBytes: 8_000_000 })).rows];
    expect(halves).toEqual(whole.rows);
  });
  it('the web session builds no copy of a linked Excel file', async () => {
    const s = open({ web: true });
    await expect(s.freshenFileLinks()).resolves.toBeUndefined();
    await expect(s.refreshLinks(['Liste'])).rejects.toThrow('bc:webRefused|later');
  });
});
