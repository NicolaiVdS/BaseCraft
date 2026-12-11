import { describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { BaseFileError } from './db/file-format';
import {
  basePath, excelOutputPath, textOutputPath, importReadPath, bcError, resourceNamesArg, relationsListOptions, cells, definition, description, exportSource, fieldFilters, importPath, importPlan, linkPath, splitPath, accessPassword, odbcRequest, serverKey, serverKind, serverParams, migrateRequest, loginUser, unlockPath, linkKindOrUndefined, nameList, linkPicks, importSpec, importSpecOrNull, linkFields, linkColumns, MAX_DEFINITION_CHARS, MAX_PAGE_ROWS,
  lookupName, nameArg, MAX_RULE_CHARS, MAX_SORT_KEYS, objectKind, objectKindOrAll, pageRequest, relation, relationsLayout, columnWidths, saveRequest, sourcePageRequest, sourceRef, str,
  sheetLayoutArg, uint, rowRef, rowRefs, queryRef, queryParams, runActionOptions, startupOptions, navOptionsArg, themeArg, resourceNameArg, pictureDataUrlArg, iconBytes, sourceSaveRequest, autoLookupRequest, settingValue, relinkKind, expectedValues, MAX_EXPECTED_BYTES, clipboardText, hyperlinkUrl, nameChanges, propertyTargetsArg, chartDataRequest, reportBody, bareFileName, accessStructure, exportKeepDir, exportQueries, exportDesigns, exportMacros, exportRelink,
} from './ipc-validate';
import { defaultSpec } from '../shared/import-text';
import { BUILTIN_THEMES } from '../shared/design/theme';
import { DEFAULT_STARTUP } from '../shared/startup';
import { localeInfo } from '../shared/locale-format';
import type { ChartDataRequest } from '../shared/chart/query';
import { clients } from '../shared/test-fixtures';

const INVALID = 'bc:invalidArgument';
const abs = process.platform === 'win32' ? 'C:\\data\\x.basecraft' : '/data/x.basecraft';

describe('ipc argument checks', () => {
  it('relations list options (C1: local only)', () => {
    expect(relationsListOptions(undefined)).toEqual({});
    expect(relationsListOptions({ localOnly: true })).toEqual({ localOnly: true });
    for (const v of [null, 1, { localOnly: 'yes' }, []]) expect(() => relationsListOptions(v)).toThrow(INVALID);
  });
  it('objects', () => {
    expect(objectKind('form')).toBe('form');
    expect(description(null)).toBeNull();
    expect(description('é'.repeat(255))).toBe('é'.repeat(255));
    for (const v of ['x'.repeat(256), 3, undefined]) expect(() => description(v)).toThrow(INVALID);
    for (const v of ['table', 'Form', '', null, undefined]) expect(() => objectKind(v)).toThrow(INVALID);
    expect(objectKindOrAll(undefined)).toBeUndefined();
    expect(objectKindOrAll('report')).toBe('report');
    expect(columnWidths({ A: 1, B: 31680, C: 0 })).toEqual({ A: 1, B: 31680, C: 0 });   // 0: a hidden column
    for (const bad of [null, [], { A: -1 }, { A: 31681 }, { A: 1.5 }, { A: '5' }, { A: NaN }, { ['x'.repeat(1025)]: 5 }]) expect(() => columnWidths(bad)).toThrow(INVALID);
    expect(sheetLayoutArg({ rowHeight: 40, bold: 'x', frozen: ['A'] })).toEqual({ rowHeight: 40, frozen: ['A'] });   // what is invalid is left out
    for (const bad of [null, [], 'x', 3]) expect(() => sheetLayoutArg(bad)).toThrow(INVALID);
    expect(sourcePageRequest({ offset: 0, limit: 0, aggregates: [{ field: 'A', fn: 'stdev' }] }).aggregates).toEqual([{ field: 'A', fn: 'stdev' }]);
    for (const bad of [{}, [{ field: 'A', fn: 'median' }], [{ field: 5, fn: 'sum' }], ['sum']]) expect(() => sourcePageRequest({ offset: 0, limit: 0, aggregates: bad })).toThrow(INVALID);
    const d = { formatVersion: '1.0', a: [1, { b: null }] };
    expect(definition(d)).toEqual(d);
    expect(definition({ u: undefined, v: 1 })).toEqual({ v: 1 }); // dropped, as JSON.stringify does
    for (const v of [null, [], 'x', new Date(), { f: () => 1 }, { n: NaN }, { m: new Map() }]) expect(() => definition(v)).toThrow(INVALID);
  });

  it('definition: bounded walk (no DoS by a sparse array, a huge string or deep nesting)', () => {
    const sparse: unknown[] = [];
    sparse.length = 2 ** 32 - 1;
    const t0 = Date.now();
    expect(() => definition({ a: sparse })).toThrow(INVALID);
    expect(Date.now() - t0).toBeLessThan(200);
    expect(() => definition({ s: 'x'.repeat(100) }, 50)).toThrow(INVALID);
    expect(definition({ s: 'x'.repeat(10) }, 50)).toEqual({ s: 'x'.repeat(10) });
    expect(() => definition({ s: '"'.repeat(30) }, 50)).toThrow(INVALID); // the serialized size counts escapes
    const deep = (n: number): unknown => (n === 0 ? 1 : { x: deep(n - 1) });
    expect(definition(deep(63) as object)).toBeTruthy();
    expect(() => definition(deep(65) as object)).toThrow(INVALID);
    expect(MAX_DEFINITION_CHARS).toBe(8 * 1024 * 1024);
    for (const k of ['__proto__', 'constructor', 'prototype']) {
      const own = JSON.parse(`{"a": {"${k}": {"polluted": true}}}`);
      expect(() => definition(own), k).toThrow(INVALID);
    }
  });

  it('names: at most 64 characters, checked before any spread or regex', () => {
    expect(nameArg('Clients')).toBe('Clients');
    expect(nameArg('é'.repeat(64))).toBe('é'.repeat(64));
    expect(nameArg('\u{1F511}'.repeat(64))).toHaveLength(128); // 64 code points, 128 UTF-16 units
    const huge = 'x'.repeat(1e6);
    const t0 = Date.now();
    for (const v of [huge, 'x'.repeat(65), 1, null]) expect(() => nameArg(v)).toThrow(INVALID);
    expect(Date.now() - t0).toBeLessThan(50);
    // every name argument goes through it
    expect(() => sourceRef({ kind: 'table', name: huge })).toThrow(INVALID);
    expect(() => sourcePageRequest({ offset: 0, limit: 1, sort: [{ field: huge, dir: 'asc' }] })).toThrow(INVALID);
    expect(() => pageRequest({ offset: 0, limit: 1, sort: { field: huge, dir: 'asc' } })).toThrow(INVALID);
    expect(() => cells({ [huge]: 1 })).toThrow(INVALID);
    const req = (name: string, field: string) => ({ originalName: null, allowDataLoss: false, design: { name, fields: [{ name: field, props: {} }] }, mapping: [] });
    expect(() => saveRequest(req(huge, 'a'))).toThrow(INVALID);
    expect(() => saveRequest(req('T', huge))).toThrow(INVALID);
    expect(sourceRef({ kind: 'sql', sql: 'x'.repeat(1_048_576) })).toMatchObject({ kind: 'sql' }); // a query's SQL: 1 MB
    expect(sourcePageRequest({ offset: 0, limit: 1, where: 'x'.repeat(65_536) }).where).toHaveLength(65_536); // a Where Condition
    expect(() => sourcePageRequest({ offset: 0, limit: 1, where: 'x'.repeat(65_537) })).toThrow(INVALID);
    expect(() => sourcePageRequest({ offset: 0, limit: 1, where: 1 })).toThrow(INVALID);
    const t = { kind: 'table', name: 'T' };
    expect(exportSource({ ref: t, where: 'x'.repeat(65_536) }).where).toHaveLength(65_536); // a report's Where Condition, exported
    expect(() => exportSource({ ref: t, where: 'x'.repeat(65_537) })).toThrow(INVALID);
    expect(exportSource({ ref: t })).toEqual({ ref: t });
    expect(() => sourceRef({ kind: 'sql', sql: 'x'.repeat(1_048_577) })).toThrow(INVALID);
  });

  it('C8: a name that looks something up accepts 1024 characters (external tables); creating or renaming keeps 64', () => {
    const long = 'x'.repeat(100);
    expect(lookupName(long)).toBe(long);
    expect(lookupName(String.fromCodePoint(0x1f511).repeat(1024))).toHaveLength(2048);
    for (const v of ['x'.repeat(1025), 'x'.repeat(5000), 'x'.repeat(1e6), 3]) expect(() => lookupName(v)).toThrow(INVALID);
    expect(sourceRef({ kind: 'table', name: long })).toEqual({ kind: 'table', name: long });
    expect(sourcePageRequest({ offset: 0, limit: 1, sort: [{ field: long, dir: 'asc' }], filter: [{ field: long, criteria: '1' }] })).toBeTruthy();
    expect(pageRequest({ offset: 0, limit: 1, sort: { field: long, dir: 'asc' } })).toBeTruthy();
    expect(cells({ [long]: 1 })).toEqual({ [long]: 1 });
    const req = (name: string, originalName: string | null, sourceName: string | null = null) =>
      ({ originalName, allowDataLoss: false, design: { name, fields: [{ name: 'a', props: {} }] }, mapping: [{ name: 'a', sourceName }] });
    expect(saveRequest(req('Court', long, long))).toBeTruthy(); // alter an external table and read its long field
    expect(() => saveRequest(req('x'.repeat(65), null))).toThrow(INVALID); // creating a 65-character table is refused
  });

  it('save requests: a Validation Rule and Validation Text, of the table or of a field, are strings within caps', () => {
    const req = (design: object, props: object = {}) =>
      ({ originalName: null, allowDataLoss: false, design: { name: 'T', fields: [{ name: 'a', props }], ...design }, mapping: [{ name: 'a', sourceName: null }] });
    expect(saveRequest(req({ validationRule: '[a]>0', validationText: 'é'.repeat(255) }))).toBeTruthy();
    expect(saveRequest(req({ validationRule: 'x'.repeat(MAX_RULE_CHARS) }, { validationRule: '>0', validationText: 'ok' }))).toBeTruthy();
    for (const bad of [{ validationRule: 5 }, { validationText: {} }, { validationRule: 'x'.repeat(MAX_RULE_CHARS + 1) }, { validationText: 'é'.repeat(256) }]) {
      expect(() => saveRequest(req(bad))).toThrow(INVALID);
      expect(() => saveRequest(req({}, bad))).toThrow(INVALID);
    }
  });

  it('save requests: names are length caps, never a silent false; kept fields may be long, new or renamed ones are 64', () => {
    const req = (fields: string[], mapping: [string, string | null][], name = 'T', originalName: string | null = null) =>
      ({ originalName, allowDataLoss: false, design: { name, fields: fields.map((n) => ({ name: n, props: {} })) }, mapping: mapping.map(([a, b]) => ({ name: a, sourceName: b })) });
    expect(saveRequest(req([''], [['', null]]))).toBeTruthy(); // an empty name is the core's typed nameEmpty, not bc:invalidArgument
    expect(saveRequest(req([], [], ''))).toBeTruthy();
    const long = 'L'.repeat(100);
    expect(saveRequest(req([long], [[long, long]], 'T', 'T'))).toBeTruthy(); // an external field kept by name
    expect(saveRequest(req(['x'.repeat(64)], [['x'.repeat(64), null]]))).toBeTruthy();
    expect(() => saveRequest(req(['x'.repeat(65)], [['x'.repeat(65), null]]))).toThrow(INVALID); // new
    expect(() => saveRequest(req([long], [[long, 'Court']], 'T', 'T'))).toThrow(INVALID); // renamed
    expect(() => saveRequest(req(['a'], [['a', null]], 'x'.repeat(65)))).toThrow(INVALID); // new table name
    expect(saveRequest(req(['a'], [['a', 'a']], long, long))).toBeTruthy(); // an external table keeps its long name
  });

  it('save requests: indexes are well formed (32 at most, 1024-character names, 10 fields each)', () => {
    const req = (indexes: unknown) => ({ originalName: null, allowDataLoss: false, design: { name: 'T', fields: [{ name: 'a', props: {} }], indexes }, mapping: [{ name: 'a', sourceName: null }] });
    const ix = { name: 'I', fields: [{ name: 'a', desc: true }], unique: false };
    expect(saveRequest(req(undefined))).toBeTruthy();
    expect(saveRequest(req([ix]))).toBeTruthy();
    for (const bad of [ix, [{ ...ix, unique: 1 }], [{ ...ix, fields: {} }], [{ ...ix, fields: [{ name: 'a' }] }], [{ ...ix, name: 'x'.repeat(1025) }],
      Array(33).fill(ix), [{ ...ix, fields: Array(11).fill(ix.fields[0]) }]]) expect(() => saveRequest(req(bad))).toThrow(INVALID);
  });

  it('names are counted in code points after NFC', () => {
    expect(nameArg('e\u0301'.repeat(64))).toBe('e\u0301'.repeat(64)); // 128 code points, 64 once composed
    expect(() => nameArg('e\u0301'.repeat(65))).toThrow(INVALID);
  });

  it('filter criteria are at most 65 536 characters', () => {
    expect(sourcePageRequest({ offset: 0, limit: 1, filter: [{ field: 'a', criteria: 'x'.repeat(65_536) }] })).toBeTruthy();
    expect(() => sourcePageRequest({ offset: 0, limit: 1, filter: [{ field: 'a', criteria: 'x'.repeat(65_537) }] })).toThrow(INVALID);
  });

  it('table save requests: field and mapping lists are bounded before they are read', () => {
    const big: unknown[] = [];
    big.length = 2 ** 32 - 1;
    const req = (fields: unknown, mapping: unknown) => ({ originalName: null, allowDataLoss: false, design: { name: 'T', fields }, mapping });
    expect(() => saveRequest(req(big, []))).toThrow(INVALID);
    expect(() => saveRequest(req([], big))).toThrow(INVALID);
  });

  it('record sources', () => {
    expect(sourceRef({ kind: 'table', name: 'T' })).toEqual({ kind: 'table', name: 'T' });
    expect(sourceRef({ kind: 'query', name: 'Q' })).toEqual({ kind: 'query', name: 'Q' });
    expect(sourceRef({ kind: 'sql', sql: 'SELECT 1' })).toEqual({ kind: 'sql', sql: 'SELECT 1' });
    for (const v of [null, { kind: 'table' }, { kind: 'sql', name: 'x' }, { kind: 'view', name: 'x' }]) expect(() => sourceRef(v)).toThrow(INVALID);
    expect(sourcePageRequest({ offset: 0, limit: 10 })).toEqual({ offset: 0, limit: 10 });
    const full = { offset: 5, limit: 10, sort: [{ field: 'a', dir: 'desc' }], filter: [{ field: 'a', criteria: '>1' }], params: { P: 1 } };
    expect(sourcePageRequest(full)).toEqual(full);
    expect(sourcePageRequest({ offset: 0, limit: 1, fresh: true })).toEqual({ offset: 0, limit: 1, fresh: true }); // C6 R7: an open or a Requery
    expect(() => sourcePageRequest({ offset: 0, limit: 1, fresh: 1 })).toThrow(INVALID);
    const sort = (n: number) => Array.from({ length: n }, () => ({ field: 'a', dir: 'asc' }));
    expect(sourcePageRequest({ offset: 0, limit: MAX_PAGE_ROWS, sort: sort(MAX_SORT_KEYS) })).toMatchObject({ limit: 10000 });
    expect(MAX_SORT_KEYS).toBe(8);
    for (const v of [{ offset: 0, limit: 10001 }, { offset: 0, limit: 1, sort: sort(9) }]) expect(() => sourcePageRequest(v)).toThrow(INVALID);
    for (const v of [{ offset: -1, limit: 1 }, { offset: 0, limit: 1, sort: { field: 'a', dir: 'asc' } }, { offset: 0, limit: 1, sort: [{ field: 'a', dir: 'up' }] },
      { offset: 0, limit: 1, filter: [{ field: 'a' }] }, { offset: 0, limit: 1, params: { P: {} } }]) expect(() => sourcePageRequest(v)).toThrow(INVALID);
    for (const v of [{ kind: 'sql', sql: 1 }, { kind: 'query', name: 1 }, { kind: 'query', name: ['Q'] }]) expect(() => sourceRef(v)).toThrow(INVALID);
    const params = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`P${i}`, i]));
    expect(sourcePageRequest({ offset: 0, limit: 1, params: params(100) }).params).toEqual(params(100));
    for (const p of [['x'], params(101), { P: { v: 1 } }]) expect(() => sourcePageRequest({ offset: 0, limit: 1, params: p })).toThrow(INVALID);
  });

  it('scalars', () => {
    expect(str('a')).toBe('a');
    expect(() => str(1)).toThrow(INVALID);
    expect(uint(0)).toBe(0);
    for (const v of [-1, 1.5, NaN, Infinity, 2 ** 53, '1', null]) expect(() => uint(v)).toThrow(INVALID);
  });

  it('relations', () => {
    const r = { name: 'R', parentTable: 'A', parentFields: ['x'], childTable: 'B', childFields: ['y'], enforce: true, cascadeUpdate: false, cascadeDelete: true, joinType: 2 };
    expect(relation(r)).toEqual(r);
    expect(relation({ ...r, extra: 1 })).toEqual(r); // only the known fields cross
    for (const bad of [null, [], { ...r, name: 1 }, { ...r, parentFields: [] }, { ...r, childFields: Array(11).fill('y') }, { ...r, parentFields: ['x', 2] },
      { ...r, enforce: 'yes' }, { ...r, joinType: 4 }, { ...r, joinType: '1' }, { ...r, childTable: undefined }, { ...r, parentFields: [, 'x'] }]) {
      expect(() => relation(bad)).toThrow(INVALID);
    }
    // C8: the relation's name creates (64; '' asks for a generated one), its tables and fields are looked up (1024)
    const long = 'x'.repeat(1024);
    expect(relation({ ...r, name: '', parentTable: long, parentFields: [long], childTable: long, childFields: [long] }).parentTable).toBe(long);
    for (const bad of [{ ...r, name: 'x'.repeat(65) }, { ...r, parentTable: 'x'.repeat(1025) }, { ...r, childFields: ['x'.repeat(1025)] }]) {
      expect(() => relation(bad)).toThrow(INVALID);
    }
    expect(() => relationsLayout({ tables: { ['x'.repeat(1025)]: { x: 1, y: 2 } } })).toThrow(INVALID);
    expect(relationsLayout({ tables: { A: { x: 1, y: -2.5 } } })).toEqual({ tables: { A: { x: 1, y: -2.5 } } });
    for (const bad of [null, {}, { tables: [] }, { tables: { A: { x: 1 } } }, { tables: { A: { x: NaN, y: 0 } } }, { tables: { A: null } },
      JSON.parse('{"tables":{"__proto__":{"x":1}}}'), { tables: Object.assign(Object.create(null), { A: { x: 1, y: 2 } }) }]) {
      expect(() => relationsLayout(bad)).toThrow(INVALID);
    }
    // a table may be named like an Object.prototype member: as IPC delivers it, an own key (never the prototype)
    const named = relationsLayout(JSON.parse('{"tables":{"__proto__":{"x":1,"y":2},"constructor":{"x":3,"y":4},"prototype":{"x":5,"y":6}}}'));
    expect(Object.getPrototypeOf(named.tables)).toBeNull();
    expect(Object.keys(named.tables)).toEqual(['__proto__', 'constructor', 'prototype']);
    expect(Object.getOwnPropertyDescriptor(named.tables, '__proto__')?.value).toEqual({ x: 1, y: 2 });
  });

  it('navOptionsArg takes a plain object only', () => {
    expect(navOptionsArg({ category: 'type' })).toEqual({ category: 'type' });
    for (const v of [null, 'x', 3, [], undefined]) expect(() => navOptionsArg(v)).toThrow('bc:invalidArgument');
  });

  it('settingValue takes the O2 keys with their exact type', () => {
    expect(settingValue('moveAfterEnter', 'nextRecord')).toEqual(['moveAfterEnter', 'nextRecord']);
    for (const [k, v] of [['moveAfterEnter', 'next'], ['datasheetFontSize', 0], ['findReplaceDefault', 'quick'], ['cursorStopsAtEnds', 1], ['datasheetFontWeight', 450], ['columnWidth', 299]])
      expect(() => settingValue(k, v)).toThrow('bc:invalidArgument');
  });
  it('startup options: the five O2 keys', () => {
    expect(() => startupOptions({ ...DEFAULT_STARTUP, defaultZoom: 24 })).toThrow('bc:invalidArgument');
    expect(() => startupOptions({ ...DEFAULT_STARTUP, filterListMax: -1 })).toThrow('bc:invalidArgument');
    expect(() => startupOptions({ ...DEFAULT_STARTUP, filterListMax: 1000.5 })).toThrow('bc:invalidArgument');
    expect(() => startupOptions({ ...DEFAULT_STARTUP, checkTruncatedNumbers: 'yes' })).toThrow('bc:invalidArgument');
    const { fourDigitYear: _f, ...missing } = DEFAULT_STARTUP;
    expect(() => startupOptions(missing)).toThrow('bc:invalidArgument');
    expect(startupOptions({ ...DEFAULT_STARTUP, filterListMax: 32766, fourDigitYear: true })).toMatchObject({ filterListMax: 32766, fourDigitYear: true });
  });

  it('startupOptions is strict', () => {
    expect(startupOptions({ ...DEFAULT_STARTUP, startupForm: 'FMenu' })).toEqual({ ...DEFAULT_STARTUP, startupForm: 'FMenu' });
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
    const full = {
      appTitle: 'Gestion des ventes', appIcon: png, startupForm: 'FMenu', showNavPane: false, ribbon: 'simplified', runMode: true,
      statusBar: false, documentTabs: false, overlappingWindows: true, specialKeys: false, compactOnClose: true, datasheetDesign: false, fullMenus: false, shortcutMenus: false, iconForForms: true, frontEnd: true, dataFile: true,
      fourDigitYear: true, checkTruncatedNumbers: false, filterListIndexed: false, filterListNonIndexed: false, filterListMax: 0,
      trackNameAutoCorrect: false, performNameAutoCorrect: false, logNameAutoCorrect: true,
      defaultZoom: 150, zoomDisabled: true, layoutView: false, filterListOdbc: true,
    };
    expect(startupOptions(full)).toEqual(full);
    expect(startupOptions({ ...DEFAULT_STARTUP, appTitle: 'é'.repeat(255) }).appTitle).toHaveLength(255);
    const { runMode: _runMode, ...missing } = DEFAULT_STARTUP;
    const { fullMenus: _fullMenus, ...thirteen } = DEFAULT_STARTUP;   // a base option missing: the twenty-one keys are all required
    const gif = btoa('GIF89a\u0001\u0000\u0001\u0000');
    // the eight switches added by O1: a boolean each, 'false' (a string) is not one
    const notBoolean = (['statusBar', 'documentTabs', 'specialKeys', 'compactOnClose', 'datasheetDesign', 'fullMenus', 'shortcutMenus', 'iconForForms'] as const)
      .flatMap((k) => [{ ...DEFAULT_STARTUP, [k]: 'false' }, { ...DEFAULT_STARTUP, [k]: 0 }, { ...DEFAULT_STARTUP, [k]: null }]);
    // the __proto__ key must be the only reason: the same fourteen keys without it are taken
    const fourteen = JSON.stringify(DEFAULT_STARTUP);
    expect(startupOptions(JSON.parse(fourteen))).toEqual(DEFAULT_STARTUP);
    for (const v of [
      ...notBoolean, thirteen,
      { ...DEFAULT_STARTUP, ribbon: 'custom' }, { ...DEFAULT_STARTUP, appTitle: 'a\u202Eb' }, { ...DEFAULT_STARTUP, runMode: 1 }, null, [], 'x',
      { ...DEFAULT_STARTUP, showNavPane: 'true' }, { ...DEFAULT_STARTUP, appTitle: 5 }, { ...DEFAULT_STARTUP, appTitle: ' x' }, { ...DEFAULT_STARTUP, appTitle: 'x\n' },
      { ...DEFAULT_STARTUP, appTitle: 'é'.repeat(256) }, { ...DEFAULT_STARTUP, appTitle: 'x'.repeat(1_000_000) },
      { ...DEFAULT_STARTUP, appIcon: 'AAAA' }, { ...DEFAULT_STARTUP, appIcon: gif }, { ...DEFAULT_STARTUP, appIcon: 3 },
      { ...DEFAULT_STARTUP, startupForm: 'a.b' }, { ...DEFAULT_STARTUP, startupForm: ' x' }, { ...DEFAULT_STARTUP, startupForm: 3 },
      missing, { ...DEFAULT_STARTUP, v: 2 },
      JSON.parse(`{"__proto__":{},${fourteen.slice(1)}`),
    ]) expect(() => startupOptions(v)).toThrow(INVALID);
  });

  it('iconBytes takes a small PNG or null', () => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    expect(iconBytes(null)).toBeNull(); expect(iconBytes(png)).toEqual(png);
    const edge = new Uint8Array(1024 * 1024); edge.set(png); // exactly 1 MiB: still taken
    expect(iconBytes(edge)).toBe(edge);
    for (const v of [new Uint8Array(2 * 1024 * 1024), new Uint8Array(1024 * 1024 + 1).fill(0x89), 'iVBOR', undefined, [137, 80, 78, 71], new Uint8Array(0), new Uint8Array(png.length).fill(1),
      new TextEncoder().encode('GIF89a......'), png.slice(0, 7), Uint8Array.from(png, (b, i) => (i === 12 ? 0x58 : b)) /* no IHDR */, new Uint16Array(png.buffer.slice(0, 8)), { 0: 137 }]) expect(() => iconBytes(v)).toThrow(INVALID);
  });

  it('base paths: absolute and .basecraft only', () => {
    expect(basePath(abs)).toBe(abs);
    expect(basePath(abs.toUpperCase().replace('.BASECRAFT', '.BaseCraft'))).toBeTruthy();
    expect(() => basePath('x.basecraft')).toThrow(INVALID);
    expect(() => basePath(abs.replace('.basecraft', '.txt'))).toThrow(INVALID);
    expect(() => basePath(undefined)).toThrow(INVALID);
  });

  it('cell values', () => {
    const ok = { Nom: 'a', Âge: 3, Actif: true, Email: null };
    expect(cells(ok)).toBe(ok);
    for (const v of [null, [], 'x', { a: {} }, { a: [1] }, { a: NaN }, { a: Infinity }, { a: undefined }, new Map()]) {
      expect(() => cells(v)).toThrow(INVALID);
    }
    // an own "__proto__" key (as JSON or structured clone produce) stays plain data
    const own = cells(JSON.parse('{"__proto__": "x"}'));
    expect(Object.getPrototypeOf(own)).toBe(Object.prototype);
    expect(Object.keys(own)).toEqual(['__proto__']);
    expect(() => cells(JSON.parse('{"__proto__": {"polluted": 1}}'))).toThrow(INVALID);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('page requests', () => {
    expect(pageRequest({ offset: 0, limit: 10 })).toEqual({ offset: 0, limit: 10 });
    expect(pageRequest({ offset: 5, limit: 1, sort: { field: 'Nom', dir: 'desc' }, extra: 1 })).toEqual({ offset: 5, limit: 1, sort: { field: 'Nom', dir: 'desc' } });
    for (const v of [null, { offset: -1, limit: 1 }, { offset: 0 }, { offset: 0, limit: 1.5 }, { offset: 0, limit: 1, sort: { field: 'Nom', dir: 'up' } }, { offset: 0, limit: 1, sort: 'Nom' }]) {
      expect(() => pageRequest(v)).toThrow(INVALID);
    }
  });

  it('filters: 0 to 20 {field, criteria ≤ 65 536}, in page requests and alone (count)', () => {
    const filter = [{ field: 'Ville', criteria: '"Lyon"' }];
    expect(pageRequest({ offset: 0, limit: 1, filter: [{ ...filter[0], extra: 1 }] })).toEqual({ offset: 0, limit: 1, filter });
    expect(pageRequest({ offset: 0, limit: 1, filter: [] })).toEqual({ offset: 0, limit: 1, filter: [] });
    expect(fieldFilters(undefined)).toBeUndefined();
    expect(fieldFilters(filter)).toEqual(filter);
    expect(fieldFilters(Array(20).fill(filter[0]))).toHaveLength(20);
    expect(fieldFilters([{ field: 'x', criteria: 'a'.repeat(65_536) }])).toHaveLength(1);
    expect(fieldFilters([{ field: 'x'.repeat(1024), criteria: '1' }])).toHaveLength(1); // C8: a looked-up field name
    for (const v of [null, 'x', {}, Array(21).fill(filter[0]), [{ field: 'x' }], [{ field: 1, criteria: '1' }], [{ field: 'x', criteria: 'a'.repeat(65_537) }], [{ field: 'x'.repeat(1025), criteria: '1' }], [null], new Array(1)]) {
      expect(() => fieldFilters(v)).toThrow(INVALID);
      expect(() => pageRequest({ offset: 0, limit: 1, filter: v ?? 0 })).toThrow(INVALID);
    }
  });

  it('save requests', () => {
    const req = { originalName: null, design: clients, mapping: [{ name: 'Nom', sourceName: null }], allowDataLoss: false };
    expect(saveRequest(req)).toBe(req);
    expect(saveRequest({ ...req, originalName: 'Clients', design: { ...clients, description: 'd', extra: { k: 1 } } })).toBeTruthy();
    expect(saveRequest({ ...req, acceptExistingViolations: true })).toBeTruthy();
    const bads = [
      null,
      { ...req, originalName: 1 },
      { ...req, allowDataLoss: 'no' },
      { ...req, acceptExistingViolations: 1 },
      { ...req, design: { ...clients, name: 1 } },
      { ...req, design: { ...clients, description: 1 } },
      { ...req, design: { ...clients, extra: [] } },
      { ...req, design: { ...clients, fields: [{ name: 'a', props: null }] } },
      { ...req, design: { ...clients, fields: [, clients.fields[0]] } }, // sparse
      { ...req, mapping: [{ name: 'a', sourceName: 1 }] },
      { ...req, mapping: {} },
    ];
    for (const v of bads) expect(() => saveRequest(v)).toThrow(INVALID);
  });
});

