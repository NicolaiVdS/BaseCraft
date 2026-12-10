import { describe, expect, it, vi } from 'vitest';
import type { ControlDef, ControlKind, DesignDoc } from '../../shared/design/model';
import { DEFAULT_THEME } from '../../shared/design/theme';
import { designerReducer, initDesigner, type Selection } from './designer-model';
import { formatBoxStates, formatText, objectText, parseFontSize } from './format-boxes';

const ctl = (kind: ControlKind, name: string, props: Record<string, unknown> = {}): ControlDef => ({ kind, name, left: 0, top: 0, width: 1418, height: 340, props });
const doc: DesignDoc = { formatVersion: '1.0', recordSource: null, props: {}, sections: [
  { kind: 'detail', height: 2268, props: {}, controls: [ctl('textBox', 'Nom', { FontWeight: 'bold', FontSize: 12, Format: 'currency', TextAlign: 'right' }), ctl('textBox', 'Prix', { FontSize: 14 })] }] };
const t = ((k: string) => k) as never;
const state = (selection: Selection) => ({ ...initDesigner(doc, 'form'), selection });
const label = (s: { kind: string }, i: number) => `section ${i}`;
const boxes = (selection: Selection, send = vi.fn()) => formatBoxStates(state(selection), send, label as never, DEFAULT_THEME, t);

describe('Format tab boxes', () => {
  it('a size is a whole number within the property limits', () => {
    expect([parseFontSize('11'), parseFontSize(' 72 '), parseFontSize('6')]).toEqual([11, 72, 6]);
    expect([parseFontSize('abc'), parseFontSize('5'), parseFontSize('73'), parseFontSize('10.5'), parseFontSize(''), parseFontSize('-3')]).toEqual([null, null, null, null, null, null]);
  });
  it('show the value of the selection; empty for none, or when the values differ', () => {
    const one = boxes({ kind: 'controls', names: ['Nom'] });
    expect([one.fontSize?.box?.value, one.format?.box?.value, one.objectList?.box?.value]).toEqual(['12', 'format.currency', 'Nom']);
    const two = boxes({ kind: 'controls', names: ['Nom', 'Prix'] });
    expect([two.fontSize?.box?.value, two.format?.box?.value, two.objectList?.box?.value]).toEqual(['', '', '']);
    const none = boxes({ kind: 'controls', names: [] });
    expect([none.fontSize?.box?.value, none.font?.box?.value, none.objectList?.box?.value]).toEqual(['', '', '']);
    expect(boxes({ kind: 'section', index: 0 }).objectList?.box?.value).toBe('section 0');
    expect(boxes({ kind: 'doc' }).objectList?.box?.value).toBe('tabs.kind.form');
  });
  it('pressed buttons follow the selection', () => {
    const one = boxes({ kind: 'controls', names: ['Nom'] });
    expect([one.bold?.active, one.italic?.active, one.alignRight?.active, one.alignLeft?.active]).toEqual([true, false, true, false]);
    expect(boxes({ kind: 'controls', names: ['Nom', 'Prix'] }).bold?.active).toBe(false);
  });
  it('a size or a font typed writes the selection once; an invalid size writes nothing', () => {
    const send = vi.fn();
    const b = boxes({ kind: 'controls', names: ['Nom', 'Prix'] }, send);
    b.fontSize!.box!.apply!('abc'); b.fontSize!.box!.apply!('99'); expect(send).not.toHaveBeenCalled();
    b.fontSize!.box!.apply!('16');
    expect(send).toHaveBeenCalledOnce();
    const s = designerReducer(state({ kind: 'controls', names: ['Nom', 'Prix'] }), send.mock.calls[0][0]);
    expect(s.past).toHaveLength(1);
    expect(boxes({ kind: 'controls', names: ['Nom', 'Prix'] }, send).fontSize?.box?.value).toBe('');   // still the old doc: the view re-reads after the dispatch
    b.font!.box!.apply!('  Carlito ');
    expect(send.mock.calls[1][0]).toMatchObject({ name: 'FontName', value: 'Carlito' });
    expect(b.font!.box!.note!('Comic Sans')).toEqual({ key: 'sheet.fontNotPortable' });
    expect(b.font!.box!.note!('Carlito')).toBeNull();
  });
  it('a size out of limits has a note and is not valid; a choice that changes nothing writes nothing; what cannot change is disabled', () => {
    const send = vi.fn();
    const b = boxes({ kind: 'controls', names: ['Nom'] }, send);
    expect(b.fontSize!.box!.valid!('99')).toBe(false); expect(b.fontSize!.box!.valid!('12')).toBe(true);
    expect(b.fontSize!.box!.note!('99')).toMatchObject({ key: 'designer.format.sizeLimits', params: { min: 6, max: 72 } });
    expect(b.fontSize!.box!.note!('12')).toBeNull();
    expect(b.font!.box!.valid!('x'.repeat(256))).toBe(false);
    b.fontSize!.box!.apply!('12'); expect(send).not.toHaveBeenCalled();   // already 12
    expect(b.fontSize!.enabled).toBe(true);
    expect(boxes({ kind: 'controls', names: [] }).fontSize!.enabled).toBe(false);
    expect(boxes({ kind: 'doc' }).bold!.enabled).toBe(false);
  });
  it('formats by their translated name, a custom one as written', () => {
    expect([formatText('percent', t), formatText('0.00 "kg"', t), formatText(undefined, t)]).toEqual(['format.percent', '0.00 "kg"', '']);
    expect(objectText(state({ kind: 'controls', names: ['Inconnu'] }), label as never, t)).toBe('');
  });
});

import { formatExample } from './format-boxes';
describe('format examples', () => {
  it('a named format shows what it makes of a sample', () => {
    expect(formatExample('fixed', 'en-US', 'en')).toBe('3456.79');
    expect(formatExample('standard', 'fr-FR', 'fr')).toMatch(/^3\s?456,79$/);
    expect(formatExample('percent', 'en-US', 'en')).toBe('123.45%');
  });
});
