// The findings of the functional audit of the command line (cli-01 to cli-14, V01, V02), one test each.
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from './messages';
import { CANON } from '../shared/coerce';
import { registerFunctions } from '../main/db/file-format';
import { tableDesign } from '../main/db/schema';
import { acquireLock } from '../main/db/lock';
import { run } from './main';
import { newBase } from './new-base';
import { applyScript } from './script';
import { tmp } from './test-tmp';

beforeEach(() => { setLanguage('en'); });
const id = { name: 'ID', type: 'autoNumber' };
const T = (name: string, fields: unknown[], more: Record<string, unknown> = {}) => ({ op: 'table.create', name, fields, ...more });
const fresh = () => { const p = tmp(); newBase(p, '0.3.1'); return p; };
const go = async (ops: unknown[]) => { const p = fresh(); return { p, r: await applyScript(p, ops as never, CANON) }; };
const message = (r: unknown): string => (r as { message?: string }).message ?? '';
const design = (p: string, table: string) => { const db = new DatabaseSync(p, { readOnly: true }); registerFunctions(db); try { return tableDesign(db, table); } finally { db.close(); } };
const sql = (p: string, q: string) => { const db = new DatabaseSync(p, { readOnly: true }); try { return db.prepare(q).all(); } finally { db.close(); } };
const cli = async (argv: string[], stdin?: Uint8Array) => {
  const out: string[] = [], err: string[] = [];
  const code = await run(argv, { out: (s) => out.push(s), err: (s) => err.push(s), ...(stdin ? { stdin: () => stdin } : {}) });
  return { code, out: out.join(''), err: err.join('') };
};

describe('cli-05: indexes and the validation rule of the table', () => {
  const ops = [T('P', [id, { name: 'A', type: 'shortText', size: 20 }, { name: 'B', type: 'number' }],
    { validationRule: '[B] > 0', validationText: 'B must be positive', indexes: [{ name: 'AB', fields: ['A', { name: 'B', desc: true }], unique: true }] })];
  it('are stored as the Indexes dialog stores them, and enforced', async () => {
    const { p, r } = await go([...ops, { op: 'rows.insert', table: 'P', rows: [{ A: 'x', B: 1 }] }]);
    expect(r).toMatchObject({ ok: true });
    const d = design(p, 'P');
    expect(d.validationRule).toBe('[B] > 0');
    expect(d.validationText).toBe('B must be positive');
    expect(d.indexes).toEqual([{ name: 'AB', unique: true, fields: [{ name: 'A', desc: false }, { name: 'B', desc: true }] }]);
    const dup = await go([...ops, { op: 'rows.insert', table: 'P', rows: [{ A: 'x', B: 1 }, { A: 'x', B: 1 }] }]);
    expect(dup.r).toMatchObject({ ok: false, code: 'row.duplicate' });
    const rule = await go([...ops, { op: 'rows.insert', table: 'P', rows: [{ A: 'x', B: -1 }] }]);
    expect(rule.r).toMatchObject({ ok: false, code: 'row.validation' });
  });
  it('an index over a field the table does not have is refused, naming the table', async () => {
    const { r } = await go([T('P', [id], { indexes: [{ name: 'Z', fields: ['Nope'] }] })]);
    expect(r).toMatchObject({ ok: false, code: 'design.invalidIndex' });
    expect(message(r)).toContain('table "P"');
  });
});

describe('V02: the refusal of a table design names what is wrong', () => {
  it('an invalid table name', async () => {
    const { r } = await go([T("it's [a]", [id])]);
    expect(r).toMatchObject({ ok: false, code: 'design.nameInvalid' });
    expect(message(r)).toMatch(/^table "it's \[a\]": A name has at most 64 characters/);
  });
  it('an invalid field name, in the same sentence as its table', async () => {
    const { r } = await go([T('A', [id, { name: 'a.b', type: 'number' }])]);
    expect(r).toMatchObject({ ok: false, code: 'design.fieldNameInvalid', details: { table: 'A', field: 'a.b' } });
    expect(message(r)).toMatch(/^table "A", field "a\.b": /);
  });
  it('a bad default value, with the property and the field', async () => {
    const { r } = await go([T('A', [id, { name: 'a', type: 'number', defaultValue: 'Nope(' }])]);
    expect(r).toMatchObject({ ok: false, code: 'design.invalidExpression' });
    expect(message(r)).toMatch(/field "a": the defaultValue expression is invalid/);
  });
});