describe('file errors for the renderer', () => {
  it('BaseFileError keeps its code; anything else is cannotOpen', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(bcError(new BaseFileError('notBasecraft')).message).toBe('bc:notBasecraft');
    expect(bcError(Object.assign(new Error('boom'), { code: 'EIO' })).message).toBe('bc:cannotOpen');
    // shell-05, db-tools-04: the cause the user can act on, with the file's path
    expect(bcError(Object.assign(new Error('no such file'), { code: 'ENOENT' }), 'C:\a\b.basecraft').message).toBe('bc:fileMissing|C:\a\b.basecraft');
    expect(bcError(Object.assign(new Error('busy'), { code: 'EBUSY' }), '/x/b.basecraft').message).toBe('bc:fileInUse|/x/b.basecraft');
    expect(bcError(Object.assign(new Error('denied'), { code: 'EACCES' }), '/x/b.basecraft').message).toBe('bc:fileDenied|/x/b.basecraft');
    expect(bcError(Object.assign(new Error('malformed'), { errcode: 11 }), '/x/b.basecraft').message).toBe('bc:damaged|/x/b.basecraft');
    expect(bcError(new BaseFileError('fileMissing', undefined, '/y/c.basecraft')).message).toBe('bc:fileMissing|/y/c.basecraft');
    expect(bcError(new Error('bc:busy')).message).toBe('bc:busy'); // C3: a busy file, a data file in use, keep their code
    expect(bcError(new Error('bc:dataFileInUse||paul (PC-2)')).message).toBe('bc:dataFileInUse||paul (PC-2)');
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});

describe('import arguments', () => {
  const spec = defaultSpec(localeInfo('fr-FR'));
  it('path: absolute existing file only', () => {
    const chosen = new Set([__filename, __dirname, __filename + '.missing']);
    expect(importPath(__filename, chosen)).toBe(__filename);
    // only what the main-side open dialog returned: any other existing file is refused
    for (const v of [join(__dirname, 'ipc.ts'), 'relative.csv', __dirname, __filename + '.missing', 1]) expect(() => importPath(v, chosen)).toThrow(INVALID);
    expect(() => importPath(__filename, chosen, 10)).toThrow('bc:fileTooLarge'); // a ceiling, when one is given
  });
  it('linkPath accepts only a picked path', () => { // C1: an existing file the link dialog returned, any size
    expect(() => linkPath('/etc/x', new Set())).toThrow(INVALID);
    const chosen = new Set([__filename, __dirname, 'relative.db']);
    expect(linkPath(__filename, chosen)).toBe(__filename);
    for (const v of [join(__dirname, 'ipc.ts'), 'relative.db', __dirname, 1]) expect(() => linkPath(v, chosen)).toThrow(INVALID);
  });
  it('splitPath accepts only a picked path, not there yet', () => { // C3 R13: a path the split's save dialog returned
    const target = join(__dirname, 'Ventes_donnees.basecraft');
    expect(() => splitPath(target, new Set())).toThrow(INVALID);
    expect(splitPath(target, new Set([target]))).toBe(target);
    expect(() => splitPath('relative.basecraft', new Set(['relative.basecraft']))).toThrow(INVALID);
    expect(() => splitPath(1, new Set([target]))).toThrow(INVALID);
  });
  it('resourceNamesArg: at most 100 names', () => {
    expect(resourceNamesArg(Array.from({ length: 100 }, (_, i) => `n${i}`))).toHaveLength(100);
    expect(() => resourceNamesArg(Array.from({ length: 101 }, (_, i) => `n${i}`))).toThrow('bc:invalidArgument');
  });
  it('nameList: 1 to 1000 names', () => {
    expect(nameList(['Clients', 'x'.repeat(1024)])).toEqual(['Clients', 'x'.repeat(1024)]);
    for (const v of [[], 'Clients', [1], ['x'.repeat(1025)], Array(1001).fill('a'), [, 'a']]) expect(() => nameList(v)).toThrow(INVALID);
    expect(nameList([], 0)).toEqual([]); // the Access import may name no table
  });
  it('unlockPath: an absolute path of at most 32 767 UTF-16 units (C2 R7)', () => {
    expect(unlockPath(__filename)).toBe(__filename);
    const long = join(__dirname, 'x'.repeat(32767 - __dirname.length - 1));
    expect(unlockPath(long)).toBe(long);
    for (const v of [long + 'x', 'relative.accdb', '', 1, null, undefined, [__filename]]) expect(() => unlockPath(v)).toThrow(INVALID);
  });

  it('accessPassword: 1 to 256 UTF-16 units (C2 R7)', () => {
    expect(accessPassword('Recette-C2!')).toBe('Recette-C2!');
    expect(accessPassword('é'.repeat(256))).toBe('é'.repeat(256));
    for (const v of ['', 'x'.repeat(257), 1, null, undefined, ['x']]) expect(() => accessPassword(v)).toThrow(INVALID);
  });
  it('serverKey: 1 to 1024 characters starting with <scheme>:// ; loginUser: 1 to 256 (C4 R10)', () => {
    expect(serverKey('postgresql://db:5432/ventes')).toBe('postgresql://db:5432/ventes');
    expect(serverKey('postgresql://' + 'x'.repeat(1011))).toHaveLength(1024);
    for (const v of ['', 'db:5432/ventes', 'Postgresql://x', '1x://y', 'postgresql://' + 'x'.repeat(1012), 1, null, undefined]) expect(() => serverKey(v)).toThrow(INVALID);
    expect(loginUser('ana')).toBe('ana');
    expect(loginUser('é'.repeat(256))).toBe('é'.repeat(256));
    for (const v of ['', 'x'.repeat(257), 1, null, undefined, ['x']]) expect(() => loginUser(v)).toThrow(INVALID);
  });
  it('migrateRequest: a kind, its params as the connector reads them, a schema of 1 to 128 characters (C7 R1)', () => {
    const params = { host: 'db.example', database: 'v', user: 'ana', password: 'x' };
    expect(migrateRequest({ kind: 'postgresql', params, schema: 'public' }))
      .toEqual({ kind: 'postgresql', params: { host: 'db.example', port: 5432, database: 'v', user: 'ana', tls: 'verify-full', timeout: 60 }, schema: 'public' });
    expect(migrateRequest({ kind: 'sqlserver', params, schema: 'é'.repeat(128) }).schema).toBe('é'.repeat(128));
    for (const v of [null, [], 'x', { kind: 'oracle', params, schema: 'p' }, { kind: 'postgresql', params: {}, schema: 'p' }, { kind: 'postgresql', params, schema: '' },
      { kind: 'postgresql', params, schema: 'x'.repeat(129) }, { kind: 'postgresql', params, schema: 1 }, { kind: 'postgresql', params, schema: 'p', extra: 1 }])
      expect(() => migrateRequest(v)).toThrow(INVALID);
  });
  it('odbcRequest: exactly one of a DSN and a connection string, bounded, no NUL, no other key (C4)', () => {
    const ok = { dsn: 'Sales', connection: '', user: 'u', password: 'p' };
    expect(odbcRequest(ok)).toEqual(ok);
    expect(odbcRequest({ ...ok, dsn: '', connection: 'Driver={X};Database=d' }).connection).toBe('Driver={X};Database=d');
    for (const v of [null, [], 'x', { ...ok, dsn: '' }, { ...ok, connection: 'x' }, { ...ok, dsn: '', connection: '  ' }, { ...ok, user: 1 }, { ...ok, extra: 1 },
      { ...ok, dsn: 'a b' }, { ...ok, password: 'x'.repeat(1025) }, { dsn: 'Sales', connection: '', user: 'u' }])
      expect(() => odbcRequest(v)).toThrow(INVALID);
  });
  it('serverKind: a kind with a connector; serverParams: the connector reads them, a password dropped (C4 Task 12)', () => {
    expect(serverKind('postgresql')).toBe('postgresql');
    expect(serverKind('sqlserver')).toBe('sqlserver'); // C5 Task 4
    for (const v of ['sqlite', 'oracle', '', null, 1]) expect(() => serverKind(v)).toThrow(INVALID);
    expect(serverParams('sqlserver', { host: 'SRV', instance: 'SQLEXPRESS', database: 'v', user: 'ana', password: 'x' }))
      .toEqual({ host: 'srv', instance: 'SQLEXPRESS', port: 1433, database: 'v', user: 'ana', tls: 'verify-full', timeout: 60 });
    expect(serverParams('postgresql', { host: 'DB', database: 'v', user: 'ana', password: 'x' }))
      .toEqual({ host: 'db', port: 5432, database: 'v', user: 'ana', tls: 'verify-full', timeout: 60 });
    for (const v of [null, {}, { host: 'db', database: 'v', user: 'ana', port: 0 }, { host: 'db/x', database: 'v', user: 'ana' }]) expect(() => serverParams('postgresql', v)).toThrow(INVALID);
  });
  it('linkKindOrUndefined: none or a source kind (C2 R10)', () => {
    expect(linkKindOrUndefined(undefined)).toBeUndefined();
    for (const k of ['basecraft', 'sqlite', 'access']) expect(linkKindOrUndefined(k)).toBe(k);
    for (const v of ['mdb', null, 1]) expect(() => linkKindOrUndefined(v)).toThrow(INVALID);
  });
  it('spec: validated, unknown keys dropped', () => {
    expect(importSpecOrNull(null)).toBeNull();
    expect(importSpec({ ...spec, x: 1 })).toEqual(spec);
    expect(() => importSpec({ ...spec, delimiter: '' })).toThrow(INVALID);
  });
  it('plan: new table or append with mapping', () => {
    expect(importPlan({ spec, target: { kind: 'new', table: 'T', primaryKey: { kind: 'auto', x: 1 } } }))
      .toEqual({ spec, target: { kind: 'new', table: 'T', primaryKey: { kind: 'auto' } } });
    expect(importPlan({ spec, target: { kind: 'new', table: 'T', primaryKey: { kind: 'field', field: 'A' } } }).target)
      .toEqual({ kind: 'new', table: 'T', primaryKey: { kind: 'field', field: 'A' } });
    expect(importPlan({ spec, target: { kind: 'append', table: 'T', mapping: ['A', null] } }).target).toEqual({ kind: 'append', table: 'T', mapping: ['A', null] });
    for (const target of [
      { kind: 'new', table: 'T', primaryKey: { kind: 'field' } }, { kind: 'new', table: 1, primaryKey: { kind: 'auto' } },
      { kind: 'append', table: 'T', mapping: [1] }, { kind: 'append', table: 'T' }, { kind: 'link', table: 'T' },
    ]) expect(() => importPlan({ spec, target })).toThrow(INVALID);
    expect(() => importPlan({ spec: {}, target: { kind: 'new', table: 'T', primaryKey: { kind: 'auto' } } })).toThrow(INVALID);
  });
});

describe('action queries (A3)', () => {
  it('query ref, parameters, options', () => {
    expect(queryRef({ kind: 'sql', sql: 'DELETE * FROM T' })).toEqual({ kind: 'sql', sql: 'DELETE * FROM T' });
    expect(() => queryRef({ kind: 'table', name: 'T' })).toThrow(INVALID);
    expect(queryParams({ V: 'x' })).toEqual({ V: 'x' });
    expect(() => queryParams(Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`p${i}`, 1])))).toThrow(INVALID);
    expect(runActionOptions({ skipFailures: true, replaceTable: false, x: 1 })).toEqual({ skipFailures: true, replaceTable: false });
    expect(() => runActionOptions({ skipFailures: 1, replaceTable: false })).toThrow(INVALID);
  });
});

