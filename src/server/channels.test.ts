import { describe, expect, it } from 'vitest';
import { CH } from '../shared/api';
import { DESIGN_CHANNELS } from '../main/design-channels';
import { READ_METHODS } from '../main/db-host/protocol';
import { BROWSER, DOWNLOAD, ENTRY, LATER, PUSH, REFUSED, SERVED, SERVER } from './channels';
import { ENTRY_HANDLERS, HANDLERS, webObject, webTables, type Link } from './served';

const classes = { SERVED, ENTRY, SERVER, BROWSER, DOWNLOAD, PUSH, LATER, REFUSED };
const keyOf = (value: string) => Object.entries(CH).find(([, v]) => v === value)![0];

describe('web channel classes', () => {
  it('every channel of the desktop API is in exactly one class, and no class names a channel that does not exist', () => {
    const all = Object.values(classes).flat();
    expect(all.filter((c) => !(c in CH))).toEqual([]);
    expect(all.filter((c, i) => all.indexOf(c) !== i)).toEqual([]);
    expect(Object.keys(CH).filter((c) => !all.includes(c as never))).toEqual([]);
  });
  it('a design channel is never served: design stays refused (or LATER none of them)', () => {
    const served = new Set<string>([...SERVED, ...ENTRY, ...SERVER, ...DOWNLOAD, ...LATER].map((k) => CH[k]));
    expect([...DESIGN_CHANNELS].filter((c) => served.has(c))).toEqual([]);
  });
  it('a handler exists for each served channel and for no other', () => {
    expect(Object.keys(HANDLERS).sort()).toEqual([...SERVED].sort());
  });
  it('each served channel makes one Session read (READ_METHODS, or interrupt), whatever its arguments', async () => {
    const seen = new Set<string>();
    const link: Link = { call: async (m) => { seen.add(m); return m === 'listTables' ? [] : m === 'getObject' ? { name: 'F', definition: {} } : null; } };
    for (const [k, h] of Object.entries(HANDLERS)) {
      // well-formed arguments for every handler that checks them (a bad one throws bc:invalidArgument before the call)
      const args: Record<string, unknown[]> = {
        tablesDesign: ['T'], tablesTestRules: ['T'], rowsCount: ['T'], rowsPage: ['T', { offset: 0, limit: 10 }], rowsLookup: ['T', 'F'], attList: ['T', 'F', 1], attPreview: ['T', 'F', 1, 2], attFaces: ['T', 'F', [1]],
        relationsList: [undefined], relationsCascadeChildren: ['T'], objectsList: ['form'], objectsGet: ['form', 'F'], sourcesDescribe: [{ kind: 'table', name: 'T' }],
        sourcesPage: [{ kind: 'table', name: 'T' }, { offset: 0, limit: 10 }], sourcesAutoLookup: [{ kind: 'query', name: 'Q' }, {}], chartsData: [{ ref: { kind: 'table', name: 'T' }, spec: undefined }],
        resourcesGet: [['a']], domainRun: [{ fn: 'DLookup', expr: 'F', domain: 'T', criteria: null }],
      };
      if (k === 'chartsData') continue; // its request shape is the chart tests' (ipc-validate.test.ts)
      await h(link, args[k] ?? []);
    }
    // READ_METHODS is the data process's retry list, not every read: these reads are named here
    const reads = new Set([...READ_METHODS, 'interrupt', 'listTables', 'testRules', 'listObjects', 'listRelations', 'listResources', 'navOptions']);
    const writes = [...seen].filter((m) => !reads.has(m));
    expect(writes).toEqual([]);
  });
  it('a handler exists for each entry channel and for no other', () => {
    expect(Object.keys(ENTRY_HANDLERS).sort()).toEqual([...ENTRY].sort());
  });
  it('each entry channel makes the one write it is named for, and the browser options for an action query are the server ones', async () => {
    const seen: [string, unknown[]][] = [];
    const link: Link = { call: async (m, a) => { seen.push([m, a]); return null; } };
    const q = { kind: 'query', name: 'Q' };
    const args: Record<string, unknown[]> = { rowsInsert: ['T', { a: 1 }], rowsUpdate: ['T', 3, { a: 1 }, { a: 0 }], rowsUpdateMany: ['T', [{ rowid: 3, changes: { a: 1 }, expected: { a: 0 } }], true], rowsDelete: ['T', [1, 2]], sourcesSave: [q, { rowid: null, values: { a: 1 } }],
      queriesActionCount: [q, {}], queriesRunAction: [q, { P: 1 }, { skipFailures: true, replaceTable: true }], attRemove: ['T', 'F', 1, 5] };
    for (const k of ENTRY) await ENTRY_HANDLERS[k](link, args[k]!);
    expect(seen.map(([m]) => m)).toEqual(['insert', 'update', 'updateMany', 'delete', 'saveSource', 'actionCount', 'runAction', 'attachmentRemove']);
    expect(seen[6]![1]).toEqual([q, { P: 1 }, { skipFailures: false, replaceTable: false }]);
  });
  it('free SQL is refused on every entry channel, and a malformed argument before the Session', async () => {
    const link: Link = { call: async () => { throw new Error('reached'); } };
    const sql = { kind: 'sql', sql: 'DELETE FROM T' };
    await expect(async () => ENTRY_HANDLERS.sourcesSave(link, [sql, { rowid: null, values: {} }])).rejects.toThrow('bc:webRefused|sql');
    await expect(async () => ENTRY_HANDLERS.queriesRunAction(link, [sql, {}, {}])).rejects.toThrow('bc:webRefused|sql');
    await expect(async () => ENTRY_HANDLERS.queriesActionCount(link, [sql, {}])).rejects.toThrow('bc:webRefused|sql');
    await expect(async () => ENTRY_HANDLERS.queriesRunAction(link, [{ kind: 'table', name: 'T' }, {}, {}])).rejects.toThrow('bc:invalidArgument');
    await expect(async () => ENTRY_HANDLERS.rowsInsert(link, ['T', 'not cells'])).rejects.toThrow('bc:invalidArgument');
    await expect(async () => ENTRY_HANDLERS.rowsDelete(link, ['T', 'x'])).rejects.toThrow('bc:invalidArgument');
    await expect(async () => ENTRY_HANDLERS.attRemove(link, ['T', 'F', 1, -1])).rejects.toThrow('bc:invalidArgument');
  });
  it('a handler refuses a malformed argument before touching the Session', async () => {
    const link: Link = { call: async () => { throw new Error('reached'); } };
    await expect(async () => HANDLERS.rowsPage(link, [{ evil: true }, 5])).rejects.toThrow('bc:invalidArgument');
    await expect(async () => HANDLERS.objectsGet(link, ['sql', 'x'])).rejects.toThrow('bc:invalidArgument');
  });
  it('refuses free SQL as a source (H1): only tables and saved queries', async () => {
    const link: Link = { call: async () => { throw new Error('reached'); } };
    const sql = { kind: 'sql', sql: 'SELECT 1' };
    const page = { offset: 0, limit: 5 };
    await expect(async () => HANDLERS.sourcesDescribe(link, [sql])).rejects.toThrow('bc:invalidArgument');
    await expect(async () => HANDLERS.sourcesPage(link, [sql, page])).rejects.toThrow('bc:invalidArgument');
    await expect(async () => HANDLERS.sourcesAutoLookup(link, [sql, {}])).rejects.toThrow('bc:invalidArgument');
    const spec = { type: 'bar', source: null, axis: [], dateGroup: 'none', legend: '', values: [] };
    await expect(async () => HANDLERS.chartsData(link, [{ spec, source: sql }])).rejects.toThrow('bc:invalidArgument');
    await expect(async () => HANDLERS.chartsData(link, [{ spec: { ...spec, source: sql }, source: { kind: 'table', name: 'T' } }])).rejects.toThrow('bc:invalidArgument');
  });
  it('shows no server path, host or database to the browser (M3)', () => {
    const tables = webTables([{ name: 'A', link: { kind: 'postgresql', path: 'db.internal:5432/ventes' } }, { name: 'B', link: { kind: 'sqlite', path: 'C:\srv\data\b.sqlite' } }, { name: 'C' }]);
    expect(JSON.stringify(tables)).not.toMatch(/internal|ventes|srv/);
    expect(tables.map((t) => t.link?.kind)).toEqual(['postgresql', 'sqlite', undefined]);
    const q = webObject({ name: 'Q', definition: { formatVersion: '2.0', sql: 'select 1', passThrough: { kind: 'postgresql', params: { host: 'db.internal', user: 'ana' }, returnsRecords: true } } });
    expect(JSON.stringify(q)).not.toMatch(/internal|ana/);
    expect(webObject({ name: 'F', definition: { a: 1 } })).toEqual({ name: 'F', definition: { a: 1 } });
  });
});
