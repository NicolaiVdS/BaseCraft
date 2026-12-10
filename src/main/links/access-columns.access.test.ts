// Needs Microsoft Access's database engine (Windows) and BASECRAFT_ACCESS_TESTS=1: a real .accdb with Date/Time Extended, Replication ID,
// Hyperlink, Attachment and multivalued fields, made by the engine (DAO alone, no Access window), must give BaseCraft what the engine reads.
import { afterAll, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';

const derivations = vi.hoisted(() => ({ n: 0 }));
vi.mock('mdb-reader-database', async (orig) => {
  const m = await orig<typeof import('mdb-reader-database')>();
  // a Proxy, not a subclass: the guard patches Database.prototype, which a subclass would hide from the reader
  return { Database: new Proxy(m.Database, { construct(t, args, nt) { derivations.n++; return Reflect.construct(t, args, nt); } }) };
});
import { readFileStructure } from '../import/access-file-structure';
import { specialColumns } from './access-columns';
import { accessDesign, hasFraction, loadAccessCache, openAccess } from './access';

const installed = process.platform === 'win32' && process.env.BASECRAFT_ACCESS_TESTS === '1' && spawnSync('reg', ['query', 'HKCR\\DAO.DBEngine.120'], { stdio: 'ignore' }).status === 0;
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'bctypes-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe.skipIf(!installed)('the types BaseCraft reads through its own layer, in a real .accdb (BASECRAFT_ACCESS_TESTS=1)', () => {
  it.each([['plain', undefined], ['protected', 'secret1']])('%s file: the values the engine reads', (name, password) => {
    const file = join(tmp, `${name}.accdb`);
    const made = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, '../../../tests/helpers/make-types-accdb.ps1'), '-Path', file, ...(password ? ['-Password', password] : [])], { encoding: 'utf8', windowsHide: true });
    expect(made.stdout.trim(), made.stderr).toBe('ok');
    const engine = (JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')) as { rows: { Id: string; Ext: string | null; Guid: string | null; Hyper: string }[] }).rows;
    expect(engine).toHaveLength(7);
    const before = derivations.n;
    const r = openAccess(file, password);
    // a table of Long Text columns costs no key derivation of ours until its hyperlink marks are asked for
    const notes = r.getTable('Notes');
    expect(notes.getData().map((x) => x.M)).toEqual(['note']);
    expect(derivations.n - before).toBe(0);
    expect([...specialColumns(notes).hyperlink]).toEqual(['h']);
    expect(derivations.n - before).toBe(password ? 1 : derivations.n - before);
    const t = r.getTable('T');

    // what the layer found, and the design
    const sp = specialColumns(t);
    expect([...sp.extended]).toEqual(['ext']);
    expect([...sp.hyperlink]).toEqual(['hyper']);
    expect([...sp.complex.entries()].map(([k, c]) => [k, c.kind, c.valueType])).toEqual([['att', 'attachment', undefined], ['mv', 'value', 'integer']]);
    const { design, skipped } = accessDesign(t);
    expect(skipped).toEqual(['Att', 'Mv']);
    expect(design.fields.map((f) => [f.name, f.props.type])).toEqual([['Id', 'autoNumber'], ['Ext', 'dateTime'], ['Guid', 'shortText'], ['Hyper', 'longText']]);

    // the raw values: the extended text with its fraction, the complex id as a number
    const raw = t.getData();
    expect(raw.map((x) => x.Ext)).toEqual(engine.map((e) => e.Ext?.replace(/\.(\d{7}).*/, '.$1') ?? null));
    expect(raw[0]!.Att).toBe(raw[0]!.Mv); // the first row holds the two complex ids: both are the numbers of their own tables
    expect(typeof raw[0]!.Att).toBe('number');
    expect(raw.slice(1).every((x) => x.Att === null || typeof x.Att === 'number')).toBe(true);
    expect(raw.map((x) => hasFraction(x.Ext))).toEqual([true, false, true, true, true, true, false]);

    // what a link or an import stores: whole seconds, years from 100, the GUID as the engine shows it
    const rows = loadAccessCache(r, ['T', 'Plain']).db.prepare('SELECT * FROM "T" ORDER BY "Id"').all() as { Ext: string | null; Guid: string | null }[];
    expect(rows.map((x) => x.Ext)).toEqual(engine.map((e) => (e.Ext && !e.Ext.startsWith('0001') ? e.Ext.slice(0, 19) : null)));
    expect(rows.map((x) => x.Guid)).toEqual(engine.map((e) => e.Guid));
    const plain = loadAccessCache(r, ['Plain']).db.prepare('SELECT "G" FROM "Plain"').all() as { G: string }[];
    expect(plain).toEqual([{ G: '{09D7A6F2-1E4C-496E-9732-D88CA6A72A45}' }]);

    // the structure of the file is read from the same pages: no second key derivation
    expect(readFileStructure(r, fs.readFileSync(file), password)).toBeDefined();
    const made1 = derivations.n - before;
    if (password) expect(made1).toBe(1); // the reader's own derivation is its own; ours is one, for every table and the structure
    else expect(made1).toBeLessThanOrEqual(1);
  });
});