describe('record sources through a join (B4)', () => {
  const q = { kind: 'sql', sql: 'SELECT 1' };
  it('a row reference is a rowid or a connector token', () => {
    expect(rowRef(7)).toBe(7); expect(rowRef('[["7"],"731"]')).toBe('[["7"],"731"]');
    for (const bad of [-1, 1.5, NaN, '', 'x'.repeat(4097), null, {}]) expect(() => rowRef(bad)).toThrow('bc:invalidArgument');
    expect(rowRefs([1, 'a'])).toEqual([1, 'a']);
    expect(() => rowRefs([1, ''])).toThrow('bc:invalidArgument');
    expect(rowRefs([])).toEqual([]);
    for (const bad of [[1, -2], [1, 2 ** 53], [1, , 3] /* sparse */, '1,2']) expect(() => rowRefs(bad)).toThrow('bc:invalidArgument');
  });
  it('sourceSaveRequest: a query ref, a null or non-negative safe-integer rowid (as rows.update), cells', () => {
    expect(sourceSaveRequest(q, { rowid: 3, values: { Nom: 'x' } })).toEqual([q, { rowid: 3, values: { Nom: 'x' } }]);
    expect(sourceSaveRequest({ kind: 'query', name: 'Q' }, { rowid: null, values: {} })).toEqual([{ kind: 'query', name: 'Q' }, { rowid: null, values: {} }]);
    expect(() => sourceSaveRequest({ kind: 'table', name: 'T' }, { rowid: 1, values: {} })).toThrow(INVALID);
    for (const rowid of [1.5, undefined, 2 ** 53, -1]) expect(() => sourceSaveRequest(q, { rowid, values: {} })).toThrow(INVALID);
    for (const values of [['x'], { a: {} }, null]) expect(() => sourceSaveRequest(q, { rowid: 1, values })).toThrow(INVALID);
    expect(() => sourceSaveRequest(q, null)).toThrow(INVALID);
    expect(sourceSaveRequest(q, { rowid: 3, values: { Nom: 'x' }, expected: { Nom: 'y', N: 1.5, V: null } }))
      .toEqual([q, { rowid: 3, values: { Nom: 'x' }, expected: { Nom: 'y', N: 1.5, V: null } }]);
    expect(() => sourceSaveRequest(q, { rowid: 3, values: {}, expected: { a: true } })).toThrow(INVALID);
  });
  it('expectedValues (C3 R8): undefined, or a plain object of at most 1000 lookup names to SqlValue', () => {
    expect(expectedValues(undefined)).toBeUndefined();
    expect(expectedValues({ 'N°': 3, Nom: 'Durand', Ville: null })).toEqual({ 'N°': 3, Nom: 'Durand', Ville: null });
    expect(expectedValues(Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`f${i}`, i])))).toHaveProperty('f999', 999);
    for (const v of [null, [], 'x', Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`f${i}`, i])), { a: true }, { a: NaN }, { a: Infinity },
      { a: {} }, { a: undefined }, { a: new Uint16Array(1) }, { a: new Uint8Array(MAX_EXPECTED_BYTES + 1) },
      { a: new Uint8Array(MAX_EXPECTED_BYTES / 2), b: new Uint8Array(MAX_EXPECTED_BYTES / 2 + 1) }, { ['x'.repeat(1025)]: 1 }, Object.create({ a: 1 })])
      expect(() => expectedValues(v)).toThrow(INVALID);
  });
  it('expectedValues: a BLOB as readRows returns it (a linked SQLite table), at most MAX_EXPECTED_BYTES in all', () => {
    const blob = new Uint8Array([1, 2, 3]);
    expect(expectedValues({ id: 1, b: blob })).toEqual({ id: 1, b: blob });
    expect(MAX_EXPECTED_BYTES).toBe(10 * 1024 * 1024);
    expect(expectedValues({ a: new Uint8Array(MAX_EXPECTED_BYTES / 2), b: new Uint8Array(MAX_EXPECTED_BYTES / 2) })).toHaveProperty('b');
  });
  it('hyperlinkUrl (D3): http, https and mailto only', () => {
    expect(hyperlinkUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(hyperlinkUrl('mailto:ana@example.com')).toBe('mailto:ana@example.com');
    for (const v of ['file:///C:/Windows/notepad.exe', 'javascript:alert(1)', 'ms-msdt:/id x', 'smb://host/share', 'C:\\Windows\\notepad.exe', 'example.com', '', null, undefined, 3, ['https://a.com']]) {
      expect(() => hyperlinkUrl(v), String(v)).toThrow(INVALID);
    }
  });
  it('clipboardText (C3 R9): a string of at most 10 MB', () => {
    expect(clipboardText('Ville\r\nLille')).toBe('Ville\r\nLille');
    expect(clipboardText('x'.repeat(10 * 1024 * 1024))).toHaveLength(10 * 1024 * 1024);
    for (const v of [null, undefined, 3, ['x'], 'x'.repeat(10 * 1024 * 1024 + 1)]) expect(() => clipboardText(v)).toThrow(INVALID);
  });
  it('autoLookupRequest: a query ref, cells', () => {
    expect(autoLookupRequest(q, { Client: '2' })).toEqual([q, { Client: '2' }]);
    expect(() => autoLookupRequest({ kind: 'table', name: 'T' }, {})).toThrow(INVALID);
    expect(() => autoLookupRequest(q, ['2'])).toThrow(INVALID);
  });

  it('settingValue accepts the listed keys only, with their exact type', () => {
    expect(settingValue('recentCount', 25)).toEqual(['recentCount', 25]);
    expect(settingValue('defaultFolder', '')).toEqual(['defaultFolder', '']);
    expect(settingValue('confirmActionQueries', false)).toEqual(['confirmActionQueries', false]);
    expect(settingValue('recentFiles', ['a'])).toEqual(['recentFiles', ['a']]); // shell-05 Remove from list (the handler lets it lose entries only)
    for (const [k, v] of [['recentCount', 51], ['openLast', 1], ['defaultFolder', 'relative'], ['locale', 'fr'], ['recentFiles', 'x'], ['recentFiles', [3]], ['__proto__', true], [3, true]])
      expect(() => settingValue(k, v)).toThrow(INVALID);
  });

describe('startup options, C3', () => {
  it('take the keys', () => {
    expect(startupOptions({ ...DEFAULT_STARTUP, frontEnd: false, dataFile: true }).dataFile).toBe(true);
    const { dataFile: _, ...fifteen } = { ...DEFAULT_STARTUP, frontEnd: false, dataFile: true };
    expect(() => startupOptions(fifteen)).toThrow('bc:invalidArgument');
  });
});
});