describe('cli-06: a relation names the field it cannot find', () => {
  it('a child field that does not exist', async () => {
    const { r } = await go([T('P', [id]), T('C', [id, { name: 'PID', type: 'number' }]),
      { op: 'relation.create', parentTable: 'P', parentFields: ['ID'], childTable: 'C', childFields: ['Nope'] }]);
    expect(r).toMatchObject({ ok: false, code: 'fieldNotFound', details: { table: 'C', field: 'Nope', key: 'childFields' } });
    expect(message(r)).toBe('childFields: field "Nope" not found in table "C"');
  });
  it('a different number of fields', async () => {
    const { r } = await go([T('P', [id]), T('C', [id, { name: 'PID', type: 'number' }]),
      { op: 'relation.create', parentTable: 'P', parentFields: ['ID'], childTable: 'C', childFields: ['PID', 'ID'] }]);
    expect(r).toMatchObject({ ok: false, code: 'relationFieldCount' });
  });
});

describe('a table related to itself, through the command line', () => {
  it('relation.create takes the same table on both sides; a record may be its own parent, a child needs its parent', async () => {
    const { p, r } = await go([T('Emp', [{ name: 'ID', type: 'number', numberSize: 'longInteger', primaryKey: true }, { name: 'Boss', type: 'number', numberSize: 'longInteger' }]),
      { op: 'relation.create', parentTable: 'Emp', parentFields: ['ID'], childTable: 'Emp', childFields: ['Boss'] },
      { op: 'rows.insert', table: 'Emp', rows: [{ ID: 1, Boss: 1 }, { ID: 2, Boss: 1 }] }]);
    expect(r).toMatchObject({ ok: true });
    expect(sql(p, 'SELECT ID, Boss FROM Emp ORDER BY ID')).toEqual([{ ID: 1, Boss: 1 }, { ID: 2, Boss: 1 }]);
    expect(sql(p, 'SELECT name FROM bc_relations')).toEqual([{ name: 'EmpEmp' }]);
    const bad = await applyScript(p, [{ op: 'rows.insert', table: 'Emp', rows: [{ ID: 3, Boss: 9 }] }] as never, CANON);
    expect(bad).toMatchObject({ ok: false });
  });
});

describe('cli-08, cli-09: a refused row names the row, the field, the value and the format expected', () => {
  const tbl = T('R', [id, { name: 'D', type: 'dateTime' }, { name: 'N', type: 'number', numberSize: 'integer' }, { name: 'S', type: 'shortText', size: 3 },
    { name: 'Q', type: 'number' }, { name: 'C', type: 'number', calculated: '[Q] * 2' }]);
  it.each([
    [{ D: '31/01/2026' }, 'row.invalidDate', 'row #0, field "D", value "31/01/2026": This is not a valid date. Expected a date as YYYY-MM-DD or YYYY-MM-DD hh:mm.'],
    [{ N: 'abc' }, 'row.invalidNumber', 'row #0, field "N", value "abc": This is not a valid number. Expected a number such as 1234.5 (a point for the decimals, no thousands separator).'],
    [{ N: 99999 }, 'row.outOfRange', 'row #0, field "N", value 99999: The value is out of range for this field. Expected a value from -32768 to 32767.'],
    [{ S: 'abcdef' }, 'row.tooLong', 'row #0, field "S", value "abcdef": The text is too long for this field. The field holds 3 characters at most.'],
    [{ ID: 5 }, 'row.readOnly', 'row #0, field "ID", value 5: This field cannot be changed.'],
    [{ C: 8 }, 'row.calculated', 'row #0, field "C", value 8: a calculated field is computed by the table, it cannot be given a value'],
  ])('%j', async (row, code, text) => {
    const { r } = await go([tbl, { op: 'rows.insert', table: 'R', rows: [{ Q: 1 }, row] }]);
    // the first row is fine; the number of the refused one is the second (rows are counted from 0)
    expect(r).toMatchObject({ ok: false, code });
    expect(message(r)).toBe(text.replace('row #0', 'row #1'));
  });
  it('a misspelt field name of a row gets the nearest field', async () => {
    const { r } = await go([tbl, { op: 'rows.insert', table: 'R', rows: [{ Q: 1 }, { Qq: 1 }] }]);
    expect(r).toMatchObject({ ok: false, code: 'rowFieldNear', details: { row: 1, field: 'Qq', suggestion: 'Q' } });
    expect(message(r)).toBe('row #1: field "Qq" not found in table "R": did you mean "Q"?');
  });
  it('a calculated field is computed, never written', async () => {
    const { p, r } = await go([tbl, { op: 'rows.insert', table: 'R', rows: [{ Q: 4 }] }]);
    expect(r).toMatchObject({ ok: true });
    expect(sql(p, 'SELECT C FROM R')).toEqual([{ C: 8 }]);
  });
  it('the error in the JSON output is one object with the code, the details and one sentence', async () => {
    const p = fresh();
    const spec = tmp().replace('x.basecraft', 's.json');
    fs.writeFileSync(spec, JSON.stringify([tbl, { op: 'rows.insert', table: 'R', rows: [{ N: 'abc' }] }]));
    const { code, out, err } = await cli(['script', spec, p, '--json']);
    expect(code).toBe(1);
    expect(err).toBe('');
    expect(JSON.parse(out)).toMatchObject({ ok: false, code: 'row.invalidNumber', index: 1, op: 'rows.insert', details: { row: 0, field: 'N', value: '"abc"' } });
    expect(JSON.parse(out).message).not.toContain('\n');
  });
});

