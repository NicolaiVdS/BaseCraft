import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import type { ExportDesign, ExportModule } from '../../shared/access-export';
import type { DesignDoc } from '../../shared/design/model';
import { readEvent } from '../../shared/design/events';
import { parseModuleDef } from '../../shared/python/module-def';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { getObject, listObjects, saveObject } from '../db/objects';
import { readAccessExport, readExportDesigns, readExportModules } from './access-export';
import { importDesigns } from './access-designs';
import { convertAccessDesign } from '../../shared/access-design';
import { brokenEnv, buildVbaEnv, importModules, pythonModuleName, settleCalls, settleVba, vbaAsPython, vbaLines } from './access-modules';
import * as classes from '../../shared/vba/classes';
import * as convert from '../../shared/vba/convert';
import { isModuleName } from '../../shared/python/module-def';
import { codeBehindModule } from '../../shared/python/code-behind';
import * as objects from '../db/objects';

vi.mock('../db/objects', async (orig) => { const m = await orig<typeof import('../db/objects')>(); return { ...m, saveObject: vi.fn(m.saveObject) }; });
vi.mock('../../shared/vba/classes', async (orig) => { const m = await orig<typeof import('../../shared/vba/classes')>(); return { ...m, classMembers: vi.fn(m.classMembers) }; });
vi.mock('../../shared/vba/convert', async (orig) => { const m = await orig<typeof import('../../shared/vba/convert')>(); return { ...m, convertVba: vi.fn(m.convertVba) }; });

const memoryBase = () => { const db = new DatabaseSync(':memory:'); registerFunctions(db); for (const ddl of SYSTEM_DDL) db.exec(ddl); return db; };
const FIXTURE = join(__dirname, '../../../tests/fixtures/access/Ventes-complet.export');
const none = { tables: [], queries: [] };
let db: DatabaseSync;
beforeEach(() => { db = memoryBase(); });
const envOf = (modules: ExportModule[], designs: ExportDesign[] = []) => buildVbaEnv(db, { modules, designs, queries: [], tables: ['Clients', 'Commandes', 'Divers'].map((t) => ({ remote: t, name: t, fields: [] })) });
const lf = (t: string) => t.replace(/\r\n/g, '\n');
const fixture = () => { const r = readAccessExport(FIXTURE, 'Ventes-complet.accdb'); if (!r.ok) throw new Error('fixture'); return r.export; };

describe('vbaLines', () => {
  it('every exotic line break splits, NUL goes: every commented line starts with #', () => {
    const src = vbaAsPython('M', 'a\u2028b\fc\rd\u0000e\u0085f\vg\u2029h');
    expect(vbaLines('a\u2028b\fc\rd\u0000e')).toEqual(['a', 'b', 'c', 'de']);
    expect(src.split('\n').every((l) => l.startsWith('#'))).toBe(true);
    expect(src.split('\n')).toHaveLength(1 + 7);
  });
});

describe('vbaAsPython', () => {
  it('a header, then every line commented; an empty line gives #; CRLF becomes LF', () => {
    expect(vbaAsPython('M', 'Sub A()\r\n\r\nEnd Sub\r\n')).toBe(
      '# VBA module "M" imported from Access. Not converted: rewrite it in Python.\n# Sub A()\n#\n# End Sub');
  });
  it('a name with a line end stays in the header: every line of the module is a comment', () => {
    for (const name of ['M\rx = 1\r#', 'M\nx = 1\n#', 'M\v\f\u0085x = 1\0']) {
      expect(vbaAsPython(name, 'Sub A()').split('\n')).toHaveLength(2);
      expect(vbaAsPython(name, 'Sub A()').split('\n').every((l) => l.startsWith('#'))).toBe(true);
    }
  });
});

describe('pythonModuleName', () => {
  it('refused characters, a leading digit, a keyword, a taken name', () => {
    expect(pythonModuleName('Mod Outils', [])).toBe('Mod_Outils');
    expect(pythonModuleName('1Outils', [])).toBe('_1Outils');
    expect(pythonModuleName('class', [])).toBe('class_');
    expect(pythonModuleName('Outils', ['outils'])).toBe('Outils1');
  });

  it('the 64 limit applies after the prefix: a 64-character name starting with a digit stays valid', () => {
    const n = pythonModuleName('1' + 'a'.repeat(63), []);
    expect([...n].length).toBe(64);
    expect(isModuleName(n)).toBe(true);
  });
});

