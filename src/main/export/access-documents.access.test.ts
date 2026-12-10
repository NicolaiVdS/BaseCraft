// Needs Microsoft Access (Windows) and BASECRAFT_ACCESS_TESTS=1: exports forms, reports, macros and modules into a real .accdb with a hidden Access,
// opens them in a hidden Access (forms open hidden, reports in print preview, hidden), then reads the file back with BaseCraft's own reader (no Access) and compares the designs.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { namedFormatId } from '../../shared/expr/format';
import { convertAccessDesign } from '../../shared/access-design';
import { flattenControls, type DesignDoc } from '../../shared/design/model';
import { saveObject } from '../db/objects';
import { openBaseFile } from '../db/file-format';
import { openAccess } from '../links/access';
import { readDesignBlobs } from '../import/access-design-blobs';
import { exportToAccdb } from './access-build';
import { addDocuments, makeFixture, type Fixture } from './fixture';

const installed = process.platform === 'win32' && spawnSync('reg', ['query', 'HKCR\\Access.Application'], { stdio: 'ignore' }).status === 0 && process.env.BASECRAFT_ACCESS_TESTS === '1';
const ROOT = join(__dirname, '../../..');
const announced = new Set<number>();
afterAll(() => { for (const p of announced) try { process.kill(p); } catch { /* already gone */ } });

interface Ctl { name: string; type: number; [k: string]: unknown }
interface Verified { forms: { name: string; recordSource: string; caption: string; defaultView: number; hasModule: boolean; records?: number; moduleLines?: number; controls: Ctl[]; subforms: { name: string; form: string; records: number }[]; error?: string }[];
  reports: { name: string; recordSource: string; groupLevel0: string; groups: { expr: string; header: boolean; footer: boolean; desc: boolean }[]; controls: Ctl[]; error?: string }[]; macros: string[]; modules: string[]; properties: Record<string, string> }
const verify = (file: string): Promise<Verified> => new Promise((done, fail) => {
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'tests/helpers/verify-accdb-documents.ps1'), '-Path', file], { windowsHide: true });
  let out = '';
  child.stdout.on('data', (c: Buffer) => { out += c.toString('utf8'); for (const m of out.matchAll(/started (\d+)/g)) announced.add(Number(m[1])); });
  child.on('close', () => { try { done(JSON.parse(out.split(/\r?\n/).filter((l) => l.startsWith('{'))[0]!) as Verified); } catch (e) { fail(new Error(`verify failed: ${out.slice(0, 800)}`, { cause: e })); } });
});