describe('settingValue (O3)', () => {
  it('takes the O3 keys with their exact type', () => {
    expect(settingValue('autoIndex', null)).toEqual(['autoIndex', null]);
    for (const [k, v] of [['defaultFieldType', 'autoNumber'], ['defaultTextSize', 0], ['queryFontName', 'a{b'], ['selectionBehavior', 'fully'], ['printMarginLeft', 5671]])
      expect(() => settingValue(k, v)).toThrow('bc:invalidArgument');
  });
});

describe('startup options, O4', () => {
  it('take the twenty-four keys, a boolean each', () => {
    expect(startupOptions({ ...DEFAULT_STARTUP, logNameAutoCorrect: true }).logNameAutoCorrect).toBe(true);
    for (const k of ['trackNameAutoCorrect', 'performNameAutoCorrect', 'logNameAutoCorrect'] as const) {
      const { [k]: _, ...missing } = DEFAULT_STARTUP;
      expect(() => startupOptions(missing)).toThrow('bc:invalidArgument');
      expect(() => startupOptions({ ...DEFAULT_STARTUP, [k]: 'true' })).toThrow('bc:invalidArgument');
    }
    expect(() => settingValue('propertyUpdateOptions', 'true')).toThrow('bc:invalidArgument');
    expect(settingValue('propertyUpdateOptions', false)).toEqual(['propertyUpdateOptions', false]);
  });
});

