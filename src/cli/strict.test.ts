// M26: an unknown key is refused at every level of a script, naming the key, where it stands and the nearest known one;
// the lists of known keys come from the application's own types and catalogues.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CANON } from '../shared/coerce';
import { defaultProps, FIELD_PROP_KEYS, type FieldType } from '../shared/field-types';
import { PROPERTY_CATALOG, type PropertyTarget } from '../shared/design/properties';
import { CONTROL_KINDS, SECTION_KINDS, type ControlDef, type DesignDoc } from '../shared/design/model';
import { checkDocKeys, EXTRA_PROPS, propertiesOf } from './design-keys';
import { FIELD_PROP_DOC, LOOKUP_PROP_DOC } from './properties';
import { newBase } from './new-base';
import { applyScript } from './script';
import { tmp } from './test-tmp';

const clients = { op: 'table.create', name: 'Clients', fields: [{ name: 'ID', type: 'autoNumber' }, { name: 'Nom', type: 'shortText' }] };
const ctl = (kind: string, name: string, props: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ kind, name, left: 0, top: 0, width: 1000, height: 300, props, ...extra });
const doc = (controls: unknown[], over: Record<string, unknown> = {}, section: Record<string, unknown> = {}) =>
  ({ formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: {}, sections: [{ kind: 'detail', height: 1000, props: {}, controls, ...section }], ...over });
const form = (d: unknown) => ({ op: 'form.create', name: 'F', layout: 'doc', doc: d });
const chart = (props: Record<string, unknown>) => ctl('chart', 'g1', { ChartType: 'columnClustered', ChartAxis: ['Nom'], ChartValues: [{ field: 'ID', agg: 'sum' }], ...props });
const action = (extra: Record<string, unknown>) => ({ op: 'macro.create', name: 'M', items: [{ k: 'action', action: 'Beep', args: {}, ...extra }] });

const attempt = async (ops: unknown[]) => {
  const p = tmp(); newBase(p, '0.3.1');
  const before = fs.readFileSync(p);
  const r = await applyScript(p, ops as never, CANON);
  return { r, untouched: fs.readFileSync(p).equals(before) };
};

