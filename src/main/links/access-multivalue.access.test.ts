// Needs Microsoft Access's database engine (Windows) and BASECRAFT_ACCESS_TESTS=1: a real .accdb with multivalued fields of every kind, made by
// the engine (DAO alone, no Access window), imported; each new table must hold what the engine reads in the field.
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { localeInfo } from '../../shared/locale-format';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { listRelations } from '../db/relations';
import { tableDesign } from '../db/schema';
import { importAccess } from '../import/access-import';
import { readFileStructure } from '../import/access-file-structure';
import { accessDesign, openAccess } from './access';
import { specialColumns, valuesOf } from './access-columns';

const installed = process.platform === 'win32' && process.env.BASECRAFT_ACCESS_TESTS === '1' && spawnSync('reg', ['query', 'HKCR\\DAO.DBEngine.120'], { stdio: 'ignore' }).status === 0;
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'bcmulti-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

type Engine = Record<string, Record<string, { key: string[]; values: string[] }[]>>;
/** The engine shows a Replication ID as `{guid{...}}` and a number as text; both spelled as the import spells them. */
const norm = (v: string) => v.replace(/^\{guid(\{.*\})\}$/, '$1');
const sorted = (v: (string | number | bigint)[]) => v.map((x) => norm(String(x))).sort();