describe.skipIf(!installed)('export to .accdb: forms, reports, macros, modules (BASECRAFT_ACCESS_TESTS=1)', () => {
  let fx: Fixture;
  let target: string;
  let v: Verified;
  let result: Awaited<ReturnType<typeof exportToAccdb>>;
  beforeAll(async () => {
    fx = makeFixture();
    addDocuments(fx.db);
    target = join(fx.dir, 'docs.accdb');
    result = await exportToAccdb({ db: fx.db, source: 'fixture.basecraft', target, script: join(ROOT, 'resources/access-build.ps1'), timeoutMs: 240_000 });
    v = await verify(target);
  }, 600_000);
  afterAll(() => fx?.close());

  it('built the file and reports what it did', () => {
    expect(result).toMatchObject({ ok: true, kind: 'accdb' });
    if (!result.ok) return;
    const codes = result.report.lines.map((l) => `${l.code}:${l.object ?? ''}`);
    for (const c of ['formExported:OrderSub', 'formExported:CustomerForm', 'reportExported:CustomerReport', 'macroExported:MacroA', 'moduleExported:Calc', 'moduleExported:PyOnly']) expect(codes).toContain(c);
    expect(result.report.lines.filter((l) => /NotExported|NotLoaded/.test(l.code) && l.object !== 'Remote')).toEqual([]);
  });

  it('opens the forms hidden, with their record sources, controls, subform and code', () => {
    const f = Object.fromEntries(v.forms.map((x) => [x.name, x]));
    expect(f.CustomerForm!.error).toBeUndefined();
    expect(f.CustomerForm).toMatchObject({ recordSource: 'Clients', caption: 'Clients', hasModule: true, records: 3 });
    expect(f.CustomerForm!.controls.map((c) => c.name)).toEqual(expect.arrayContaining(['Title', 'NameLabel', 'FullName', 'Twice', 'Active', 'Status', 'Hello', 'RunMacro', 'Orders', 'Tabs', 'OnTwo']));
    expect(f.CustomerForm!.subforms).toEqual([expect.objectContaining({ name: 'Orders', form: 'OrderSub', records: 2 })]);
    expect(f.CustomerForm!.controls.find((c) => c.name === 'FullName')!.conditions).toEqual([expect.objectContaining({ e1: '"Ann"', fore: 255, bold: true })]);
    expect(f.CustomerForm!.controls.find((c) => c.name === 'RunMacro')!.OnClick).toBe('MacroA');
    expect(f.OrderSub).toMatchObject({ recordSource: 'Orders', defaultView: 1 });
    expect(v.properties.StartupForm).toBe('CustomerForm');
  });

  it('opens the report in print preview, with its group level, and has the macro and modules', () => {
    expect(v.reports[0]).toMatchObject({ name: 'CustomerReport', recordSource: 'Clients', groupLevel0: 'Active' });
    expect(v.reports[0]!.error).toBeUndefined();
    const g = v.reports.find((r) => r.name === 'GroupedReport')!;
    expect(g.error).toBeUndefined();
    expect(g.groups).toEqual([{ expr: 'Active', header: true, footer: true, desc: false }, { expr: 'Status', header: true, footer: true, desc: true }]);
    expect(g.controls.map((c) => c.name)).toEqual(expect.arrayContaining(['ActiveHead2', 'StatusHead', 'DName']));
    expect(v.reports[0]!.controls.map((c) => c.name)).toEqual(expect.arrayContaining(['RTitle', 'ActiveHead', 'RName', 'RQty', 'PageNo']));
    expect(v.macros).toEqual(['MacroA']);
    expect([...v.modules].sort()).toEqual(['Calc', 'PyOnly']);
  });

  it('is read back by BaseCraft (no Access): same controls, record sources and key properties', () => {
    const designs = readDesignBlobs(openAccess(target));
    const by = Object.fromEntries(designs.map((d) => [`${d.kind}:${d.name}`, d]));
    const original = (kind: 'form' | 'report', name: string): DesignDoc => {
      const row = fx.db.prepare(`SELECT definition FROM bc_objects WHERE kind = ? AND name = ?`).get(kind, name) as { definition: string };
      return JSON.parse(row.definition) as DesignDoc;
    };
    for (const [kind, name] of [['form', 'CustomerForm'], ['form', 'OrderSub'], ['report', 'CustomerReport'], ['report', 'GroupedReport']] as const) {
      const d = by[`${kind}:${name}`]!;
      expect(d.text, name).not.toBeNull();
      const back = convertAccessDesign(d.text!, kind, { keepProcedures: true });
      const orig = original(kind, name);
      const names = (doc: DesignDoc): string[] => doc.sections.flatMap((s) => flattenControls(s.controls)).map((c) => `${c.kind}:${c.name}`).filter((n) => !n.startsWith('chart:'));
      expect(names(back.doc), name).toEqual(names(orig));
      expect(back.recordSource).toBe(orig.recordSource && 'name' in orig.recordSource ? orig.recordSource.name : '');
      expect(back.doc.sections.map((s) => s.kind), name).toEqual(orig.sections.map((s) => s.kind));
      expect(back.doc.sections.map((s) => s.height), name).toEqual(orig.sections.map((s) => s.height));
      const flat = (doc: DesignDoc) => doc.sections.flatMap((s) => flattenControls(s.controls));
      expect(flat(back.doc).map((c) => [c.name, c.props.ControlSource ?? null, c.props.Caption ?? null]), name).toEqual(flat(orig).map((c) => [c.name, c.props.ControlSource ?? null, c.props.Caption ?? null]));
      // Access snaps a tab control to its pixel grid (a few twips). It also grows the tab to hold what is on its pages: the fixture's text box sits inside the page area (the pages start 135 twips inside the tab), else Access moved the tab 30 twips left
      flat(orig).forEach((c, i) => { const g = flat(back.doc)[i]!; for (const k of ['left', 'top', 'width', 'height'] as const) expect(Math.abs(g[k] - c[k]), `${name}.${c.name}.${k}`).toBeLessThanOrEqual(c.kind === 'tabControl' ? 5 : 0); });
    }
    const form = convertAccessDesign(by['form:CustomerForm']!.text!, 'form', { keepProcedures: true });
    expect(form.doc.props).toMatchObject({ Caption: 'Clients', Width: 9000, OnLoad: '[Event Procedure]' });
    expect(form.code).toMatch(/Private Sub Hello_Click/);
  });
});