describe('V01: an expression of a form or a report is checked as the designers check it', () => {
  const people = T('People', [id, { name: 'Nom', type: 'shortText' }]);
  const doc = (controls: unknown[]) => ({ formatVersion: '1.0', recordSource: { kind: 'table', name: 'People' }, props: {}, sections: [{ kind: 'detail', height: 1000, props: {}, controls }] });
  const box = (name: string, ControlSource: string) => ({ kind: 'textBox', name, left: 0, top: 0, width: 1000, height: 300, props: { ControlSource } });
  const form = (controls: unknown[]) => ({ op: 'form.create', name: 'F', layout: 'doc', doc: doc(controls) });
  const report = (controls: unknown[]) => ({ op: 'report.create', name: 'R', layout: 'doc', doc: doc(controls) });
  it.each([form, report])('a syntax error, an unknown function and an unknown field are refused', async (make) => {
    expect(message((await go([people, make([box('a', '=[Nom] &')])])).r)).toMatch(/^control a: the expression =\[Nom\] & is not valid\. /);
    expect(message((await go([people, make([box('a', '=Nope([Nom])')])])).r)).toMatch(/^control a: the expression =Nope\(\[Nom\]\) is not valid\. Unknown function/);
    expect(message((await go([people, make([box('a', '=[Nowhere] & "x"')])])).r)).toBe('control a: "Nowhere" is neither a field of the record source nor a control');
  });
  it('a good expression, a control referring to another control and a Python function of the base are accepted', async () => {
    const mod = { op: 'module.create', name: 'Helpers', code: 'def shout(x):\n    return x.upper()\n' };
    const { r } = await go([people, mod, form([box('a', '=UCase([Nom])'), box('b', '=[a] & "!"'), box('c', '=shout([Nom])')])]);
    expect(r).toMatchObject({ ok: true });
  });
  it('the code of the refusal is the designers\' own', async () => {
    expect((await go([people, form([box('a', '=[Nom] &')])])).r).toMatchObject({ ok: false, code: 'controlExpressionInvalid', details: { control: 'a' } });
  });
});

describe('cli-02, cli-03: the script as PowerShell writes it, and from standard input', () => {
  const script = JSON.stringify([T('Z', [id])]);
  const files: [string, Buffer][] = [
    ['UTF-8', Buffer.from(script)],
    ['UTF-8 with a byte order mark', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(script)])],
    ['UTF-16 LE with a byte order mark', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(script, 'utf16le')])],
    ['UTF-16 BE with a byte order mark', Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(script, 'utf16le').swap16()])],
    ['UTF-16 LE without one', Buffer.from(script, 'utf16le')],
    ['UTF-16 BE without one', Buffer.from(script, 'utf16le').swap16()],
  ];
  it.each(files)('a file in %s runs', async (_name, bytes) => {
    const p = fresh();
    const spec = tmp().replace('x.basecraft', 's.json');
    fs.writeFileSync(spec, bytes);
    const r = await cli(['script', spec, p]);
    expect(r).toMatchObject({ code: 0, err: '' });
    expect(sql(p, "SELECT name FROM bc_tables WHERE name = 'Z'")).toHaveLength(1);
  });
  it('a script in a text encoding that is none of these is refused, not guessed', async () => {
    const p = fresh();
    const spec = tmp().replace('x.basecraft', 's.json');
    fs.writeFileSync(spec, Buffer.from([0x5b, 0xe9, 0x5d]));
    expect(await cli(['script', spec, p])).toMatchObject({ code: 2, err: expect.stringContaining('not text in UTF-8 or UTF-16') });
  });
  it('"-" reads the script from standard input', async () => {
    const p = fresh();
    expect(await cli(['script', '-', p], Buffer.from(script))).toMatchObject({ code: 0, err: '' });
    expect(sql(p, "SELECT name FROM bc_tables WHERE name = 'Z'")).toHaveLength(1);
    expect(await cli(['script', '-', p], Buffer.from('['))).toMatchObject({ code: 2, err: expect.stringMatching(/^stdin: invalid JSON/) });
  });
});

