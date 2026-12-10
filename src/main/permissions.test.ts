import { describe, expect, it } from 'vitest';
import { mayUsePermission } from './permissions';

describe('permissions of the main window', () => {
  it('grants the fonts to the application page only', () => {
    expect(mayUsePermission('local-fonts', 'bc-app://app/index.html', true)).toBe(true);
    expect(mayUsePermission('local-fonts', 'http://localhost:5173/', true, ['http://localhost:5173'])).toBe(true);
  });
  it('refuses any other permission, page or frame', () => {
    for (const p of ['media', 'geolocation', 'clipboard-read', 'notifications', 'midi', 'fullscreen']) expect(mayUsePermission(p, 'bc-app://app/index.html', true)).toBe(false);
    expect(mayUsePermission('local-fonts', 'https://example.com/', true)).toBe(false);
    expect(mayUsePermission('local-fonts', 'bc-app://app.evil/x', true)).toBe(false);
    expect(mayUsePermission('local-fonts', 'bc-app://app/index.html', false)).toBe(false);
    expect(mayUsePermission('local-fonts', undefined, true)).toBe(false);
  });
});
