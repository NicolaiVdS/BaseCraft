import { describe, expect, it } from 'vitest';
import { macMenuTemplate } from './mac-menu';

const roles = (devTools: boolean): string[] => JSON.stringify(macMenuTemplate('BaseCraft', { devTools })).match(/"role":"\w+"/g)!.map((r) => r.slice(8, -1));

describe('macOS application menu (db-tools-V03)', () => {
  it('has the standard menus: application (About, Hide, Quit), Edit (cut, copy, paste), Window', () => {
    const r = roles(false);
    for (const x of ['about', 'hide', 'hideOthers', 'unhide', 'quit', 'editMenu', 'windowMenu']) expect(r).toContain(x);
    expect(macMenuTemplate('BaseCraft', { devTools: false })[0]!.label).toBe('BaseCraft');
  });
  it('a packaged application has no developer tools nor reload', () => {
    const r = roles(false);
    expect(r).not.toContain('toggleDevTools');
    expect(r).not.toContain('reload');
    expect(r).not.toContain('forceReload');
  });
  it('has no Close item: Command+W closes the active document, not the window', () => {
    expect(roles(false)).not.toContain('close');
  });
  it('an unpackaged one keeps them for the developer', () => {
    expect(roles(true)).toContain('toggleDevTools');
  });
});