describe('cli-01, cli-14: help from the same description as commands and describe', () => {
  it('the program help lists the commands, the operations, the options and the exit codes; --help works anywhere', async () => {
    for (const argv of [['--help'], ['-h'], ['help']]) {
      const r = await cli(argv);
      expect(r.code).toBe(0);
      expect(r.out).toContain('script SPEC.json|- FILE.basecraft');
      expect(r.out).toContain('table.create');
      expect(r.out).toContain('--lang CODE');
      expect(r.out).toMatch(/2 {2}wrong command line/);
    }
  });
  it('each command and each operation has its help; one that does not exist exits 2', async () => {
    expect((await cli(['script', '--help'])).out).toContain('Usage: basecraft-cli script SPEC.json|- FILE.basecraft');
    expect((await cli(['help', 'attachments'])).out).toContain('--extract DIR');
    expect((await cli(['help', 'nope']))).toMatchObject({ code: 2 });
  });
  it('the help of table.create lists every field property with its values, attachment included', async () => {
    const out = (await cli(['help', 'table.create'])).out;
    for (const k of ['required', 'indexed', 'numberSize', 'calculated', 'lookup', 'textFormat']) expect(out).toContain(k);
    expect(out).toContain('autoNumber|shortText|longText|number|currency|dateTime|yesNo|hyperlink|attachment');
    expect(out).toContain('no|yesDuplicates|yesNoDuplicates');
    expect(out).toContain('validationRule?');
    expect(out).toContain('Example');
  });
  it('the help of form.create lists the design properties and their values', async () => {
    const out = (await cli(['help', 'form.create'])).out;
    expect(out).toContain('Visible');
    expect(out).toContain('single|continuous|datasheet');
    expect(out).toContain('every control');
  });
  it('describe returns the same facts as JSON, and commands lists the arguments of each operation', async () => {
    const d = JSON.parse((await cli(['describe', 'table.create'])).out);
    expect(d.fieldProperties.map((p: { name: string }) => p.name)).toContain('required');
    expect(d.args.map((a: { name: string }) => a.name)).toEqual(['name', 'description', 'validationRule', 'validationText', 'indexes', 'fields']);
    expect(JSON.parse((await cli(['describe', 'macro.create'])).out).actions.some((a: { name: string }) => a.name === 'MessageBox')).toBe(true);
    const all = JSON.parse((await cli(['commands'])).out) as { id: string; params: string; args: unknown[] }[];
    expect(all.find((c) => c.id === 'table.create')!.params).toContain('attachment');
  });
});

describe('cli-10: the language of the messages', () => {
  const bad = [T('A', [id, { name: 'b', type: 'number', requird: true }])];
  it('is English unless --lang or BASECRAFT_LANG says otherwise', async () => {
    const spec = tmp().replace('x.basecraft', 's.json');
    fs.writeFileSync(spec, JSON.stringify(bad));
    const p = fresh();
    expect((await cli(['script', spec, p])).err).toContain('did you mean "required"?');
    expect((await cli(['script', spec, p, '--lang', 'fr'])).err).toContain('vouliez-vous dire');
    process.env.BASECRAFT_LANG = 'de';
    try { expect((await cli(['script', spec, p])).err).toContain('meinten Sie'); } finally { delete process.env.BASECRAFT_LANG; }
    expect((await cli(['script', spec, p, '--lang', 'xx']))).toMatchObject({ code: 2, err: expect.stringContaining('unknown language "xx"') });
  });
  it('the application\'s own texts are used for what it already says (design errors, field errors, query errors)', async () => {
    const { r } = await go([T('P', [id, { name: 'a', type: 'shortText', size: 999 }])]);
    expect(message(r)).toContain('The size of a Short Text field is a whole number from 1 to 255.');
    const spec = tmp().replace('x.basecraft', 's.json');
    fs.writeFileSync(spec, JSON.stringify([{ op: 'query.create', name: 'Q', sql: 'SELECT * FROM Nope' }]));
    expect((await cli(['script', spec, fresh(), '--lang', 'fr'])).err).toMatch(/n.existe pas/);
  });
});

