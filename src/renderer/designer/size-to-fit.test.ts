import { describe, expect, it } from 'vitest';
import type { ControlDef } from '../../shared/design/model';
import { DEFAULT_THEME } from '../../shared/design/theme';
import { fitSize } from './size-to-fit';

const ctl = (kind: ControlDef['kind'], props: Record<string, unknown> = {}): ControlDef => ({ name: 'C', kind, left: 0, top: 0, width: 1000, height: 300, props } as ControlDef);

describe('size to fit', () => {
  it('a label takes its caption: wider text, wider label; a second line, taller', () => {
    const a = fitSize(ctl('label', { Caption: 'Nom' }), 'form')!;
    const b = fitSize(ctl('label', { Caption: 'Nom du client' }), 'form')!;
    const c = fitSize(ctl('label', { Caption: 'Nom\nPrénom' }), 'form')!;
    expect(b.width!).toBeGreaterThan(a.width!);
    expect(c.height!).toBeGreaterThan(a.height! * 1.5);
    expect(a.height).toBe(fitSize(ctl('label', { Caption: 'x' }), 'form')!.height);
  });
  it('the font decides: bigger and bold are larger', () => {
    const base = fitSize(ctl('commandButton', { Caption: 'OK' }), 'form')!;
    expect(fitSize(ctl('commandButton', { Caption: 'OK', FontSize: 20 }), 'form')!.height!).toBeGreaterThan(base.height!);
    expect(fitSize(ctl('commandButton', { Caption: 'OK', FontWeight: 'bold' }), 'form')!.width!).toBeGreaterThan(base.width!);
  });
  it('a text box fits its height only; a kind without text and an empty caption do not fit', () => {
    const t = fitSize(ctl('textBox'), 'form')!;
    expect(t.width).toBeUndefined();
    expect(t.height).toBeGreaterThan(0);
    expect(fitSize(ctl('rectangle'), 'form')).toBeNull();
    expect(fitSize(ctl('label'), 'form')).toBeNull();
  });
  it('the access key marker is not measured, && is one &', () => {
    const w = (caption: string) => fitSize(ctl('label', { Caption: caption }), 'form')!.width;
    expect(w('&Nom')).toBe(w('Nom'));
    expect(w('A&&B')).toBeGreaterThan(w('AB')!);   // the doubled marker is a drawn &
  });
  it('measures with the theme font', () => {
    const base = fitSize(ctl('label', { Caption: 'Nom du client' }), 'form')!;
    const wide = fitSize(ctl('label', { Caption: 'Nom du client' }), 'form', { ...DEFAULT_THEME, fonts: { major: 'Liberation Mono', minor: 'Liberation Mono' } })!;
    expect(wide.width).not.toBe(base.width);
  });
});
