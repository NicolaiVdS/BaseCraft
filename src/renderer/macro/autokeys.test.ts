import { describe, expect, it, vi } from 'vitest';
import type { BasecraftApi } from '../../shared/api';

const runMacroByName = vi.fn(async (..._: unknown[]) => null);
vi.mock('./macro-shell', () => ({ runMacroByName }));
const macro = { formatVersion: '1.0', items: ['^A', '{F2}', '+{F3}', '^{DEL}', '{INSERT}', 'NoKey', '^+A', '+A', '{F13}', '{del}'].map((name) => ({ k: 'submacro', name, items: [] })) };
(globalThis as unknown as { window: { basecraft: Partial<BasecraftApi> } }).window = { basecraft: { objects: { get: async () => ({ name: 'AutoKeys', definition: macro }) } as unknown as BasecraftApi['objects'] } };
const { autoKeyName, autoKeysOf, handleAutoKey, keyEventName, refreshAutoKeys } = await import('./autokeys');

const ev = (o: Partial<KeyboardEvent>): KeyboardEvent => ({ key: '', code: '', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, repeat: false, isComposing: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), getModifierState: () => false, ...o }) as unknown as KeyboardEvent;
const on = { contentEnabled: () => true, specialKeys: () => true, modalOpen: () => false };

describe('AutoKeys', () => {
  it('names: the keys Access allows, spelled as Access does', () => {
    expect(['^a', '^4', '{F2}', '^{f12}', '+{F3}', '{INSERT}', '^{INSERT}', '+{INSERT}', '{DEL}', '^{DELETE}', '+{DELETE}'].map(autoKeyName))
      .toEqual(['^A', '^4', '{F2}', '^{F12}', '+{F3}', '{INSERT}', '^{INSERT}', '+{INSERT}', '{DELETE}', '^{DELETE}', '+{DELETE}']);
    expect(['A', '+A', '^+A', '{F13}', '{F0}', '%A', '{ENTER}', 'Save'].map(autoKeyName)).toEqual([null, null, null, null, null, null, null, null]);
  });
  it('a key event: Ctrl+letter or digit, F keys, Insert, Delete; never Alt, AltGr, Meta, Ctrl+Shift', () => {
    expect(keyEventName(ev({ key: 'a', code: 'KeyA', ctrlKey: true }))).toBe('^A');
    expect(keyEventName(ev({ key: '4', code: 'Digit4', ctrlKey: true }))).toBe('^4');
    expect(keyEventName(ev({ key: 'F2' }))).toBe('{F2}');
    expect(keyEventName(ev({ key: 'F3', shiftKey: true }))).toBe('+{F3}');
    expect(keyEventName(ev({ key: 'Delete', ctrlKey: true }))).toBe('^{DELETE}');
    expect(keyEventName(ev({ key: 'Insert' }))).toBe('{INSERT}');
    expect(keyEventName(ev({ key: 'a', code: 'KeyA' }))).toBeNull();   // a letter typed in a text
    expect(keyEventName(ev({ key: 'A', code: 'KeyA', shiftKey: true }))).toBeNull();
    expect(keyEventName(ev({ key: 'a', code: 'KeyA', ctrlKey: true, altKey: true }))).toBeNull();
    expect(keyEventName(ev({ key: '@', code: 'KeyA', ctrlKey: true, getModifierState: (k: string) => k === 'AltGraph' } as Partial<KeyboardEvent>))).toBeNull();   // AltGr
    expect(keyEventName(ev({ key: 'a', code: 'KeyA', ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(keyEventName(ev({ key: 'F2', ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(keyEventName(ev({ key: 'F5', metaKey: true }))).toBeNull();
  });
  it('the keys of the macro; a key runs its submacro and is taken; off with content disabled, special keys off, a dialog, a repeat', async () => {
    await refreshAutoKeys([{ name: 'AutoKeys' }, { name: 'Other' }]);
    expect([...autoKeysOf().keys()]).toEqual(['^A', '{F2}', '+{F3}', '^{DELETE}', '{INSERT}', '{DELETE}']);   // a name that is no key is not one; {del} is {DELETE}
    const e = ev({ key: 'a', code: 'KeyA', ctrlKey: true });
    expect(handleAutoKey(e, on)).toBe(true);
    expect(runMacroByName).toHaveBeenLastCalledWith('AutoKeys.^A');
    expect(e.preventDefault).toHaveBeenCalled();
    runMacroByName.mockClear();
    for (const env of [{ ...on, contentEnabled: () => false }, { ...on, specialKeys: () => false }, { ...on, modalOpen: () => true }]) expect(handleAutoKey(ev({ key: 'F2' }), env)).toBe(false);
    expect(handleAutoKey(ev({ key: 'F2', repeat: true }), on)).toBe(false);
    expect(handleAutoKey(ev({ key: 'F4' }), on)).toBe(false);
    expect(runMacroByName).not.toHaveBeenCalled();
    await refreshAutoKeys([{ name: 'Other' }]);   // no AutoKeys macro: no keys
    expect(handleAutoKey(ev({ key: 'F2' }), on)).toBe(false);
  });
});