describe('cli-11: the base is held while a script runs', () => {
  it('a base that BaseCraft holds is refused at the start, saying who holds it, and --wait waits for it', async () => {
    const p = fresh();
    const spec = tmp().replace('x.basecraft', 's.json');
    fs.writeFileSync(spec, JSON.stringify([T('W', [id])]));
    const held = acquireLock(p, 'someone-else');
    expect(held.status).toBe('acquired');
    const refused = await cli(['script', spec, p]);
    expect(refused).toMatchObject({ code: 1, err: expect.stringContaining('is open in BaseCraft') });
    expect(refused.err).toContain('--wait');
    const json = await cli(['script', spec, p, '--json']);
    expect(JSON.parse(json.out)).toMatchObject({ ok: false, code: 'baseInUse' });
    setTimeout(() => (held as { lock: { release(): void } }).lock.release(), 700);
    expect(await cli(['script', spec, p, '--wait', '10'])).toMatchObject({ code: 0 });
    expect(sql(p, "SELECT name FROM bc_tables WHERE name = 'W'")).toHaveLength(1);
  });
  it('a program that takes the lock during the run stops it at once, with nothing written', async () => {
    const p = fresh();
    const before = fs.readFileSync(p);
    const rows = Array.from({ length: 50 }, (_, i) => ({ A: `n${i}` }));
    let calls = 0;
    const r = await applyScript(p, [T('X', [id, { name: 'A', type: 'shortText' }]), { op: 'rows.insert', table: 'X', rows }] as never, CANON, {
      progressEveryMs: 0,
      progress: () => { if (++calls === 3) fs.writeFileSync(`${p}.lock`, JSON.stringify({ user: 'u', host: 'h', pid: 1, sessionId: 'taken', heartbeatAt: new Date().toISOString() })); },
    });
    expect(r).toMatchObject({ ok: false, code: 'baseChangedDuringRun' });
    expect(calls).toBeLessThan(50);
    expect(fs.readFileSync(p).equals(before)).toBe(true);
    fs.rmSync(`${p}.lock`, { force: true });
  });
  it.skipIf(process.platform !== 'win32')('a base that cannot be replaced at the end keeps the result beside it, with the way out in the message', async () => {
    const p = fresh();
    const holder = new DatabaseSync(p); // SQLite on Windows holds the file without sharing its deletion: the rename is refused
    holder.exec('SELECT count(*) FROM sqlite_master');
    try {
      const r = await applyScript(p, [T('K', [id])] as never, CANON, { replaceRetry: 0.3 });
      expect(r).toMatchObject({ ok: false, code: 'baseReplaceFailed' });
      const kept = (r as unknown as { details: { result: string } }).details.result;
      expect(kept).toMatch(/\.script-result\.basecraft$/);
      expect(sql(kept, "SELECT name FROM bc_tables WHERE name = 'K'")).toHaveLength(1);
      fs.rmSync(kept, { force: true });
    } finally { holder.close(); }
  });
});

describe('cli-12: rows.insert in one transaction, with progress on the error output', () => {
  it('writes every row, and reports progress lines naming the table and the count', async () => {
    const p = fresh();
    const lines: string[] = [];
    const rows = Array.from({ length: 400 }, (_, i) => ({ A: `n${i}` }));
    const r = await applyScript(p, [T('B', [id, { name: 'A', type: 'shortText' }]), { op: 'rows.insert', table: 'B', rows }] as never, CANON, { progressEveryMs: 0, progress: (m) => lines.push(m) });
    expect(r).toMatchObject({ ok: true });
    expect(sql(p, 'SELECT count(*) AS n FROM B')).toEqual([{ n: 400 }]);
    expect(lines.at(-1)).toBe('rows.insert B: 400/400 rows');
  });
  it('a refused row rolls the whole operation back', async () => {
    const { p, r } = await go([T('B', [id, { name: 'A', type: 'shortText', required: true }]), { op: 'rows.insert', table: 'B', rows: [{ A: 'ok' }, { A: 'ok' }, {}] }]);
    expect(r).toMatchObject({ ok: false, code: 'row.required' });
    expect(sql(p, "SELECT name FROM bc_tables WHERE name = 'B'")).toEqual([]);
  });
});