describe('an unknown key is refused, with its name, its place and the nearest known key', () => {
  const field = (extra: Record<string, unknown>) => ({ op: 'table.create', name: 'T', fields: [{ name: 'a', type: 'number', ...extra }] });
  it.each([
    ['an operation', { ...clients, bogus: 1 }, 'bogus', undefined, 'the operation'],
    ['an operation, close to a key', { op: 'relation.create', parentTable: 'A', parentFields: ['x'], childTable: 'B', childFields: ['y'], cascadeDelet: true }, 'cascadeDelet', 'cascadeDelete', 'the operation'],
    ['query.create', { op: 'query.create', name: 'Q', sql: 'SELECT 1', descripton: 'x' }, 'descripton', 'description', 'the operation'],
    ['report.create', { op: 'report.create', name: 'R', layout: 'auto', lnag: 'fr' }, 'lnag', 'lang', 'the operation'],
    ['rows.insert', { op: 'rows.insert', table: 'T', rowz: [] }, 'rowz', 'rows', 'the operation'],
    ['module.create', { op: 'module.create', name: 'M', code: '', desc: '' }, 'desc', 'description', 'the operation'],
    ['resource.add', { op: 'resource.add', file: 'x.png', nam: 'a' }, 'nam', 'name', 'the operation'],
    ['a field property', field({ requird: true }), 'requird', 'required', 'fields[0] "a"'],
    ['a field property, unlike any', field({ bogus: 1 }), 'bogus', undefined, 'fields[0] "a"'],
    ['a lookup', field({ lookup: { kind: 'values', limitToList: true, values: ['x'], limitToLis: true } }), 'limitToLis', 'limitToList', 'fields[0] "a".lookup'],
    ['an index', { ...clients, name: 'T', indexes: [{ name: 'i', fields: ['Nom'], uniqe: true }] }, 'uniqe', 'unique', 'indexes[0]'],
    ['a field of an index', { ...clients, name: 'T', indexes: [{ name: 'i', fields: [{ name: 'Nom', dsc: true }] }] }, 'dsc', 'desc', 'indexes[0] "i".fields[0]'],
    ['a form document', form({ ...doc([]), propz: {} }), 'propz', 'props', 'doc'],
    ['a record source', form(doc([], { recordSource: { kind: 'table', name: 'Clients', nam: 1 } })), 'nam', 'name', 'doc.recordSource'],
    ['a section', form(doc([], {}, { hight: 1 })), 'hight', 'height', 'doc.sections[0]'],
    ['a control', form(doc([ctl('textBox', 't', {}, { lft: 1 })])), 'lft', 'left', 'doc.sections[0].controls[0] "t"'],
    ['a property of the form', form(doc([], { props: { Captin: 'x' } })), 'Captin', 'Caption', 'doc.props'],
    ['a property of a control', form(doc([ctl('textBox', 't', { Visibel: true })])), 'Visibel', 'Visible', 'doc.sections[0].controls[0] "t".props'],
    ['a property of a section', form(doc([], {}, { props: { Visibel: true } })), 'Visibel', 'Visible', 'doc.sections[0].props'],
    ['a chart value', form(doc([chart({ ChartValues: [{ field: 'ID', agg: 'sum', aggr: 1 }] })])), 'aggr', 'agg', 'doc.sections[0].controls[0] "g1".props.ChartValues[0]'],
    ['a chart series', form(doc([chart({ ChartSeries: [{ field: 'ID', colr: '#ffffff' }] })])), 'colr', 'color', 'doc.sections[0].controls[0] "g1".props.ChartSeries[0]'],
    ['a macro item', { op: 'macro.create', name: 'M', items: [{ k: 'comment', text: 'x', txt: 1 }] }, 'txt', 'text', 'items[0]'],
    ['a macro argument', action({ action: 'MessageBox', args: { Mesage: 'x' } }), 'Mesage', 'Message', 'items[0].args (MessageBox)'],
  ])('%s', async (_what, op, key, near, where) => {
    const { r, untouched } = await attempt([op]);
    expect(r).toMatchObject({ ok: false, code: expect.stringMatching(/^unknownKey(Near)?$/) });
    const message = (r as { message: string }).message;
    expect(message).toContain(`"${key}"`);
    expect(message).toContain(where);
    if (near) expect(message).toContain(`did you mean "${near}"?`);
    else expect(message).not.toContain('did you mean');
    expect(untouched).toBe(true);
  });
  it('and a misspelt operation too', async () => {
    const { r } = await attempt([{ op: 'tabel.create', name: 'T', fields: [] }]);
    expect(r).toMatchObject({ ok: false, index: 0, code: 'unknownOpNear', message: 'unknown operation "tabel.create": did you mean "table.create"?' });
  });
  it('a script with a wrong key at its end writes nothing of the operations before', async () => {
    const { r, untouched } = await attempt([clients, { ...clients, name: 'B', bogus: 1 }]);
    expect(r).toMatchObject({ ok: false, index: 1, op: 'table.create', code: 'unknownKey' });
    expect(untouched).toBe(true);
  });
  it('a property that exists but not for this control is accepted with a warning (the application never writes it, an older script may have stored it)', async () => {
    const { r } = await attempt([clients, form(doc([ctl('label', 'l', { ControlSource: 'Nom' })]))]);
    expect(r).toMatchObject({ ok: true });
    expect((r as unknown as { warnings: string[] }).warnings[0]).toContain('"ControlSource" does not apply to a label of a form');
  });
});