describe('importModules', () => {
  it('the fixture modules are converted, their VBA kept, the TODOs counted', () => {
    const mods = readExportModules(FIXTURE, fixture());
    const r = importModules(db, mods, envOf(mods));
    expect(r.modules).toEqual([{ name: 'ModOutils', remote: 'ModOutils' }, { name: 'ModVentes', remote: 'ModVentes' }, { name: 'Panier', remote: 'Panier' }]);
    // by hand: ModVentes has a Declare, the ByRef Sub and its call, CreateObject and an Office member = 5; the others none
    expect(r.lines).toEqual([{ code: 'moduleConverted', object: 'ModOutils', n: expect.any(Number), todo: 0 }, { code: 'moduleConverted', object: 'ModVentes', n: expect.any(Number), todo: 5 },
      { code: 'moduleConverted', object: 'Panier', n: expect.any(Number), todo: 0 }]);
    for (const m of mods) {
      const def = parseModuleDef(getObject(db, 'module', m.name)!.definition);
      expect(def.vba).toEqual({ text: lf(m.text!), source: m.name });
      expect(def.source.startsWith(`# Converted from VBA "${m.name}"`)).toBe(true);
      expect(r.lines.find((l) => l.object === m.name)!.n).toBe(def.source.split('\n').length - 1);
    }
    expect(parseModuleDef(getObject(db, 'module', 'ModOutils')!.definition).exports).toEqual([{ name: 'CalculDouble', params: ['x'] }]);
    expect(parseModuleDef(getObject(db, 'module', 'Panier')!.definition).source).toContain('class Panier:');
  });

  it('the env: publics, public variables and constants, class members, objects', () => {
    const mods = readExportModules(FIXTURE, fixture());
    const env = envOf(mods);
    expect(env.modules.get('ModVentes')).toMatchObject({ python: 'ModVentes', kind: 'module', vars: ['TAUX_TVA', 'NbAppels'], props: [] });
    expect(env.modules.get('ModVentes')!.publics).toContain('TotalTTC');
    expect(env.modules.get('Panier')).toMatchObject({ kind: 'class', initCode: true, publics: ['Titre', 'Nombre', 'Ajouter', 'Total'] });
    expect(env.modules.get('Panier')!.members).toContainEqual({ name: 'Nombre', k: 'prop', type: 'Long' });
    const e2 = buildVbaEnv(db, { modules: [], designs: [], tables: [{ remote: 'T', name: 'T', fields: [] }, { remote: 'U', name: 'U1', fields: [] }], queries: [{ remote: 'Q', name: 'Q' }] });
    expect(e2.objects).toEqual({ tables: ['T'], queries: ['Q'] }); // a renamed table is not named the way the VBA text names it
  });

  it('a changed name, a duplicate, a missing text', () => {
    saveObject(db, 'module', 'Mod_A', { formatVersion: '1.0', source: '', exports: [] }, null);
    const mods = [{ name: 'Mod A', text: 'x' }, { name: 'mod a', text: 'y' }, { name: 'Z', text: null }];
    const r = importModules(db, mods, envOf(mods));
    expect(r.lines).toEqual([expect.objectContaining({ code: 'moduleConverted', object: 'Mod_A1', part: 'Mod A' }), { code: 'moduleSkipped', object: 'mod a', reason: 'duplicate' },
      { code: 'moduleSkipped', object: 'Z', reason: 'unreadable' }]);
  });

  it('a module the file itself did not give says why (a protected VBA project, bytes not understood)', () => {
    const mods = [{ name: 'P', text: null, reason: 'vbaProtected' as const }, { name: 'N', text: null, reason: 'fileNotRead' as const }];
    expect(importModules(db, mods, envOf(mods)).lines).toEqual([{ code: 'moduleSkipped', object: 'P', reason: 'vbaProtected' }, { code: 'moduleSkipped', object: 'N', reason: 'fileNotRead' }]);
  });

  it('a converter exception: the VBA is kept as comments, moduleNotConverted', () => {
    const mods = readExportModules(FIXTURE, fixture()).slice(0, 1);
    vi.mocked(convert.convertVba).mockImplementationOnce(() => { throw new Error('boom'); });
    const r = importModules(db, mods, envOf(mods));
    expect(r.lines).toEqual([{ code: 'moduleNotConverted', object: 'ModOutils' }]);
    const def = parseModuleDef(getObject(db, 'module', 'ModOutils')!.definition);
    expect(def.source).toBe(vbaAsPython('ModOutils', mods[0]!.text!));
    expect(def.exports).toEqual([]);
    expect(def.vba).toEqual({ text: lf(mods[0]!.text!), source: 'ModOutils' });
  });
});