describe('review of the branch: a script that was killed, a read-only file, texts, progress', () => {
  it('names the leftovers of a stopped script it removes (a warning), and still runs', async () => {
    const p = fresh();
    fs.writeFileSync(`${p}.cli-tmp`, 'junk');
    fs.writeFileSync(`${p}.cli-tmp-journal`, 'junk');
    const r = await applyScript(p, [T('K', [id])] as never, CANON);
    expect(r).toMatchObject({ ok: true });
    const w = (r as unknown as { warnings: string[] }).warnings;
    expect(w).toHaveLength(1);
    expect(w[0]).toContain('.cli-tmp');
    expect(w[0]).toContain('.cli-tmp-journal');
    expect(fs.existsSync(`${p}.cli-tmp`)).toBe(false);
    expect(sql(p, 'PRAGMA quick_check')).toEqual([{ quick_check: 'ok' }]);
  });
  it('takes over at once the lock of a script of this PC that was killed', async () => {
    const p = fresh();
    fs.writeFileSync(`${p}.lock`, JSON.stringify({ user: os.userInfo().username, host: os.hostname(), pid: 2_000_000_000, sessionId: 'cli-dead', heartbeatAt: new Date().toISOString() }));
    expect(await applyScript(p, [T('K', [id])] as never, CANON)).toMatchObject({ ok: true });
  });
  it('says whether the holder of the base is another script or the application', async () => {
    const p = fresh();
    const lock = (sessionId: string) => fs.writeFileSync(`${p}.lock`, JSON.stringify({ user: 'u', host: os.hostname(), pid: process.pid, sessionId, heartbeatAt: new Date().toISOString() }));
    lock('cli-other');
    expect(await applyScript(p, [T('K', [id])] as never, CANON)).toMatchObject({ ok: false, code: 'baseInUseScript' });
    lock('0d6f5c0e-app');
    expect(await applyScript(p, [T('K', [id])] as never, CANON)).toMatchObject({ ok: false, code: 'baseInUse' });
    fs.rmSync(`${p}.lock`, { force: true });
  });
  it('a read-only file is refused before the run, with its own code', async () => {
    const p = fresh();
    fs.chmodSync(p, 0o444);
    try {
      const r = await applyScript(p, [T('K', [id])] as never, CANON);
      expect(r).toMatchObject({ ok: false, index: -1, code: 'baseReadOnly' });
      expect(message(r)).toContain('is read-only');
    } finally { fs.chmodSync(p, 0o666); }
  });
  it('macro, event and chart refusals are sentences in the language of the run', async () => {
    const ops = [{ op: 'macro.create', name: 'M', items: [{ k: 'action', action: 'NoSuchAction', args: {} }] }];
    const spec = tmp().replace('x.basecraft', 's.json');
    fs.writeFileSync(spec, JSON.stringify(ops));
    const fr = (await cli(['script', spec, fresh(), '--lang', 'fr'])).err;
    expect(fr).toContain('Action inconnue');
    expect(fr).not.toMatch(/unknownAction/);
    fs.writeFileSync(spec, JSON.stringify([{ op: 'form.create', name: 'F', layout: 'doc', doc: { formatVersion: '2' } }]));
    expect((await cli(['script', spec, fresh(), '--lang', 'de'])).err).toContain('das Entwurfsdokument ist ungültig');
  });
  it('many small operations report progress by operation, and run fast', async () => {
    const p = fresh();
    const lines: string[] = [];
    const ops = Array.from({ length: 120 }, (_, i) => ({ op: 'macro.create', name: `M${i}`, items: [{ k: 'comment', text: 'x' }] }));
    const t0 = Date.now();
    expect(await applyScript(p, ops as never, CANON, { progressEveryMs: 0, progress: (m) => lines.push(m) })).toMatchObject({ ok: true });
    expect(lines.at(-1)).toMatch(/^\d+\/120 operations$/);
    expect(Date.now() - t0).toBeLessThan(20_000); // 40 ms an operation made it minutes for thousands
  });
  it('a cut value keeps its closing quote', async () => {
    const { r } = await go([{ op: 'table.create', name: 'A', fields: [id, { name: 'a', type: 'shortText', caption: 7 }], description: 'x'.repeat(3) }]);
    expect(message(r)).toContain('not 7');
    const long = 'y'.repeat(100);
    const bad = await go([{ op: 'table.create', name: 'A', fields: [id, { name: 'a', type: 'number', required: long }] }]);
    expect(message(bad.r)).toMatch(/not "y+\.\.\."$/);
  });
});