describe('the known keys are the application\'s own', () => {
  it('every key a new field of every type carries is accepted, with its description', () => {
    for (const t of Object.keys({ autoNumber: 1, shortText: 1, longText: 1, number: 1, currency: 1, dateTime: 1, yesNo: 1, hyperlink: 1, attachment: 1 }) as FieldType[]) {
      for (const k of Object.keys(defaultProps(t))) expect(Object.keys(FIELD_PROP_KEYS), `${t}.${k}`).toContain(k);
    }
    expect(Object.keys(FIELD_PROP_DOC).sort()).toEqual(Object.keys(FIELD_PROP_KEYS).sort());
    expect(Object.keys(LOOKUP_PROP_DOC).length).toBeGreaterThan(10);
  });
  it('every property of the catalogue is accepted on a target it applies to, and refused on one it does not', () => {
    const base = (control: ControlDef[], props: Record<string, unknown>, section: Record<string, unknown>): DesignDoc =>
      ({ formatVersion: '1.0', recordSource: null, props, sections: [{ kind: 'detail', height: 1, props: section, controls: control }] });
    for (const d of PROPERTY_CATALOG) {
      if (/^(On|Before|After)[A-Z]/.test(d.name)) continue; // events: their own check, with the macro or the function they name
      const value = d.editor === 'bool' ? true : d.options ? d.options[0] : d.editor === 'number' || d.editor === 'twips' ? 1 : 'x';
      for (const kind of ['form', 'report'] as const) {
        for (const target of d.appliesTo) {
          if (target === 'emptyCell' || (d.objects && !d.objects.includes(kind))) continue;
          const t = target as PropertyTarget;
          const inDoc = t === 'form' || t === 'report';
          const isSection = (SECTION_KINDS as readonly string[]).includes(t);
          const document = inDoc ? base([], { [d.name]: value }, {}) : isSection ? base([], {}, { [d.name]: value }) : base([ctl(t, 'c', { [d.name]: value }) as ControlDef], {}, {});
          if (inDoc && t !== kind) continue;
          if (isSection) document.sections[0]!.kind = t as never;
          expect(checkDocKeys(document, kind), `${d.name} on ${t} of a ${kind}`).toBeNull();
        }
      }
    }
    const warned: string[] = [];
    expect(checkDocKeys(base([ctl('label', 'c', { RowSource: 'x' }) as ControlDef], {}, {}), 'form', (m) => warned.push(m))).toBeNull();
    expect(warned).toHaveLength(1);
    expect(propertiesOf('textBox', 'form').map((d) => d.name)).toContain('ControlSource');
    expect(CONTROL_KINDS.length).toBeGreaterThan(10);
  });
  it('every property the application reads from a design, outside the catalogue, is listed as stored', () => {
    // A key written as props.Name (a capital letter) somewhere in the sources is either a row of the property sheet or listed here.
    const names = new Set(PROPERTY_CATALOG.map((d) => d.name));
    const listed = new Set([...EXTRA_PROPS.doc, ...EXTRA_PROPS.section, ...EXTRA_PROPS.control]);
    const found = new Set<string>();
    const walk = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = path.join(dir, e.name);
        if (e.isDirectory()) { if (!['node_modules', 'i18n', 'cli'].includes(e.name)) walk(f); } else if (/\.tsx?$/.test(e.name) && !/\.test\./.test(e.name)) {
          for (const m of fs.readFileSync(f, 'utf8').matchAll(/\b(?:doc\.|d\.|c\.|control\.|s\.|section\.)?props\??\.([A-Z]\w*)\b/g)) found.add(m[1]!);
        }
      }
    };
    walk(path.join(__dirname, '..'));
    const unknown = [...found].filter((k) => !names.has(k) && !listed.has(k));
    expect(unknown, 'a property read by the application that basecraft-cli does not know: add it to the catalogue, or to EXTRA_PROPS').toEqual([]);
  });
});

describe('a stored definition read back (readBack)', () => {
  it('keeps the keys this version does not know, with a warning; a new script is still refused', async () => {
    const stored = form(doc([ctl('textBox', 't', { width: 3 })]));
    expect((await attempt([clients, stored])).r).toMatchObject({ ok: false, code: 'unknownKeyNear' });
    const { r } = await attempt([clients, { ...stored, readBack: true }]);
    expect(r).toMatchObject({ ok: true });
    expect((r as unknown as { warnings: string[] }).warnings[0]).toContain('unknown key "width"');
    expect((await attempt([clients, { ...stored, readBack: 1 }])).r).toMatchObject({ ok: false, code: 'wrongType' });
  });
});
