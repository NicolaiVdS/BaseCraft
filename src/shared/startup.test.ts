import { describe, expect, it } from 'vitest';
import { cleanTitle, DEFAULT_STARTUP, hasStartup, MAX_ICON_BASE64, readStartup, startupHides } from './startup';

// A valid 1 x 1 PNG.
const PNG_1PX_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';

describe('startup options', () => {
  it('defaults show everything', () => {
    expect(readStartup(undefined)).toEqual({
      appTitle: '', appIcon: '', startupForm: '', showNavPane: true, ribbon: 'full', runMode: false,
      statusBar: true, documentTabs: true, overlappingWindows: false, specialKeys: true, compactOnClose: false, datasheetDesign: true, fullMenus: true, shortcutMenus: true, iconForForms: false, frontEnd: false, dataFile: false,
      fourDigitYear: false, checkTruncatedNumbers: true, filterListIndexed: true, filterListNonIndexed: true, filterListMax: 1000,
      trackNameAutoCorrect: true, performNameAutoCorrect: true, logNameAutoCorrect: false,
      defaultZoom: 100, zoomDisabled: false, layoutView: true, filterListOdbc: false,
    });
    expect(startupHides(DEFAULT_STARTUP)).toBe(false);
    expect(hasStartup(DEFAULT_STARTUP, false)).toBe(false);
    expect(hasStartup(DEFAULT_STARTUP, true)).toBe(true);
  });

  it('zoom, layout view and ODBC list options: a wrong value gives the default', () => {
    expect(readStartup({ defaultZoom: 150, zoomDisabled: true, layoutView: false, filterListOdbc: true })).toMatchObject({ defaultZoom: 150, zoomDisabled: true, layoutView: false, filterListOdbc: true });
    expect(readStartup({ defaultZoom: 5, zoomDisabled: 'x', layoutView: 0 })).toMatchObject({ defaultZoom: 100, zoomDisabled: false, layoutView: true });
  });

  it('each option that hides something makes the base bypassable', () => {
    for (const o of [{ startupForm: 'FMenu' }, { showNavPane: false }, { ribbon: 'simplified' as const }, { runMode: true }]) {
      expect(startupHides({ ...DEFAULT_STARTUP, ...o })).toBe(true);
      expect(hasStartup({ ...DEFAULT_STARTUP, ...o }, false)).toBe(true);
    }
    // the title and the icon hide nothing (they apply also when bypassed, R4)
    expect(startupHides({ ...DEFAULT_STARTUP, appTitle: 'Gestion', appIcon: PNG_1PX_BASE64 })).toBe(false);
  });

  it('a newer or tampered value reads as the default', () => {
    expect(readStartup({ ribbon: 'custom', runMode: 'yes', showNavPane: 0, startupForm: 'a.b', v: 2 })).toEqual(DEFAULT_STARTUP);
    expect(readStartup([1, 2])).toEqual(DEFAULT_STARTUP);
    expect(readStartup('x')).toEqual(DEFAULT_STARTUP);
    expect(readStartup(null)).toEqual(DEFAULT_STARTUP);
    expect(readStartup({ appTitle: 5, appIcon: 5, startupForm: 5 })).toEqual(DEFAULT_STARTUP);
  });

  it('reads the eight switches key by key', () => {
    expect(readStartup({ statusBar: 'no', fullMenus: 0, specialKeys: false, future: { x: 1 } })).toEqual({ ...DEFAULT_STARTUP, specialKeys: false });
    for (const k of ['statusBar', 'documentTabs', 'specialKeys', 'compactOnClose', 'datasheetDesign', 'fullMenus', 'shortcutMenus', 'iconForForms'] as const) {
      expect(readStartup({ [k]: !DEFAULT_STARTUP[k] })).toEqual({ ...DEFAULT_STARTUP, [k]: !DEFAULT_STARTUP[k] });   // each is read on its own
      for (const wrong of ['true', 1, null, [], {}]) expect(readStartup({ [k]: wrong })[k]).toBe(DEFAULT_STARTUP[k]);
    }
  });

  it('the switches that hide something are bypassable, the others are not', () => {
    for (const k of ['statusBar', 'documentTabs', 'specialKeys', 'datasheetDesign', 'fullMenus', 'shortcutMenus'] as const) {
      expect(startupHides({ ...DEFAULT_STARTUP, [k]: false })).toBe(true);
      expect(hasStartup({ ...DEFAULT_STARTUP, [k]: false }, false)).toBe(true);
    }
    expect(startupHides({ ...DEFAULT_STARTUP, compactOnClose: true, iconForForms: true })).toBe(false);
  });

  it('each key is read on its own', () => {
    expect(readStartup({ ribbon: 'custom', runMode: true, startupForm: 'FMenu', showNavPane: false }))
      .toEqual({ ...DEFAULT_STARTUP, runMode: true, startupForm: 'FMenu', showNavPane: false });
    expect(readStartup({ ribbon: 'simplified' }).ribbon).toBe('simplified');
  });

  it('returns a fresh object, never the shared default', () => {
    expect(readStartup(undefined)).not.toBe(DEFAULT_STARTUP);
  });

  it('cleans the title', () => {
    expect(cleanTitle('  Gestion\u202E des ventes\n ')).toBe('Gestion des ventes');
    expect(cleanTitle('a\u0000b\u0085c\u007Fd\u2066e\u2069f\u202Ag')).toBe('abcdefg');
    expect([...cleanTitle('é'.repeat(10_000))]).toHaveLength(255);
    expect([...cleanTitle('😀'.repeat(300))]).toHaveLength(255);
    expect(cleanTitle('a'.repeat(254) + ' b')).toBe('a'.repeat(254)); // a cut never leaves a trailing blank
    expect(readStartup({ appTitle: 'Gestion des ventes' }).appTitle).toBe('Gestion des ventes');
    expect(readStartup({ appTitle: ' x\u202E ' }).appTitle).toBe('x');
  });

  it('keeps a PNG icon only', () => {
    expect(readStartup({ appIcon: PNG_1PX_BASE64 }).appIcon).toBe(PNG_1PX_BASE64);
    expect(readStartup({ appIcon: btoa('GIF89a\u0001\u0000\u0001\u0000') }).appIcon).toBe('');
    expect(readStartup({ appIcon: 'A'.repeat(MAX_ICON_BASE64 + 4) }).appIcon).toBe('');
    expect(readStartup({ appIcon: 'not base64!' }).appIcon).toBe('');
    expect(readStartup({ appIcon: 'iVBORw0K' }).appIcon).toBe(''); // a truncated signature
    expect(readStartup({ appIcon: PNG_1PX_BASE64.slice(0, -1) }).appIcon).toBe(''); // not a multiple of 4
    expect(readStartup({ appIcon: ` ${PNG_1PX_BASE64}` }).appIcon).toBe('');
  });

  it('frontEnd and dataFile default to false and read alone', () => {
    expect(readStartup({ dataFile: 'yes', frontEnd: true })).toMatchObject({ dataFile: false, frontEnd: true });
  });
});