describe('nameChanges (O4)', () => {
  it('takes object and field renames, refuses a non-array, an unknown kind, a non-string name, more than 255 renames', () => {
    const ok = [{ k: 'object', kind: 'table', from: 'Clients', to: 'Clientèle' }, { k: 'fields', table: 'Clientèle', renames: [{ from: 'Nom', to: 'NomClient' }] }];
    expect(nameChanges(ok)).toEqual(ok);
    expect(nameChanges([])).toEqual([]);
    for (const v of [null, 'x', { 0: ok[0] }, [{ k: 'object', kind: 'module2', from: 'A', to: 'B' }], [{ k: 'object', kind: 'form', from: 1, to: 'B' }],
      [{ k: 'other', kind: 'form', from: 'A', to: 'B' }], [{ k: 'fields', table: 'T', renames: [{ from: 'A', to: null }] }], [{ k: 'fields', table: 7, renames: [] }],
      [{ k: 'object', kind: 'form', from: 'A', to: 'B'.repeat(65) }], [{ k: 'fields', table: 'T', renames: 'A' }],
      [{ k: 'fields', table: 'T', renames: Array.from({ length: 256 }, (_, i) => ({ from: `A${i}`, to: `B${i}` })) }],
      Array.from({ length: 256 }, (_, i) => ({ k: 'object', kind: 'form', from: `A${i}`, to: `B${i}` }))]) {
      expect(() => nameChanges(v)).toThrow('bc:invalidArgument');
    }
  });
});