describe.skipIf(!installed)('export to .accdb: the Harbor Roasters sample (BASECRAFT_ACCESS_TESTS=1)', () => {
  it('exports every form and report, opens them in Access, and reads the same designs back', async () => {
    const dir = fs.mkdtempSync(join(os.tmpdir(), 'bcharbor-'));
    try {
      const copy = join(dir, 'harbor.basecraft');
      fs.copyFileSync(join(ROOT, 'samples/HarborRoasters.basecraft'), copy);
      const db = openBaseFile(copy, 'readOnly', '0.0.0').db;
      const target = join(dir, 'harbor.accdb');
      const result = await exportToAccdb({ db, source: 'HarborRoasters.basecraft', target, script: join(ROOT, 'resources/access-build.ps1'), timeoutMs: 400_000 });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const lines = result.report.lines;
      if (process.env.BASECRAFT_EXPORT_LOG) fs.writeFileSync(process.env.BASECRAFT_EXPORT_LOG, JSON.stringify(lines, null, 1));
      expect(lines.filter((l) => /^(form|report|macro|module)NotExported$|NotLoaded$/.test(l.code))).toEqual([]);
      const v = await verify(target);
      for (const f of v.forms) expect(f.error, `form ${f.name}`).toBeUndefined();
      for (const r of v.reports) expect(r.error, `report ${r.name}`).toBeUndefined();
      const objects = (kind: string): { name: string; definition: string }[] => db.prepare(`SELECT name, definition FROM bc_objects WHERE kind = ?`).all(kind) as { name: string; definition: string }[];
      expect(v.forms.map((f) => f.name).sort()).toEqual(objects('form').map((o) => o.name).sort());
      expect(v.reports.map((f) => f.name).sort()).toEqual(objects('report').map((o) => o.name).sort());
      expect(v.macros.length).toBe(objects('macro').length);
      const back = Object.fromEntries(readDesignBlobs(openAccess(target)).map((d) => [`${d.kind}:${d.name}`, d]));
      const flat = (doc: DesignDoc) => doc.sections.flatMap((s) => flattenControls(s.controls)).filter((c) => !['chart', 'navigationControl'].includes(c.kind));
      for (const kind of ['form', 'report'] as const) for (const o of objects(kind)) {
        const orig = JSON.parse(o.definition) as DesignDoc;
        const d = back[`${kind}:${o.name}`]!;
        expect(d.text, o.name).not.toBeNull();
        const conv = convertAccessDesign(d.text!, kind, { keepProcedures: true });
        expect(flat(conv.doc).map((c) => `${c.kind}:${c.name}`), o.name).toEqual(flat(orig).map((c) => `${c.kind}:${c.name}`));
        expect(conv.doc.sections.map((s) => s.kind), o.name).toEqual(orig.sections.map((s) => s.kind));
        // a named Format comes back as the locale's expanded pattern (Access's own expansion): only custom formats are compared
        const norm = (p: string, v: unknown): unknown => (p === 'RowSource' && typeof v === 'string' ? v.replace(/;\s*$/, '') : (p === 'ControlSource' || p === 'DefaultValue') && typeof v === 'string' ? v.replace(/\s+/g, '') : v);   // the import writes canonical spacing in expressions   // Access ends a SQL row source with `; `
        const got = new Map(flat(conv.doc).map((c) => [c.name, c]));
        for (const c of flat(orig)) for (const p of ['ControlSource', 'Caption', 'Format', 'DefaultValue', 'RowSource'] as const) {
          if (c.props[p] !== undefined && c.props[p] !== '' && !(p === 'Format' && namedFormatId(String(c.props[p])))) expect(norm(p, got.get(c.name)!.props[p]), `${o.name}.${c.name}.${p}`).toEqual(norm(p, c.props[p]));
        }
        const rs = orig.recordSource && 'name' in orig.recordSource ? orig.recordSource.name : orig.recordSource ? 'sql' : '';
        if (rs !== 'sql') expect(conv.recordSource, o.name).toBe(rs);
      }
      db.close();
    } finally { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* the reader may still hold the file */ } }
  }, 900_000);
});