describe('O2 database keys', () => {
  it('reads the O2 database keys one by one, none bypassable', () => {
    expect(readStartup({ filterListMax: 1000.5, checkTruncatedNumbers: 'yes', fourDigitYear: true })).toEqual({ ...DEFAULT_STARTUP, fourDigitYear: true });
    expect(DEFAULT_STARTUP).toMatchObject({ fourDigitYear: false, checkTruncatedNumbers: true, filterListIndexed: true, filterListNonIndexed: true, filterListMax: 1000 });
    expect(startupHides({ ...DEFAULT_STARTUP, checkTruncatedNumbers: false, filterListIndexed: false, filterListMax: 0, fourDigitYear: true })).toBe(false);
  });
  it('filterListMax: 0..32766 integers only', () => {
    for (const n of [-1, 32767, '5', null]) expect(readStartup({ filterListMax: n }).filterListMax).toBe(1000);
    for (const n of [0, 32766]) expect(readStartup({ filterListMax: n }).filterListMax).toBe(n);
  });
});

describe('O4 database keys', () => {
  it('reads the Name AutoCorrect options key by key', () => {
    expect(readStartup({})).toMatchObject({ trackNameAutoCorrect: true, performNameAutoCorrect: true, logNameAutoCorrect: false });
    expect(readStartup({ trackNameAutoCorrect: 'no', performNameAutoCorrect: false, logNameAutoCorrect: 1 }))
      .toMatchObject({ trackNameAutoCorrect: true, performNameAutoCorrect: false, logNameAutoCorrect: false });
    expect(readStartup({ logNameAutoCorrect: true })).toMatchObject({ logNameAutoCorrect: true });
  });
});