describe('module names', () => {
  it('an over-long name is cut to 64 characters', () => {
    const r = importModules(db, [{ name: 'M'.repeat(70), text: 'x' }], envOf([{ name: 'M'.repeat(70), text: 'x' }]));
    expect(r.modules[0]!.name).toBe('M'.repeat(64));
  });
});

describe('code-behind', () => {
  const forms = () => readExportDesigns(FIXTURE, fixture()).filter((d) => d.kind === 'form');
  const withCode = (d: ExportDesign[]) => importDesigns(db, d, none, undefined, { vba: envOf([], d) });
  const onCurrent = () => readEvent((getObject(db, 'form', 'FClients')!.definition as DesignDoc).props.OnCurrent);

  it('with code: Form_FClients is converted, the event stays an event procedure, the VBA is kept', () => {
    const r = withCode(forms());
    expect(onCurrent()).toEqual({ kind: 'procedure' });
    const def = parseModuleDef(getObject(db, 'module', 'Form_FClients')!.definition);
    expect(def.exports.map((e) => e.name)).toEqual(['Form_Current', 'Ville_AfterUpdate', 'Commande25_Click', 'Parcourir']);
    expect(def.source).toContain('def Form_Current():');
    expect(def.vba?.source).toBe('Form_FClients');
    expect(def.vba?.text).toContain('Private Sub Form_Current()');
    expect(def.vba?.text).not.toContain('\r');
    // by hand: Shell (Debug.Print is `print`)
    expect(r.lines).toContainEqual({ code: 'codeBehindConverted', object: 'FClients', part: 'Form_FClients', n: expect.any(Number), todo: 1 });
    expect(r.lines).toContainEqual({ code: 'designEventProcedure', object: 'FClients', part: 'Form_Current' });
  });

  it('the code reads the controls and the fields of the form: Me.X, Me!X', () => {
    withCode(forms());
    const src = parseModuleDef(getObject(db, 'module', 'Form_FClients')!.definition).source;
    expect(src).toContain('me.Ville.value = vba.UCase(me.Ville.value)');
    expect(src).toContain('docmd.open_form(form_name="FClients"');
  });

  it('a converter exception on a code-behind: moduleNotConverted, commented module, the form stays', () => {
    vi.mocked(convert.convertVba).mockImplementationOnce(() => { throw new Error('boom'); });
    const r = withCode(forms());
    expect(r.lines).toContainEqual({ code: 'moduleNotConverted', object: 'FClients' });
    const def = parseModuleDef(getObject(db, 'module', 'Form_FClients')!.definition);
    expect(def.source.split('\n').every((l) => l.startsWith('#'))).toBe(true);
    expect(def.vba?.source).toBe('Form_FClients');
    expect(getObject(db, 'form', 'FClients')).not.toBeNull();
  });

  it('an =Fn() event stays when Fn is a public of a converted standard module, else it is dropped', () => {
    const mods = readExportModules(FIXTURE, fixture());
    const withEvent = (fn: string): ExportDesign[] => forms().map((d) => ({ ...d, text: d.text!.replace('OnCurrent ="[Event Procedure]"', `OnCurrent ="=${fn}()"`) }));
    const kept = importDesigns(db, withEvent('CalculDouble'), none, undefined, { vba: envOf(mods, withEvent('CalculDouble')) });
    expect(onCurrent()).toMatchObject({ kind: 'python', name: 'CalculDouble' });
    expect(kept.lines.some((l) => l.code === 'designEventDropped')).toBe(false);
    db = memoryBase();
    const dropped = importDesigns(db, withEvent('Missing'), none, undefined, { vba: envOf(mods, withEvent('Missing')) });
    expect(onCurrent()).toEqual({ kind: 'none' });
    expect(dropped.lines).toContainEqual(expect.objectContaining({ code: 'designEventDropped', object: 'FClients', reason: 'expression' }));
  });

  it('a module of that name already there: skipped, the event dropped', () => {
    saveObject(db, 'module', 'Form_FClients', { formatVersion: '1.0', source: '', exports: [] }, null);
    const r = withCode(forms());
    expect(onCurrent()).toEqual({ kind: 'none' });
    expect(r.lines).toContainEqual({ code: 'codeBehindSkipped', object: 'FClients', reason: 'nameTaken' });
    expect(r.lines).toContainEqual({ code: 'designEventDropped', object: 'FClients', part: 'Form_Current', reason: 'procedure' });
    expect(getObject(db, 'module', 'Form_FClients')!.definition).toEqual({ formatVersion: '1.0', source: '', exports: [] });
  });

  it('without code: the lines of E4', () => {
    const r = importDesigns(db, forms(), none);
    expect(getObject(db, 'module', 'Form_FClients')).toBeNull();
    expect(r.lines).toContainEqual({ code: 'designEventDropped', object: 'FClients', part: 'Form_Current', reason: 'procedure' });
    expect(r.lines.some((l) => ['codeBehindConverted', 'codeBehindSkipped', 'designEventProcedure'].includes(l.code))).toBe(false);
  });

  it('a module that cannot be saved never loses its form', () => {
    const real = vi.mocked(objects.saveObject).getMockImplementation()!;
    vi.mocked(objects.saveObject).mockImplementation((d, k, ...a) => { if (k === 'module') throw new Error('boom'); return real(d, k, ...a); });
    try {
      const r = withCode(forms());
      expect(r.forms).toEqual([{ name: 'FClients', remote: 'FClients' }]);
      expect(getObject(db, 'form', 'FClients')).not.toBeNull();
      expect(r.lines.filter((l) => l.code === 'codeBehindSkipped')).toEqual([{ code: 'codeBehindSkipped', object: 'FClients', reason: 'notSaved' }]);
    } finally { vi.mocked(objects.saveObject).mockImplementation(real); }
  });

  it('the module follows the NFC name of a decomposed form name', () => {
    const nfd = 'Cafe\u0301';
    withCode([{ ...forms()[0]!, name: nfd }]);
    const stored = listObjects(db, 'form')[0]!.name;
    expect(listObjects(db, 'module').map((o) => o.name)).toEqual([codeBehindModule('form', stored)]);
  });

  it('two forms with one module name: the second is refused, its events dropped', () => {
    const base = forms()[0]!;
    const r = withCode([{ ...base, name: 'A B' }, { ...base, name: 'A_B' }]);
    expect(r.lines.filter((l) => l.code === 'codeBehindSkipped')).toEqual([{ code: 'codeBehindSkipped', object: 'A_B', reason: 'nameTaken' }]);
    expect(r.lines.filter((l) => l.code === 'codeBehindConverted').map((l) => l.object)).toEqual(['A B']);
    expect(r.lines).toContainEqual(expect.objectContaining({ code: 'designEventDropped', object: 'A_B' }));
  });

  it('a form that got a numbered name has the module of that name', () => {
    saveObject(db, 'form', 'FClients', { formatVersion: '1.0', recordSource: null, props: {}, sections: [] }, null);
    const r = withCode(forms());
    expect(r.forms).toEqual([{ name: 'FClients1', remote: 'FClients' }]);
    expect(getObject(db, 'module', 'Form_FClients1')).not.toBeNull();
  });

  it('a module name over the limit is refused', () => {
    const r = withCode([{ ...forms()[0]!, name: 'F'.repeat(62) }]);
    expect(r.lines).toContainEqual({ code: 'codeBehindSkipped', object: 'F'.repeat(62), reason: 'nameTooLong' });
    expect(listObjects(db, 'module')).toEqual([]);
  });
});