describe('propertyTargetsArg (O4)', () => {
  it('takes form/report items of Format or DecimalPlaces with string values, refuses the rest', () => {
    const ok = [{ kind: 'form', name: 'F', control: 'M', prop: 'Format', value: 'Euro' }, { kind: 'report', name: 'R', control: 'M', prop: 'DecimalPlaces', value: '2' }];
    expect(propertyTargetsArg(ok)).toEqual(ok);
    for (const v of [null, {}, [{ ...ok[0], kind: 'macro' }], [{ ...ok[0], prop: 'Caption' }], [{ ...ok[0], value: 2 }], [{ ...ok[0], control: 1 }], ['x'],
      Array.from({ length: 5001 }, () => ok[0])]) expect(() => propertyTargetsArg(v)).toThrow('bc:invalidArgument');
  });
  it("DecimalPlaces only takes the control's values: auto or 0–15 (final Minor 5)", () => {
    const dp = (value: string) => [{ kind: 'form', name: 'F', control: 'M', prop: 'DecimalPlaces', value }];
    for (const v of ['auto', '0', '15']) expect(propertyTargetsArg(dp(v))).toEqual(dp(v));
    for (const v of ['16', '-1', '2.5', 'Auto ', '', 'x'.repeat(200)]) expect(() => propertyTargetsArg(dp(v))).toThrow('bc:invalidArgument');
  });
});