describe.skipIf(!installed)('multivalued fields of a real .accdb (BASECRAFT_ACCESS_TESTS=1)', () => {
  it.each([['plain', undefined], ['protected', 'secret1']])('%s file: every new table holds the values the engine reads', async (name, password) => {
    const file = join(tmp, `${name}.accdb`);
    const made = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, '../../../tests/helpers/make-multivalue-accdb.ps1'), '-Path', file, ...(password ? ['-Password', password] : [])], { encoding: 'utf8', windowsHide: true });
    expect(made.stdout.trim(), made.stderr).toBe('ok');
    const engine = JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')) as Engine & { Dup: { twice: string } };
    const r = openAccess(file, password);

    // the hidden tables, as the layer reads them: by complex number, in the order of the hidden table's own AutoNumber
    const clients = r.getTable('Clients');
    const byId = await valuesOf(clients, 'Couleurs');
    const ids = clients.getData({ columns: ['Num', 'Couleurs'] });
    expect(ids.map((x) => sorted(byId.get(x.Couleurs as number) ?? []))).toEqual(engine.Clients!.Couleurs!.map((x) => x.values));
    expect(byId.get(ids[3]!.Couleurs as number)).toEqual(['e', 'a', 'c']);   // the order they were added in, the engine shows them sorted
    expect(specialColumns(r.getTable('Items')).complex.get('poids')).toMatchObject({ kind: 'value', valueType: 'numeric' });
    expect(accessDesign(clients, false, { files: true })).toMatchObject({ skipped: [], multi: [{ name: 'Couleurs', type: 'text', after: 'Nom' }] });
    expect(accessDesign(clients).skipped).toEqual(['Couleurs']);   // a link still leaves it out, named

    const front = new DatabaseSync(':memory:');
    registerFunctions(front); for (const ddl of SYSTEM_DDL) front.exec(ddl);
    const long = `P${'x'.repeat(59)}`;
    const picked = ['Colors', 'Clients', 'Items', 'NoKey', 'Pair', 'Pair_Vals', long, 'Dup'];
    const structure = { tables: readFileStructure(r, fs.readFileSync(file), password)! };
    expect(structure.tables.length).toBeGreaterThan(0);
    const res = await importAccess({ front, r, jet3: false, source: `${name}.accdb`, tables: picked.map((t) => ({ remote: t, name: t })), linked: [], info: localeInfo('en-US'),
      tick: async () => {}, stopped: () => false, structure: structure as never });
    expect(res.ok).toBe(true);
    const lines = res.ok ? res.report.lines : [];
    expect(lines.filter((l) => l.code === 'fieldSkipped')).toEqual([]);

    const rows = (table: string, cols: string) => front.prepare(`SELECT ${cols} FROM "${table}" ORDER BY rowid`).all().map((x) => Object.values(x as object));
    const keyed = (table: string, key: string[], value: string) => {
      // the values of each parent record, in the table, against the engine's
      const out = new Map<string, string[]>();
      for (const x of front.prepare(`SELECT ${key.map((k) => `"${k}"`).join(', ')}, "${value}" AS v FROM "${table}"`).all() as Record<string, unknown>[]) {
        const k = JSON.stringify(key.map((c) => String(x[c])));
        out.set(k, [...(out.get(k) ?? []), String(x.v)]);
      }
      return out;
    };

    // Clients: the AutoNumber key, text values, the list of choices
    expect(rows('Clients_Couleurs', 'Num, Couleurs').sort()).toEqual([[1, 'b'], [1, 'd'], [3, 'a'], [4, 'a'], [4, 'c'], [4, 'e']].sort());
    const cd = tableDesign(front, 'Clients_Couleurs');
    expect(cd.fields.map((f) => [f.name, f.props.type, f.props.numberSize ?? null, f.props.primaryKey])).toEqual([['Num', 'number', 'longInteger', true], ['Couleurs', 'shortText', null, true]]);
    expect(cd.fields[1]!.props.lookup).toMatchObject({ kind: 'values', values: ['a', 'b', 'c', 'd', 'e'] });
    expect(cd.extra).toEqual({ accessMultivalue: { table: 'Clients', field: 'Couleurs', after: 'Nom' } });
    expect(tableDesign(front, 'Clients').fields.map((f) => f.name)).toEqual(['Num', 'Nom']);

    // Items: a text key, numbers shown through a list that reads another table (both kept), a decimal list
    expect(rows('Items_Tags', 'Ref, Tags').sort()).toEqual([['a1', 1], ['a1', 3], ['b2', 2]].sort());
    const tags = tableDesign(front, 'Items_Tags');
    expect(tags.fields.map((f) => [f.name, f.props.type, f.props.size ?? null])).toEqual([['Ref', 'shortText', 20], ['Tags', 'number', null]]);
    expect(tags.fields[1]!.props.lookup).toMatchObject({ kind: 'table', boundColumn: 1, columnCount: 2 });
    expect(rows('Items_Poids', 'Ref, Poids').sort()).toEqual([['a1', '15'], ['a1', '22']].sort());

    // NoKey: no key and no AutoNumber: ID added to the parent, every kind of value, two rows of the same label stay apart
    expect(lines).toContainEqual({ code: 'keyAdded', object: 'NoKey', part: 'ID' });
    const noKey = rows('NoKey', 'ID, Label');
    expect(noKey).toEqual([[1, 'x'], [2, 'y'], [3, 'x']]);
    expect(rows('NoKey_Ints', 'ID, Ints')).toEqual([[1, -5], [1, 300], [2, 1]]);
    expect(rows('NoKey_Guids', 'ID, Guids').map((x) => [x[0], x[1]]).sort()).toEqual([[1, '{09D7A6F2-1E4C-496E-9732-D88CA6A72A45}'], [1, '{11111111-AAAA-BBBB-CCCC-DDDDDDDDDDDD}']]);
    expect(rows('NoKey_Reals', 'ID, Reals').sort()).toEqual([[1, -0.125], [1, 2.5]]);
    expect(rows('NoKey_Singles', 'ID, Singles')).toEqual([[1, 1.5]]);
    expect(rows('NoKey_Bytes', 'ID, Bytes').sort()).toEqual([[1, 255], [1, 7]]);   // (sorted as text)
    expect(Object.keys(engine.NoKey!).length).toBe(5);

    // Pair: the key of two fields copied whole
    expect(rows('Pair_Vals1', 'A, B, Vals').sort()).toEqual([[1, 'p', 'u'], [1, 'p', 'v'], [1, 'q', 'w']]);   // Pair_Vals was taken: numbered, and said
    expect(lines).toContainEqual({ code: 'fieldToTable', object: 'Pair', part: 'Vals', reason: 'Pair_Vals1' });
    expect(rows('Pair_Vals', 'Other')).toEqual([]);   // the table of the file keeps its name and its rows

    // a parent name too long: the new name is cut to 64 characters
    const cut = lines.find((l) => l.code === 'fieldToTable' && l.object === long)!;
    expect([...cut.reason!].length).toBeLessThanOrEqual(64);
    expect(rows(cut.reason!, '"Valeurs"')).toEqual([['k']]);

    // the engine keeps one of the same value in a cell, whatever the case
    expect(engine.Dup.twice).toBe('refused');

    // every relationship cascades and is enforced
    const rels = listRelations(front).filter((x) => /_/.test(x.childTable));
    expect(rels.length).toBeGreaterThanOrEqual(10);
    expect(rels.every((x) => x.enforce && x.cascadeDelete && x.cascadeUpdate)).toBe(true);

    // the engine's own key and values, field by field, for the kinds the loop above did not compare
    const compare = (table: string, field: string, child: string, key: string[], value: string) => {
      const got = keyed(child, key, value);
      for (const e of engine[table]![field]!) if (e.values.length) expect(sorted(got.get(JSON.stringify(e.key)) ?? []), `${table}.${field} ${e.key}`).toEqual(sorted(e.values.map((v) => (/^-?\d+(\.\d+)?$/.test(v) ? String(Number(v)) : v))));
    };
    compare('Clients', 'Couleurs', 'Clients_Couleurs', ['Num'], 'Couleurs');
    compare('Items', 'Tags', 'Items_Tags', ['Ref'], 'Tags');
    compare('Items', 'Poids', 'Items_Poids', ['Ref'], 'Poids');
    compare('Pair', 'Vals', 'Pair_Vals1', ['A', 'B'], 'Vals');
  }, 150_000);
});
