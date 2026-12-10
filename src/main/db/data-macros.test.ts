// Data macros (T2) on a real temp base: the events run inside the write's transaction through the write layer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './file-format';
import { createTable, getDataMacros, setDataMacros, tableDesign } from './schema';
import { deleteRowsWithMacros, insertRow, updateRow } from './write-layer';
import { runNamedMacro } from './data-macro-run';
import { countRows } from './rows';
import { f, t, clients } from '../../shared/test-fixtures';
import { localeInfo } from '../../shared/locale-format';
import { RUNAWAY, type DataMacros } from '../../shared/macro/data-macro';
import type { MacroDef, MacroItem } from '../../shared/macro/model';

let dir: string;
let db: DatabaseSync;
const fr = localeInfo('fr-FR');
const def = (...items: MacroItem[]): MacroDef => ({ formatVersion: '1.0', items });
const act = (action: string, args: Record<string, string> = {}, items?: MacroItem[]): MacroItem => ({ k: 'action', action, args, ...(items && { items }) });
const when = (cond: string, ...items: MacroItem[]): MacroItem => ({ k: 'if', branches: [{ cond, items }] });
const journal = t('Journal', [f('Id', 'autoNumber'), f('Texte', 'shortText', { size: 100 })]);
const texts = () => (db.prepare('SELECT Texte FROM Journal ORDER BY Id').all() as { Texte: string }[]).map((r) => r.Texte);
const use = (dm: DataMacros) => expect(setDataMacros(db, 'Clients', dm)).toBe(true);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcdm-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, clients);
  createTable(db, journal);
});
afterEach(() => {
  try { db.close(); } catch { /* already closed */ }
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('data macros in the write layer', () => {
  it('are stored with the table metadata, outside the design, and survive a design save', () => {
    const dm: DataMacros = { events: { beforeChange: def(act('StopMacro')) }, named: { N: def(act('StopMacro')) } };
    use(dm);
    expect(getDataMacros(db, 'Clients')).toEqual(dm);
    expect(tableDesign(db, 'Clients').extra).toBeUndefined();
    expect(setDataMacros(db, 'Nope', dm)).toBe(false);
    use({});
    expect(getDataMacros(db, 'Clients')).toEqual({});
  });

  it('Before Change: RaiseError refuses an insert and an update with its message, nothing is written', async () => {
    use({ events: { beforeChange: def(when('IsNull([Email])', act('RaiseError', { ErrorDescription: 'Email is required' }))) } });
    const r = await insertRow(db, clients, { Nom: 'a' }, fr);
    expect(r).toEqual({ ok: false, errors: [{ field: '', code: 'validation', message: 'Email is required', table: 'Clients' }] });
    expect(countRows(db, 'Clients')).toBe(0);
    expect((await insertRow(db, clients, { Nom: 'a', Email: 'a@b' }, fr)).ok).toBe(true);
    expect(await updateRow(db, clients, 1, { Email: null }, fr)).toMatchObject({ ok: false, errors: [{ message: 'Email is required' }] });
    expect(db.prepare('SELECT Email FROM Clients').get()).toEqual({ Email: 'a@b' });
  });

  it('Before Change: SetField changes the row, on insert and update; [Old] is the row before', async () => {
    use({ events: { beforeChange: def(
      act('SetField', { Name: 'Nom', Value: 'UCase([Nom])' }),
      when('[Solde] < [Old].[Solde]', act('RaiseError', { ErrorDescription: 'Solde cannot decrease' })),
      when('IsNull([Old].[Nom])', act('SetField', { Name: 'Email', Value: '"new"' }))) } });
    const r = await insertRow(db, clients, { Nom: 'dupont', Solde: '10' }, fr);
    expect(r).toMatchObject({ ok: true, values: [1, 'DUPONT', null, 0, 10, 'new'] });
    expect(await updateRow(db, clients, 1, { Nom: 'martin' }, fr)).toMatchObject({ ok: true, values: [1, 'MARTIN', null, 0, 10, 'new'] });
    expect(await updateRow(db, clients, 1, { Solde: '5' }, fr)).toMatchObject({ ok: false, errors: [{ message: 'Solde cannot decrease' }] });
  });

  it('a SetField value the field cannot store is the usual field error; rules still apply to it', async () => {
    use({ events: { beforeChange: def(act('SetField', { Name: 'Âge', Value: '999' })) } });
    expect(await insertRow(db, clients, { Nom: 'a' }, fr)).toEqual({ ok: false, errors: [{ field: 'Âge', code: 'outOfRange' }] });
  });

  it('a failing macro (bad field, unknown action) refuses the write', async () => {
    use({ events: { beforeChange: def(act('SetField', { Name: 'Nope', Value: '1' })) } });
    expect(await insertRow(db, clients, { Nom: 'a' }, fr)).toMatchObject({ ok: false });
    const bad = { events: { beforeChange: def(act('RunSQL', { SQLStatement: 'DROP TABLE Clients' })) } } as DataMacros;
    db.prepare("UPDATE bc_tables SET props = json_set(props, '$.dataMacros', json(?)) WHERE name = 'Clients'").run(JSON.stringify(bad));   // stored by a tool that skipped the check
    expect(await insertRow(db, clients, { Nom: 'a' }, fr)).toMatchObject({ ok: false });
    expect(countRows(db, 'Clients')).toBe(0);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'Clients'").get()).toBeDefined();
  });

  it('Before Delete: RaiseError refuses the whole delete; After Delete runs after it', async () => {
    for (const n of ['a', 'b', 'c']) await insertRow(db, clients, { Nom: n }, fr);
    use({ events: {
      beforeDelete: def(when('[Nom] = "b"', act('RaiseError', { ErrorDescription: 'b is protected' }))),
      afterDelete: def(act('CreateRecord', { TableName: 'Journal', Values: 'Texte = "deleted " & [Old].[Nom]' })) } });   // After Delete: the record is gone, [Old] reads it (measured)
    expect(await deleteRowsWithMacros(db, clients, [1, 2], fr)).toEqual({ ok: false, reason: 'dataMacro', message: 'b is protected' });
    expect(countRows(db, 'Clients')).toBe(3);
    expect(texts()).toEqual([]);
    expect(await deleteRowsWithMacros(db, clients, [1, 3], fr)).toEqual({ ok: true, count: 2 });
    expect(texts()).toEqual(['deleted a', 'deleted c']);
  });

  it('After Insert / After Update create rows in another table in the same transaction', async () => {
    use({ events: {
      afterInsert: def(act('CreateRecord', { TableName: 'Journal', Values: 'Texte = "new " & [Nom]' })),
      afterUpdate: def(when('[Nom] <> [Old].[Nom]', act('CreateRecord', { TableName: 'journal', Values: 'Texte = [Old].[Nom] & " -> " & [Nom]' }))) } });
    await insertRow(db, clients, { Nom: 'a' }, fr);
    await updateRow(db, clients, 1, { Nom: 'b' }, fr);
    await updateRow(db, clients, 1, { Solde: '3' }, fr);
    expect(texts()).toEqual(['new a', 'a -> b']);
  });

  it('a bulk run (an import, an append query) runs the macros as a row by row one, and reads them once', async () => {
    use({ events: {
      beforeChange: def(act('SetField', { Name: 'Nom', Value: '[Nom] & "!"' })),
      afterInsert: def(act('CreateRecord', { TableName: 'Journal', Values: 'Texte = "new " & [Nom]' })) } });
    const names = ['a', 'b', 'c'];
    const reads = () => spy.mock.calls.filter(([sql]) => /^SELECT props FROM bc_tables WHERE name = \?$/.test(String(sql))).length;
    const spy = vi.spyOn(db, 'prepare');
    for (const n of names) await insertRow(db, clients, { Nom: n }, fr);
    const rowByRow = { clients: db.prepare('SELECT * FROM Clients ORDER BY rowid').all(), journal: texts(), reads: reads() };
    spy.mockClear();
    db.exec('DELETE FROM Clients; DELETE FROM Journal');
    const design = tableDesign(db, 'Clients');
    for (const n of names) expect(await insertRow(db, design, { Nom: n }, fr, undefined, { bulk: true })).toMatchObject({ ok: true });
    expect(reads()).toBe(rowByRow.reads - (names.length - 1)); // the macros of Clients read once, not once a row
    spy.mockRestore();
    expect(db.prepare('SELECT * FROM Clients ORDER BY rowid').all().map((r) => ({ ...r, 'N°': undefined }))).toEqual(rowByRow.clients.map((r) => ({ ...r, 'N°': undefined })));
    expect(texts()).toEqual(rowByRow.journal); // After Insert still got its row
  });

  it('a key that is the rowid changes: Before Change sees [Old], After Update runs once on the row under its new number', async () => {
    createTable(db, t('K', [f('Code', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Nom', 'shortText')]));
    expect(setDataMacros(db, 'K', { events: {
      beforeChange: def(when('[Old].[Code] <> [Code]', act('SetField', { Name: 'Nom', Value: '"moved from " & [Old].[Code]' }))),
      afterUpdate: def(act('CreateRecord', { TableName: 'Journal', Values: 'Texte = [Old].[Code] & " -> " & [Code]' })) } })).toBe(true);
    db.exec(`INSERT INTO K (Code, Nom) VALUES (1, 'a'), (2, 'b')`);
    expect(await updateRow(db, tableDesign(db, 'K'), 1, { Code: 7 }, fr)).toEqual({ ok: true, rowid: 7, values: [7, 'moved from 1'] });
    expect(texts()).toEqual(['1 -> 7']);
  });

  it('a refused CreateRecord does not undo the write; a failing After macro is not the write\'s', async () => {
    use({ events: { afterInsert: def(act('CreateRecord', { TableName: 'Journal', Values: 'Texte = [Nom]' })) } });
    db.exec('ALTER TABLE Journal ADD COLUMN Req TEXT NOT NULL DEFAULT 1');
    expect((await insertRow(db, clients, { Nom: 'a' }, fr)).ok).toBe(true);
    use({ events: { afterInsert: def(act('RaiseError', { ErrorDescription: 'late' })) } });
    expect((await insertRow(db, clients, { Nom: 'b' }, fr)).ok).toBe(true);
    expect(countRows(db, 'Clients')).toBe(2);
  });

  it('an After macro that writes into its own table stops at the depth limit (5 runs for a chain that an insert began, as Access)', async () => {
    use({ events: { afterInsert: def(act('CreateRecord', { TableName: 'Clients', Values: 'Nom = "x"' })) } });
    expect((await insertRow(db, clients, { Nom: 'a' }, fr)).ok).toBe(true);
    expect(countRows(db, 'Clients')).toBe(6);   // the original and five: the sixth macro is refused, its record stays
    expect(db.prepare('SELECT "Error Number" AS n, Category AS c, SourceObject AS s FROM USysApplicationLog').all()).toEqual([{ n: -20341, c: 'Execution', s: 'Clients.AfterInsert' }]);
  });

  it('a statement that deletes several rows goes row by row: the After Delete of the first sees the second still there (measured w1, w2)', async () => {
    const create = (text: string) => act('CreateRecord', { TableName: 'Journal' }, [act('SetField', { Name: 'Texte', Value: text })]);
    use({ events: { afterDelete: def(act('LookUpRecord', { TableName: 'Clients', WhereCondition: '[Nom]="b"' }, [act('EditRecord', {}, [act('SetField', { Name: 'Nom', Value: '"seen"' })])]), create('[Old].[Nom]')) } });
    for (const n of ['a', 'b']) expect((await insertRow(db, clients, { Nom: n }, fr)).ok).toBe(true);
    expect(await deleteRowsWithMacros(db, clients, [1, 2], fr)).toEqual({ ok: true, count: 2 });
    expect(texts()).toEqual(['a', 'seen']);   // the second row was edited by the first one's macro, then deleted: its [Old] holds the edit
  });
  it('a Before Delete that refuses a later row undoes the rows already deleted (Access keeps them: documented)', async () => {
    use({ events: { beforeDelete: def(when('[Old].[Nom]="b"', act('RaiseError', { ErrorNumber: '7', ErrorDescription: 'no b' }))) } });
    for (const n of ['a', 'b']) expect((await insertRow(db, clients, { Nom: n }, fr)).ok).toBe(true);
    expect(await deleteRowsWithMacros(db, clients, [1, 2], fr)).toMatchObject({ ok: false, reason: 'dataMacro', message: 'no b' });
    expect(countRows(db, 'Clients')).toBe(2);
  });

  it('a table without macros, and a delete without them, are written as before', async () => {
    expect((await insertRow(db, clients, { Nom: 'a' }, fr)).ok).toBe(true);
    expect(await deleteRowsWithMacros(db, clients, [1], fr)).toEqual({ ok: true, count: 1 });
  });

  it('a named macro run by a user macro: parameters in, return vars out, a failure undoes what it wrote', async () => {
    const create = (text: string) => act('CreateRecord', { TableName: 'Journal' }, [act('SetField', { Name: 'Texte', Value: text })]);
    use({ named: { Log: { ...def(create('"n=" & [n]'), act('SetReturnVar', { Name: 'back', Expression: '[n] * 2' })), params: [{ name: 'n' }] } as never, Boom: def(create('"before"'), act('RaiseError', { ErrorNumber: '7', ErrorDescription: 'stop' })) } });
    expect(await runNamedMacro(db, clients, 'Log', { n: 21 }, fr)).toEqual({ ok: true, returnVars: { back: 42 } });
    expect(texts()).toEqual(['n=21']);
    expect(await runNamedMacro(db, clients, 'Log', {}, fr)).toMatchObject({ ok: false, number: -8408 });
    expect(await runNamedMacro(db, clients, 'Boom', {}, fr)).toEqual({ ok: false, number: 7, message: 'stop' });
    expect(texts()).toEqual(['n=21']);   // the failed run wrote nothing
  });

  it('RunDataMacro runs a named macro of another table, parameters and return vars included (review 17, point 5)', async () => {
    const create = (text: string) => act('CreateRecord', { TableName: 'Journal' }, [act('SetField', { Name: 'Texte', Value: text })]);
    expect(setDataMacros(db, 'Journal', { named: { Tag: { ...def(create('"n=" & [n]'), act('SetReturnVar', { Name: 'back', Expression: '[n] * 2' })), params: [{ name: 'n' }] } as never } })).toBe(true);
    use({ events: { afterInsert: def(act('RunDataMacro', { MacroName: 'Journal.Tag', Parameters: 'n = 5' }), create('CStr([ReturnVars]![back])')) } });
    expect((await insertRow(db, clients, { Nom: 'a' }, fr)).ok).toBe(true);
    expect(texts()).toEqual(['n=5', '10']);
    use({ events: { afterInsert: def(act('RunDataMacro', { MacroName: 'Journal.Tag' })) } });
    expect((await insertRow(db, clients, { Nom: 'b' }, fr)).ok).toBe(true);   // an After event that fails is logged, the record stays
    use({ events: { afterInsert: def(act('RunDataMacro', { MacroName: 'Journal.Nope' })) } });
    expect((await insertRow(db, clients, { Nom: 'c' }, fr)).ok).toBe(true);
    expect(db.prepare('SELECT "Error Number" AS n FROM USysApplicationLog ORDER BY 1').all()).toEqual([{ n: -20326 }, { n: -8408 }]);
  });

  it('CreateRecord: the defaults of the new record are readable and SetField can build on them (review 17, point 6)', async () => {
    createTable(db, t('Counter', [f('Id', 'autoNumber'), f('L', 'number', { defaultValue: '4' }), f('M', 'number')]));
    use({ events: { afterInsert: def(act('CreateRecord', { TableName: 'Counter' }, [act('SetField', { Name: 'L', Value: '[L] + 1' })])) } });
    expect((await insertRow(db, clients, { Nom: 'a' }, fr)).ok).toBe(true);
    expect(db.prepare('SELECT L, M FROM Counter').all()).toEqual([{ L: 5, M: null }]);
  });

  describe('no silent truncation (review 17, point 3)', () => {
    const seed = (n: number) => { db.exec('BEGIN'); const p = db.prepare('INSERT INTO Journal (Texte) VALUES (?)'); for (let i = 0; i < n; i++) p.run('a'); db.exec('COMMIT'); };
    const walk = () => use({ events: { afterInsert: def(act('ForEachRecord', { TableName: 'Journal' }, [act('EditRecord', {}, [act('SetField', { Name: 'Texte', Value: '"b"' })])])) } });
    it('an After Insert macro walking 20,000 rows edits every one, and logs nothing', async () => {
      seed(20_000); walk();
      expect((await insertRow(db, clients, { Nom: 'a' }, fr)).ok).toBe(true);
      expect((db.prepare("SELECT count(*) AS n FROM Journal WHERE Texte = 'b'").get() as { n: number }).n).toBe(20_000);
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'USysApplicationLog'").get()).toBeUndefined();
    });
    it('a macro that runs out of time refuses the write and undoes all of it', async () => {
      seed(2_000); walk();
      const was = RUNAWAY.ms; RUNAWAY.ms = -1;
      try {
        expect(await insertRow(db, clients, { Nom: 'a' }, fr)).toEqual({ ok: false, errors: [{ field: '', code: 'macroRunaway', table: 'Clients' }] });
      } finally { RUNAWAY.ms = was; }
      expect(countRows(db, 'Clients')).toBe(0);
      expect((db.prepare("SELECT count(*) AS n FROM Journal WHERE Texte = 'a'").get() as { n: number }).n).toBe(2_000);
    });
  });

  describe('what Access checks after Before Change (review 17, point 4; measured in Access, p1/p2)', () => {
    const tbl = t('Chk', [f('K', 'number', { numberSize: 'longInteger', primaryKey: true }), f('A', 'number', { numberSize: 'longInteger', required: true }),
      f('S', 'shortText', { size: 5, allowZeroLength: false })]);
    const before = (...i: MacroItem[]) => { createTable(db, tbl); expect(setDataMacros(db, 'Chk', { events: { beforeChange: def(...i) } })).toBe(true); };
    const rows = () => db.prepare('SELECT K, A, S FROM Chk ORDER BY K').all();
    it('Required: a field the macro fills is accepted (insert, and update to Null); one it leaves empty is refused', async () => {
      before(when('IsNull([A])', act('SetField', { Name: 'A', Value: '5' })));
      expect((await insertRow(db, tbl, { K: 1 }, fr)).ok).toBe(true);
      expect((await insertRow(db, tbl, { K: 2, A: null }, fr)).ok).toBe(true);
      expect(await updateRow(db, tbl, 1, { A: null }, fr)).toMatchObject({ ok: true });
      expect(rows()).toEqual([{ K: 1, A: 5, S: null }, { K: 2, A: 5, S: null }]);
      setDataMacros(db, 'Chk', { events: { beforeChange: def(act('SetField', { Name: 'S', Value: '"x"' })) } });
      expect(await insertRow(db, tbl, { K: 3 }, fr)).toEqual({ ok: false, errors: [{ field: 'A', code: 'required' }] });
    });
    it('Allow Zero Length and the field size are checked after it, on the final value', async () => {
      before(when('[S]="" Or Len([S])>5', act('SetField', { Name: 'S', Value: 'Left([S] & "q", 2)' })));
      expect((await insertRow(db, tbl, { K: 1, A: 1, S: '' }, fr)).ok).toBe(true);
      expect((await insertRow(db, tbl, { K: 2, A: 1, S: 'abcdefgh' }, fr)).ok).toBe(true);
      expect(rows()).toEqual([{ K: 1, A: 1, S: 'q' }, { K: 2, A: 1, S: 'ab' }]);
      setDataMacros(db, 'Chk', { events: { beforeChange: def(act('SetField', { Name: 'A', Value: '1' })) } });
      expect(await insertRow(db, tbl, { K: 3, S: '' }, fr)).toEqual({ ok: false, errors: [{ field: 'S', code: 'zeroLength' }] });
      expect(await insertRow(db, tbl, { K: 4, S: 'abcdefgh' }, fr)).toEqual({ ok: false, errors: [{ field: 'S', code: 'tooLong' }] });
    });
    it('a zero-length text written by a data macro is stored as Null (measured s01-s03)', async () => {
      before(act('SetField', { Name: 'S', Value: '""' }), act('SetField', { Name: 'A', Value: '1' }));
      expect((await insertRow(db, tbl, { K: 1, S: 'a' }, fr)).ok).toBe(true);
      expect(rows()).toEqual([{ K: 1, A: 1, S: null }]);
    });
  });
});