describe('resourceNameArg / pictureDataUrlArg', () => {
  it('a name: 1..255 characters, no control character', () => {
    expect(resourceNameArg('logo')).toBe('logo');
    for (const v of ['', ' x', '', 'a'.repeat(256), 5, null]) expect(() => resourceNameArg(v)).toThrow('bc:invalidName');
  });
  it('a picture: valid data URL kept, bad refused, over-long refused without decoding', () => {
    const ok = 'data:image/png;base64,iVBORw==';
    expect(pictureDataUrlArg(ok)).toBe(ok);
    for (const v of ['data:image/svg+xml;base64,PHN2Zy8+', 'x', 5]) expect(() => pictureDataUrlArg(v)).toThrow('bc:invalidPicture');
    expect(() => pictureDataUrlArg('data:image/png;base64,' + 'A'.repeat(1_500_000))).toThrow('bc:pictureTooLarge');
  });
});

describe('themeArg', () => {
  it('accepts a theme, refuses anything else with bc:invalidTheme', () => {
    expect(themeArg(BUILTIN_THEMES[2])).toEqual(BUILTIN_THEMES[2]);
    for (const v of [{}, null, 'x', { ...BUILTIN_THEMES[0], fonts: 1 }]) expect(() => themeArg(v)).toThrow('bc:invalidTheme');
  });
});

describe('chartDataRequest', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const good = (): any => ({ spec: { type: 'line', source: null, axis: ['A'], dateGroup: 'none', legend: '', values: [{ field: 'V', agg: 'sum' }] }, source: { kind: 'table', name: 'T' } });
  it('accepts a valid request and a link', () => {
    expect(chartDataRequest(good()).spec.values).toEqual([{ field: 'V', agg: 'sum' }]);
    const r = good(); r.link = { fields: ['A'], values: ['x'] };
    expect(chartDataRequest(r).link).toEqual({ fields: ['A'], values: ['x'] });
  });
  it.each([
    ['9 axis fields', (r: any) => { r.spec.axis = Array(9).fill('A'); }],
    ['17 values', (r: any) => { r.spec.values = Array(17).fill({ field: 'V', agg: 'sum' }); }],
    ['non-string field', (r: any) => { r.spec.axis = [1]; }],
    ['256-character name', (r: any) => { r.spec.axis = ['a'.repeat(256)]; }],
    ['unknown agg', (r: any) => { r.spec.values = [{ field: 'V', agg: 'median' }]; }],
    ['unknown type', (r: any) => { r.spec.type = 'weird'; }],
    ['link length mismatch', (r: any) => { r.link = { fields: ['A', 'B'], values: ['x'] }; }],
    ['link object value', (r: any) => { r.link = { fields: ['A'], values: [{}] }; }],
    ['no source', (r: any) => { delete r.source; }],
    ['4097-character link value', (r: any) => { r.link = { fields: ['A'], values: ['x'.repeat(4097)] }; }],
    ['params not an object', (r: any) => { r.params = 'x'; }],
    ['101 params', (r: any) => { r.params = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`p${i}`, 1])); }],
    ['nested param value', (r: any) => { r.params = { a: { b: 1 } }; }],
  ])('rejects %s', (_n, f) => { const r = good(); f(r); expect(() => chartDataRequest(r)).toThrow('bc:invalidArgument'); });
  it('accepts a 4096-character link value', () => {
    const r = good(); r.link = { fields: ['A'], values: ['x'.repeat(4096)] };
    expect(chartDataRequest(r).link?.values[0]).toHaveLength(4096);
  });
  it('a __proto__ params key (from JSON) is rejected or harmless', () => {
    const r = good(); r.params = JSON.parse('{"__proto__": 1, "a": 2}');
    let out: ChartDataRequest | null = null;
    try { out = chartDataRequest(r); } catch (e) { expect(String(e)).toContain('bc:invalidArgument'); }
    if (out) expect(({} as Record<string, unknown>).a).toBeUndefined();
  });
});