describe('fix round 1', () => {
  const forms = () => readExportDesigns(FIXTURE, fixture()).filter((d) => d.kind === 'form');
  const srcOf = (name: string) => parseModuleDef(getObject(db, 'module', name)!.definition).source;
  const failSaves = (when: (k: string, n: string, o: unknown) => boolean) => { // makes some saveObject calls throw; returns the undo
    const real = vi.mocked(objects.saveObject).getMockImplementation()!;
    vi.mocked(objects.saveObject).mockImplementation((d, k, n, def, o) => { if (when(k, n, o)) throw new Error('boom'); return real(d, k, n, def, o); });
    return () => vi.mocked(objects.saveObject).mockImplementation(real);
  };

  it('the fixture TODO reasons, sorted: the standard module and the form code', () => {
    const mods = readExportModules(FIXTURE, fixture());
    const env = envOf(mods);
    const text = mods.find((m) => m.name === 'ModVentes')!.text!;
    expect(convert.convertVba(text, { kind: 'module', name: 'ModVentes', env }).notes.map((n) => n.reason).sort()).toEqual(['byRef', 'byRef', 'createObject', 'declare', 'office']);
    const d = forms();
    const e2 = envOf([], d);
    const code = convertAccessDesign(d[0]!.text!, 'form').code!;
    expect(convert.convertVba(code, { kind: 'form', name: 'Form_FClients', env: { ...e2, form: e2.forms.get('Form_FClients') } }).notes.map((n) => n.reason).sort()).toEqual(['shell']);
  });

  it('one module that throws in pass 1 leaves the others (and the code of forms) alone', () => {
    const mods = readExportModules(FIXTURE, fixture());
    vi.mocked(classes.classMembers).mockImplementationOnce(() => { throw new Error('boom'); });
    const env = envOf(mods, forms());
    expect(env.modules.has('Panier')).toBe(false);
    expect(env.modules.has('ModVentes') && env.modules.has('Form_FClients')).toBe(true);
    const r = importModules(db, mods, env); // the class module has no entry: converted without one, still saved
    expect(r.modules.map((m) => m.name)).toContain('Panier');
    expect(srcOf('Panier')).toContain('class Panier:');
  });

  it('a broken env still saves the code of a form, as comments, with its VBA and the event procedure', () => {
    const r = importDesigns(db, forms(), none, undefined, { vba: brokenEnv() });
    expect(r.lines).toContainEqual({ code: 'moduleNotConverted', object: 'FClients' });
    expect(srcOf('Form_FClients').split('\n').every((l) => l.startsWith('#'))).toBe(true);
    expect(parseModuleDef(getObject(db, 'module', 'Form_FClients')!.definition).vba?.text).toContain('Private Sub Form_Current()');
    expect(readEvent((getObject(db, 'form', 'FClients')!.definition as DesignDoc).props.OnCurrent)).toEqual({ kind: 'procedure' });
    const mods = readExportModules(FIXTURE, fixture()).slice(0, 1);
    expect(importModules(db, mods, brokenEnv()).lines).toEqual([{ code: 'moduleNotConverted', object: 'ModOutils' }]);
  });

  it('a form that fails mid-import has no module and no env entry', () => {
    const undo = failSaves((k, _n, o) => k === 'form' && o !== null); // the second save of a form (pass 3 to 5 of importDesigns)
    try {
      const d = forms();
      const env = envOf([], d);
      const r = importDesigns(db, d, none, undefined, { vba: env });
      expect(r.lines).toContainEqual({ code: 'designSkipped', object: 'FClients', reason: 'notRead' });
      expect(env.modules.has('Form_FClients') || env.forms.has('Form_FClients')).toBe(false);
      expect(getObject(db, 'module', 'Form_FClients')).toBeNull();
    } finally { undo(); }
  });

  it('a module that is not saved is not imported by the others: they are converted again without it, the report follows', () => {
    const caller: ExportModule = { name: 'ModAppel', text: 'Option Explicit\n\nPublic Sub Go()\n    MsgBox CalculDouble(2)\nEnd Sub\n' };
    const outils = readExportModules(FIXTURE, fixture()).find((m) => m.name === 'ModOutils')!;
    const mods = [caller, outils];
    const env = envOf(mods);
    const undo = failSaves((k, n) => k === 'module' && n === 'ModOutils');
    try {
      const r = importModules(db, mods, env);
      expect(srcOf('ModAppel')).toContain('import ModOutils');
      settleVba(db, env, [r.lines]);
      expect(r.lines).toContainEqual({ code: 'moduleConverted', object: 'ModAppel', n: expect.any(Number), todo: 1 });
    } finally { undo(); }
    expect(env.modules.has('ModOutils')).toBe(false);
    expect(srcOf('ModAppel')).not.toContain('import ModOutils');
    expect(srcOf('ModAppel')).toContain('# TODO VBA (line 4, unknownName)');
    expect(getObject(db, 'module', 'ModOutils')).toBeNull();
  });

  it('an =Fn() event stays only when a saved module exports Fn: a fully commented public function drops it, with the E4 line', () => {
    const mod: ExportModule = { name: 'ModCalls', text: 'Public Function Bon() As Long\n    Bon = 1\nEnd Function\n\nPublic Function Mauvais() As Long\n    Mauvais = 2\nEnd Function\n' };
    const real = vi.mocked(convert.convertVba).getMockImplementation()!; // Mauvais comes out fully commented (not exported), as when the emitter cannot write a procedure
    vi.mocked(convert.convertVba).mockImplementation((t, o) => { const r = real(t, o); return o.name === 'ModCalls' ? { ...r, exports: r.exports.filter((e) => e.name !== 'Mauvais') } : r; });
    const withEvent = (fn: string): ExportDesign[] => forms().map((d) => ({ ...d, text: d.text!.replace('OnCurrent ="[Event Procedure]"', `OnCurrent ="=${fn}()"`) }));
    try { for (const [fn, kept] of [['Bon', true], ['Mauvais', false]] as const) {
      db = memoryBase();
      const d = withEvent(fn);
      const env = envOf([mod], d);
      const r = importDesigns(db, d, none, undefined, { vba: env });
      importModules(db, [mod], env);
      const dropped = settleCalls(db, env, r.forms.map((f) => ({ kind: 'form' as const, name: f.name })));
      expect(readEvent((getObject(db, 'form', 'FClients')!.definition as DesignDoc).props.OnCurrent).kind).toBe(kept ? 'python' : 'none');
      expect(dropped).toEqual(kept ? [] : [{ code: 'designEventDropped', object: 'FClients', part: `=${fn}()`, reason: 'expression' }]);
    } } finally { vi.mocked(convert.convertVba).mockImplementation(real); }
  });

  it('a re-import with the names taken: the renamed standard and class modules are called by their Python names', () => {
    for (const n of ['ModOutils', 'Panier']) saveObject(db, 'module', n, { formatVersion: '1.0', source: '', exports: [] }, null);
    const mods = [...readExportModules(FIXTURE, fixture()),
      { name: 'ModAppel', text: 'Option Explicit\n\nPublic Sub Go()\n    Dim p As Panier\n    Set p = New Panier\n    MsgBox CalculDouble(2)\nEnd Sub\n' }];
    const env = envOf(mods);
    const r = importModules(db, mods, env);
    expect(r.modules.filter((m) => m.remote !== m.name).map((m) => [m.remote, m.name])).toEqual([['ModOutils', 'ModOutils1'], ['Panier', 'Panier1']]);
    const src = srcOf('ModAppel');
    expect(src).toContain('import ModOutils1');
    expect(src).toContain('ModOutils1.CalculDouble(2)');
    expect(src).toContain('Panier1.Panier');
    expect(src).not.toMatch(/\bModOutils\./);
  });
});