describe.skipIf(!installed)('export to .accdb: a macro with nested If / Else runs as the original does (BASECRAFT_ACCESS_TESTS=1)', () => {
  it('runs the right actions, each If evaluated once', async () => {
    const fx = makeFixture();
    try {
      const set = (n: string, e = '1') => ({ k: 'action' as const, action: 'SetTempVar', args: { Name: n, Expression: e } });
      saveObject(fx.db, 'macro', 'NestedIf', { formatVersion: '1.0', items: [
        set('A'),
        { k: 'if', branches: [{ cond: '[TempVars]![A] = 1', items: [set('r1'), { k: 'if', branches: [{ cond: '[TempVars]![A] = 2', items: [set('r2')] }] }, set('r3')] }], else: [set('r4')] },
        { k: 'if', branches: [{ cond: '[TempVars]![A] = 2', items: [set('r5')] }, { cond: '[TempVars]![A] = 1', items: [set('r6')] }], else: [set('r7')] },
        set('r8'),
        { k: 'if', branches: [{ cond: '[TempVars]![A] = 1', items: [set('A', '2')] }], else: [set('r9')] },
      ] }, null);
      const target = join(fx.dir, 'macro.accdb');
      const r = await exportToAccdb({ db: fx.db, source: 'f', target, script: join(ROOT, 'resources/access-build.ps1'), timeoutMs: 240_000 });
      expect(r).toMatchObject({ ok: true });
      if (r.ok) expect(r.report.lines.filter((l) => l.code === 'macroNotExported' || l.code === 'macroActionNotCarried')).toEqual([]);
      const vars = await new Promise<Record<string, string>>((done, fail) => {
        const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'tests/helpers/run-accdb-macro.ps1'), '-Path', target, '-Macro', 'NestedIf'], { windowsHide: true });
        let out = '';
        child.stdout.on('data', (c: Buffer) => { out += c.toString('utf8'); for (const m of out.matchAll(/started (\d+)/g)) announced.add(Number(m[1])); });
        child.on('close', () => { try { done(JSON.parse(out.split(/\r?\n/).filter((l) => l.startsWith('{'))[0]!) as Record<string, string>); } catch (e) { fail(new Error(`macro run failed: ${out.slice(0, 600)}`, { cause: e })); } });
      });
      expect(Object.keys(vars).filter((k) => /^r\d$/.test(k)).sort()).toEqual(['r1', 'r3', 'r6', 'r8']);
      expect(vars.A).toBe('2');
      expect(Object.keys(vars).filter((k) => /^bcIf/.test(k))).toEqual([]);   // removed at the end
    } finally { fx.close(); }
  }, 400_000);
});