describe('Access import report (E1)', () => {
  it('accessStructure / exportKeepDir: an unknown kind, or a folder pickExport did not give, is refused', () => {
    const chosen = new Set(['/exports/a']);
    expect(accessStructure(undefined, chosen)).toBeUndefined();
    expect(accessStructure({ kind: 'file' }, chosen)).toEqual({ kind: 'file' });
    expect(accessStructure({ kind: 'access', dir: '/elsewhere' }, chosen)).toEqual({ kind: 'access' });
    expect(accessStructure({ kind: 'folder', dir: '/exports/a' }, chosen)).toEqual({ kind: 'folder', dir: '/exports/a' });
    for (const v of [{ kind: 'other' }, { kind: 'folder' }, { kind: 'folder', dir: '/elsewhere' }, { kind: 'folder', dir: 1 }, null, 'access', {}]) expect(() => accessStructure(v, chosen)).toThrow(INVALID);
    expect(exportKeepDir(undefined, chosen)).toBeUndefined();
    expect(exportKeepDir('/exports/a', chosen)).toBe('/exports/a');
    for (const v of ['/elsewhere', 1, null]) expect(() => exportKeepDir(v, chosen)).toThrow(INVALID);
    for (const v of [undefined, true, false]) expect(exportQueries(v)).toBe(v);
    for (const v of ['yes', 1, null, {}]) expect(() => exportQueries(v)).toThrow(INVALID);
    for (const v of [undefined, true, false]) expect(exportDesigns(v)).toBe(v);
    for (const v of ['yes', 1, null, {}]) expect(() => exportDesigns(v)).toThrow(INVALID);
    for (const v of [undefined, true]) expect(exportMacros(v)).toBe(v);
    for (const v of ['x', 1, null, {}]) expect(() => exportMacros(v)).toThrow(INVALID);
    for (const v of [undefined, true, false]) expect(exportRelink(v)).toBe(v);
    for (const v of ['yes', 1, null, {}]) expect(() => exportRelink(v)).toThrow(INVALID);
  });
  it('reportBody: a string of at most 5,000,000 characters', () => {
    expect(reportBody('x'.repeat(5_000_000))).toHaveLength(5_000_000);
    expect(() => reportBody('x'.repeat(5_000_001))).toThrow('bc:invalidArgument');
    expect(() => reportBody(1)).toThrow('bc:invalidArgument');
  });
  it('excelOutputPath: an absolute path ending in .xlsx, any case', () => {
    const dir = process.platform === 'win32' ? 'C:/out/' : '/out/';
    expect(excelOutputPath(`${dir}a.XLSX`)).toBe(`${dir}a.XLSX`);
    expect(excelOutputPath(`${dir}Ventes 2026.xlsx`)).toBeTruthy();
    for (const v of ['a.xlsx', 'out/a.xlsx', `${dir}a.txt`, `${dir}a.xlsx.txt`, `${dir}.xlsx`, dir, '', `${dir}a .xlsx`, `${dir}${'x'.repeat(1100)}.xlsx`, undefined, 3, ['x.xlsx']]) {
      expect(() => excelOutputPath(v), String(v)).toThrow('bc:invalidArgument');
    }
  });
  it('textOutputPath and importReadPath (macros): an absolute path of the right kind of file', () => {
    const dir = process.platform === 'win32' ? 'C:/out/' : '/out/';
    expect(textOutputPath(`${dir}a.CSV`)).toBe(`${dir}a.CSV`);
    for (const v of ['tsv', 'tab', 'txt']) expect(textOutputPath(`${dir}a.${v}`)).toBeTruthy();
    for (const v of ['a.csv', `${dir}a.xlsx`, `${dir}a.csv.exe`, `${dir}.csv`, dir, '', `${dir}a .csv`, `${dir}${'x'.repeat(1100)}.csv`, undefined, 3]) expect(() => textOutputPath(v), String(v)).toThrow('bc:invalidArgument');
    for (const v of ['csv', 'txt', 'tsv', 'tab', 'xlsx', 'XLSM']) expect(importReadPath(`${dir}a.${v}`)).toBeTruthy();
    for (const v of ['a.csv', `${dir}a.exe`, `${dir}a.accdb`, `${dir}.csv`, `${dir}a .csv`, undefined, ['x.csv']]) expect(() => importReadPath(v), String(v)).toThrow('bc:invalidArgument');
  });
  it('bareFileName: no folder', () => {
    expect(bareFileName('Ventes - rapport.txt')).toBe('Ventes - rapport.txt');
    for (const v of ['a/b.txt', 'a\\b.txt', '', 3]) expect(() => bareFileName(v)).toThrow('bc:invalidArgument');
  });
  it('link columns follow the fields list (null, or one string per field)', () => {
    const fields = linkFields([{ name: 'A', type: 'shortText', indexed: 'no', skip: false }, { name: 'B', type: 'shortText', indexed: 'no', skip: false }]);
    expect(linkColumns(null, fields)).toBeNull();
    expect(linkColumns(['x', 'y'], fields)).toEqual(['x', 'y']);
    for (const v of [['x'], ['x', 'y', 'z'], ['x', 1], 'xy', undefined]) expect(() => linkColumns(v, fields)).toThrow(INVALID);
    expect(() => linkColumns(['x', 'y'.repeat(256)], fields)).toThrow(INVALID);
    const many = linkFields(Array.from({ length: 255 }, () => ({ name: 'A', type: 'shortText', indexed: 'no', skip: false })));
    expect(linkColumns(Array.from({ length: 255 }, () => 'c'), many)).toHaveLength(255);
    expect(() => linkColumns(Array.from({ length: 256 }, () => 'c'), many)).toThrow(INVALID);
    expect(() => linkFields([{ name: 'A' }])).toThrow(INVALID);
  });
});

describe('linkPicks (0.9.1)', () => {
  it('takes pairs of names and refuses the rest', () => {
    expect(linkPicks([{ remote: 'Clients', name: 'Clients1' }])).toEqual([{ remote: 'Clients', name: 'Clients1' }]);
    expect(() => linkPicks(['Clients'])).toThrow();
    expect(() => linkPicks([])).toThrow();
    expect(() => linkPicks([{ remote: 'a', name: 'x'.repeat(1025) }])).toThrow();
    expect(() => linkPicks([{ remote: 'a' }])).toThrow();
    expect(() => linkPicks(Array.from({ length: 1001 }, () => ({ remote: 'a', name: 'b' })))).toThrow();
  });
});

describe('a read by key (the values of a multivalued field)', () => {
  const req = (byKey: unknown) => ({ offset: 0, limit: 10, byKey });
  it('keeps field names and keys of the same width, text or number parts', () => {
    expect(sourcePageRequest(req({ fields: ['N', 'K'], keys: [[1, 'a'], [2, null]] })).byKey).toEqual({ fields: ['N', 'K'], keys: [[1, 'a'], [2, null]] });
    expect(sourcePageRequest(req({ fields: ['N'], keys: [] })).byKey).toEqual({ fields: ['N'], keys: [] });
  });
  it('refuses what is no key: no field, too many fields or keys, a key of another width, a part that is no text or number, a sparse list', () => {
    const bad = [{ fields: [], keys: [] }, { fields: Array.from({ length: 9 }, (_, i) => `F${i}`), keys: [] }, { fields: ['N'], keys: Array.from({ length: 1001 }, () => [1]) },
      { fields: ['N'], keys: [[1, 2]] }, { fields: ['N'], keys: [[{}]] }, { fields: ['N'], keys: [[true]] }, { fields: ['N'], keys: [[Number.NaN]] }, { fields: ['N'], keys: [['x'.repeat(4097)]] },
      { fields: ['N'], keys: new Array(3) }, { fields: [5], keys: [] }, 'N', { fields: 'N', keys: [] }];
    for (const b of bad) expect(() => sourcePageRequest(req(b)), JSON.stringify(b).slice(0, 60)).toThrow(INVALID);
  });
});

describe('the datasheet of a query with multivalued columns asks for their keys', () => {
  it('multiKeys is true or absent', () => {
    expect(sourcePageRequest({ offset: 0, limit: 10, multiKeys: true }).multiKeys).toBe(true);
    expect(sourcePageRequest({ offset: 0, limit: 10 }).multiKeys).toBeUndefined();
    for (const x of [false, 1, 'yes', null]) expect(() => sourcePageRequest({ offset: 0, limit: 10, multiKeys: x })).toThrow(INVALID);
  });
});
describe('odbcRequest', () => {
  const req = { dsn: 'Sales', connection: '', user: 'u', password: '' };
  it('one of a DSN and a connection string; Link\'s writable kept only when true, a boolean', () => {
    expect(odbcRequest(req)).toEqual(req);
    expect(odbcRequest({ ...req, writable: true })).toEqual({ ...req, writable: true });
    expect(odbcRequest({ ...req, writable: false })).toEqual(req);
    for (const x of [1, 'yes', null]) expect(() => odbcRequest({ ...req, writable: x })).toThrow(INVALID);
    expect(() => odbcRequest({ ...req, other: 1 })).toThrow(INVALID);
    expect(() => odbcRequest({ ...req, connection: 'Driver=x' })).toThrow(INVALID);
  });
});
describe('relinkKind and serverParams', () => {
  it('Relink takes ODBC (its connector is main\'s): its params by its own validator, `writable` kept', () => {
    expect(relinkKind('odbc')).toBe('odbc');
    expect(relinkKind('postgresql')).toBe('postgresql');
    expect(() => relinkKind('nope')).toThrow(INVALID);
    expect(serverParams('odbc', { connection: 'Driver=x', user: 'u', label: 'l', writable: false })).toEqual({ connection: 'Driver=x', user: 'u', label: 'l', writable: false });
    expect(() => serverParams('odbc', { connection: '' })).toThrow(INVALID);
  });
});
