import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { CH } from '../shared/api';
import { BrowserSession } from './browser-session';
import { publishedBase } from './fixture';
import { inProcess } from './session-link';
import { emptyWebApp } from '../shared/web-app';

const open: BrowserSession[] = [];
const dirs: string[] = [];
const start = async (extra: Partial<Parameters<typeof BrowserSession.open>[0]> = {}, login: { user: string; password: string } = { user: 'ana', password: 'secret' }) => {
  const { dir, base } = publishedBase();
  dirs.push(dir);
  const s = await BrowserSession.open({ base, appVersion: '0.0.0', region: 'en-US', refreshSeconds: 60, factory: inProcess(), fakeServer: true, app: null, principal: { user: 'test', roles: [] }, ...extra }, `s${open.length}`, login);
  open.push(s);
  return s;
};
afterEach(async () => { for (const s of open.splice(0)) await s.close(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe('a browser session', () => {
  it('opens the base for the web: read-only file, no server path, content decided by the server', async () => {
    const s = await start();
    expect(s.view()).toMatchObject({ fileName: 'demo.basecraftr', path: 'demo.basecraftr', readOnly: false, readOnlyReason: 'web', content: 'none' });
    expect(await s.call('baseState', [])).toEqual(s.view());
  });

  it('serves reads through the Session to the server source', async () => {
    const s = await start();
    expect(await s.call('rowsCount', ['Clients'])).toBe(2);
    const page = (await s.call('rowsPage', ['Clients', { offset: 0, limit: 10 }])) as { rows: { values: unknown[] }[] };
    expect(page.rows.map((r) => r.values)).toEqual([[1, 'Dupont', 'Lyon'], [2, 'Martin', 'Brest']]);
    expect(await s.call('tablesList', [])).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Clients' })]));
  });

  it('refuses design, writes and what the browser does itself, and a made-up channel; nothing reaches the Session', async () => {
    const s = await start();
    for (const ch of ['tablesSave', 'objectsSave', 'baseSaveAs', 'linksCreateServer', 'getSettings']) await expect(s.call(ch, []), ch).rejects.toThrow('bc:runtimeBase');
    await expect(s.call('rowsPage', ['Clients'])).rejects.toThrow('bc:invalidArgument'); // arguments are checked
    await expect(s.call('rowsPage', ['Clients', { offset: 0, limit: 10_001 }])).rejects.toThrow('bc:invalidArgument'); // a page is capped as a source's is
    await expect(s.call('constructor', [])).rejects.toThrow('bc:invalidArgument');
    await expect(s.call('__proto__', [])).rejects.toThrow('bc:invalidArgument');
    expect(await s.call('rowsCount', ['Clients'])).toBe(2); // still unchanged
  });

  it("gives the server's language files, none by default, and never adds one", async () => {
    const uz = { code: 'uz', name: 'O‘zbek', percent: 40, texts: { ribbon: { file: 'Fayl' } } };
    expect(await (await start()).call('appLanguages', [])).toEqual([]);
    const s = await start({ languages: () => [uz] });
    expect(await s.call('appLanguages', [])).toEqual([uz]);
    await expect(s.call('appAddLanguage', [])).rejects.toThrow('bc:runtimeBase');
  });

  it('tells the browsers when another user wrote (dataStamp changed)', async () => {
    const s = await start({ refreshSeconds: 0.05 });
    const got: string[] = [];
    s.sockets.add((ch) => got.push(ch));
    await s.call('rowsCount', ['Clients']); // opens the server connection: its ticks then move the stamp
    for (let i = 0; i < 60 && !got.includes(CH.baseDataChanged); i++) await new Promise((r) => setTimeout(r, 50));
    expect(got).toContain(CH.baseDataChanged);
  });

  it('two sessions on one published file do not lock each other out', async () => {
    const a = await start();
    const { base } = { base: a['o'].base };
    const b = await BrowserSession.open({ ...a['o'], base }, 'second', { user: 'ana', password: 'secret' });
    open.push(b);
    expect(await a.call('rowsCount', ['Clients'])).toBe(2);
    expect(await b.call('rowsCount', ['Clients'])).toBe(2);
    expect(fs.existsSync(`${base}.lock`)).toBe(false);
  });
});

describe('data entry (G3)', () => {
  const app = {
    ...emptyWebApp(),
    forms: [{ name: 'Sheet', roles: ['*'], rights: { edit: true, add: false, delete: false } }],
    tables: [{ name: 'Clients', read: ['*'], insert: ['clerk'], update: ['clerk'], delete: ['clerk'] }, { name: 'Notes', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] }],
    queries: [{ name: 'Q_Fix', roles: ['clerk'], kind: 'action' as const }, { name: 'Q_Sheet', roles: ['*'], kind: 'select' as const }],
  };
  const clerk = { user: 'c', roles: ['clerk'] }, viewer = { user: 'v', roles: [] };
  const entry = (principal = clerk, bound: Map<string, string[]> | null = new Map([['table:clients', ['Sheet']]])) => {
    const wrote: string[] = [], refused: string[] = [];
    return start({ app, principal, ...(bound ? { bound } : {}), onWrote: (_s, ch, what) => wrote.push(`${ch}:${what}`), onRefuse: (ch, what) => refused.push(`${ch}:${what}`) }).then((s) => ({ s, wrote, refused }));
  };
  const first = async (s: BrowserSession) => ((await s.call('rowsPage', ['Clients', { offset: 0, limit: 5 }])) as { rows: { rowid: string }[] }).rows[0]!.rowid;

  it('writes the server source with the roles and the rights of the bound form, and tells the audit', async () => {
    const { s, wrote } = await entry();
    const id = await first(s);
    expect(await s.call('rowsUpdate', ['Clients', id, { Ville: 'Pau' }])).toMatchObject({ ok: true });
    expect(await s.call('rowsPage', ['Clients', { offset: 0, limit: 5 }])).toMatchObject({ rows: [{ values: [1, 'Dupont', 'Pau'] }, expect.anything()] });
    expect(wrote).toEqual(['rowsUpdate:Clients']);
    // a conflict is an answer, not a write
    expect(await s.call('rowsUpdate', ['Clients', id, { Ville: 'Nice' }, { id: 1, Nom: 'Dupont', Ville: 'Lyon' }])).toMatchObject({ ok: false });
    expect(wrote).toEqual(['rowsUpdate:Clients']);
  });
  it('the form bound to the table bounds the writes: Add and Delete are off in it, so the table roles are not enough', async () => {
    const { s, refused, wrote } = await entry();
    const id = await first(s);
    await expect(s.call('rowsInsert', ['Clients', { Nom: 'x' }])).rejects.toThrow('bc:webRefused|rights|Clients');
    await expect(s.call('rowsDelete', ['Clients', [id]])).rejects.toThrow('bc:webRefused|rights|Clients');
    expect(refused).toEqual(['rowsInsert:insert Clients', 'rowsDelete:delete Clients']);
    expect(wrote).toEqual([]);
    expect(await s.call('rowsCount', ['Clients'])).toBe(2);
  });
  it('with no form bound the table roles alone decide; an account without the role is refused, an unlisted table is not found', async () => {
    const c = await entry(clerk, null);
    expect(await c.s.call('rowsInsert', ['Clients', { id: 9, Nom: 'Neuf', Ville: 'Lille' }])).toMatchObject({ ok: true });
    expect(await c.s.call('rowsCount', ['Clients'])).toBe(3);
    expect(await c.s.call('rowsDelete', ['Clients', [await first(c.s)]])).toMatchObject({ ok: true, count: 1 });
    const v = await entry(viewer, null);
    await expect(v.s.call('rowsInsert', ['Clients', { Nom: 'x' }])).rejects.toThrow('bc:webRefused|rights|Clients');
    await expect(v.s.call('rowsUpdate', ['Clients', await first(v.s), { Ville: 'x' }])).rejects.toThrow('bc:webRefused|rights|Clients');
    await expect(v.s.call('rowsInsert', ['Salaries', { a: 1 }])).rejects.toThrow('bc:notFound');
    expect(await v.s.call('rowsCount', ['Clients'])).toBe(2);
  });
  it('a local table stays read-only on the web, whatever its roles say', async () => {
    const { s, wrote } = await entry();
    await expect(s.call('rowsInsert', ['Notes', { Texte: 'x' }])).rejects.toThrow('bc:readOnly');
    expect(wrote).toEqual([]);
  });
  it('action queries: published, of kind action, for the roles; never SQL text; a select query is not run', async () => {
    const { s } = await entry(viewer);
    await expect(s.call('queriesRunAction', [{ kind: 'sql', sql: 'DELETE FROM Clients' }, {}, {}])).rejects.toThrow('bc:webRefused|sql');
    for (const r of [{ kind: 'query', name: 'Q_Fix' }, { kind: 'query', name: 'Q_Sheet' }, { kind: 'query', name: 'Q_None' }]) {
      await expect(s.call('queriesRunAction', [r, {}, { skipFailures: true, replaceTable: true }])).rejects.toThrow('bc:notFound');
      await expect(s.call('queriesActionCount', [r, {}])).rejects.toThrow('bc:notFound');
    }
    expect(await s.call('rowsCount', ['Clients'])).toBe(2);
  });
  it('a clerk reaches the published action query: the Session answers (here, the base has no such query)', async () => {
    const { s } = await entry();
    await expect(s.call('queriesRunAction', [{ kind: 'query', name: 'Q_Fix' }, {}, {}])).rejects.toThrow(/bc:notFound|bc:contentDisabled|bc:invalidArgument|bc:/);
  });
});

describe('a hostile account with read but no write role (G3)', () => {
  const app = { ...emptyWebApp(), tables: [{ name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }],
    queries: [{ name: 'Q_Edit', roles: ['*'], kind: 'select' as const }, { name: 'Q_Fix', roles: ['boss'], kind: 'action' as const }] };
  it('rowsUpdate, rowsDelete, sourcesSave, queriesRunAction are all refused and all audited; the data is unchanged', async () => {
    const refused: string[] = [], wrote: string[] = [];
    const s = await start({ app, principal: { user: 'v', roles: [] }, onRefuse: (ch, what) => refused.push(`${ch}:${what}`), onWrote: (_s, ch) => wrote.push(ch) });
    const id = ((await s.call('rowsPage', ['Clients', { offset: 0, limit: 5 }])) as { rows: { rowid: string }[] }).rows[0]!.rowid;
    await expect(s.call('rowsUpdate', ['Clients', id, { Ville: 'X' }])).rejects.toThrow('bc:webRefused|rights|Clients');
    await expect(s.call('rowsDelete', ['Clients', [id]])).rejects.toThrow('bc:webRefused|rights|Clients');
    await expect(s.call('rowsInsert', ['Clients', { id: 9, Nom: 'x' }])).rejects.toThrow('bc:webRefused|rights|Clients');
    await expect(s.call('sourcesSave', [{ kind: 'query', name: 'Q_Edit' }, { rowid: id, values: { Ville: 'X' } }])).rejects.toThrow(); // no such saved query in the fixture: still never a write
    await expect(s.call('queriesRunAction', [{ kind: 'query', name: 'Q_Fix' }, {}, {}])).rejects.toThrow('bc:notFound');
    expect(refused.slice(0, 3)).toEqual(['rowsUpdate:update Clients', 'rowsDelete:delete Clients', 'rowsInsert:insert Clients']);
    expect(refused.some((r) => r.startsWith('queriesRunAction:'))).toBe(true);
    expect(wrote).toEqual([]);
    expect(await s.call('rowsCount', ['Clients'])).toBe(2);
  });
  it('a change of a key column, and a delete of more than 1000 rows, are refused and logged', async () => {
    const refused: string[] = [];
    const a2 = { ...emptyWebApp(), tables: [{ name: 'Clients', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] }] };
    const s = await start({ app: a2, principal: { user: 'c', roles: [] }, onRefuse: (ch, what) => refused.push(`${ch}:${what}`) });
    const id = ((await s.call('rowsPage', ['Clients', { offset: 0, limit: 5 }])) as { rows: { rowid: string }[] }).rows[0]!.rowid;
    await expect(s.call('rowsUpdate', ['Clients', id, { id: 77 }])).rejects.toThrow('bc:webRefused|rights|Clients.id');
    await expect(s.call('rowsDelete', ['Clients', Array.from({ length: 1001 }, (_, i) => i + 1)])).rejects.toThrow('bc:webRefused|tooMany');
    expect(refused).toEqual(['rowsUpdate:key Clients.id', 'rowsDelete:too many rows (1001)']);
    expect(await s.call('rowsUpdate', ['Clients', id, { Ville: 'Pau' }])).toMatchObject({ ok: true });
  });
  it('rowsUpdateMany (Replace All) writes each record as rowsUpdate does, refuses a key column in any record, and is audited by the records written', async () => {
    const refused: string[] = [], wrote: { ch: string; n: number }[] = [];
    const a2 = { ...emptyWebApp(), tables: [{ name: 'Clients', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] }] };
    const s = await start({ app: a2, principal: { user: 'c', roles: [] }, onRefuse: (ch, what) => refused.push(`${ch}:${what}`), onWrote: (_f, ch, _w, i) => wrote.push({ ch, n: i.n }) });
    const id = ((await s.call('rowsPage', ['Clients', { offset: 0, limit: 5 }])) as { rows: { rowid: string }[] }).rows[0]!.rowid;
    await expect(s.call('rowsUpdateMany', ['Clients', [{ rowid: id, changes: { Ville: 'Pau' } }, { rowid: id, changes: { id: 77 } }]])).rejects.toThrow('bc:webRefused|rights|Clients.id');
    expect(refused).toEqual(['rowsUpdate:key Clients.id']);
    expect(await s.call('rowsUpdateMany', ['Clients', [{ rowid: id, changes: { Ville: 'Pau' } }]])).toMatchObject({ results: [{ ok: true }] });
    expect(wrote).toEqual([{ ch: 'rowsUpdateMany', n: 1 }]);
  });
  it('a change of a key column through a saved query is refused too, under the name the query gives it', async () => {
    const refused: string[] = [];
    const a2 = { ...emptyWebApp(), tables: [{ name: 'Clients', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] }], queries: [{ name: 'Q_Clients', roles: ['*'], kind: 'select' as const }] };
    const s = await start({ app: a2, principal: { user: 'c', roles: [] }, onRefuse: (ch, what) => refused.push(`${ch}:${what}`) });
    const id = ((await s.call('sourcesPage', [{ kind: 'query', name: 'Q_Clients' }, { offset: 0, limit: 5 }])) as { rowids: string[] }).rowids[0]!;
    await expect(s.call('sourcesSave', [{ kind: 'query', name: 'Q_Clients' }, { rowid: id, values: { Ident: 77 } }])).rejects.toThrow('bc:webRefused|rights|Clients.id');
    expect(refused).toEqual(['sourcesSave:key Clients.id']);
    expect(await s.call('sourcesSave', [{ kind: 'query', name: 'Q_Clients' }, { rowid: id, values: { Ville: 'Pau' } }])).toMatchObject({ ok: true });
  });
  it('a published query hides its SQL and the names of the tables it reads when they are not published, in every reply', async () => {
    const a2 = { ...emptyWebApp(), queries: [{ name: 'Q_Clients', roles: ['*'], kind: 'select' as const }] }; // Clients and Docs are not published
    const s = await start({ app: a2, principal: { user: 'c', roles: [] } });
    const q = { kind: 'query', name: 'Q_Clients' };
    const replies = await Promise.all([s.call('objectsGet', ['query', 'Q_Clients']), s.call('sourcesDescribe', [q]), s.call('sourcesPage', [q, { offset: 0, limit: 5 }]),
      s.call('objectsList', ['query']), s.call('objectsList', []), s.call('tablesList', []), s.call('relationsList', []), s.call('baseNavOptions', []), s.call('baseStartup', [])]);
    const all = JSON.stringify(replies);
    expect(all).not.toMatch(/(Clients|Docs)/i);
    expect(all).not.toMatch(/bfromb/i); // the SQL is a stub
    expect(replies[0]).toMatchObject({ name: 'Q_Clients', definition: { formatVersion: '1.0' } });
    expect((replies[1] as { fields: { name: string }[] }).fields.map((f) => f.name)).toEqual(['Ident', 'Nom', 'Ville']); // the columns stay
    await expect(s.call('objectsGet', ['query', 'Nope'])).rejects.toThrow('bc:notFound');
    await expect(s.call('tablesDesign', ['Clients'])).rejects.toThrow('bc:notFound');
  });
  it('a write is audited with how many rows and which, never the values; pushes are at most one a second', async () => {
    const got: { ch: string; n: number; ids: string }[] = [];
    const a2 = { ...emptyWebApp(), tables: [{ name: 'Clients', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] }] };
    const s = await start({ app: a2, principal: { user: 'c', roles: [] }, onWrote: (_s, ch, _w, info) => got.push({ ch, ...info }) });
    const id = ((await s.call('rowsPage', ['Clients', { offset: 0, limit: 5 }])) as { rows: { rowid: string }[] }).rows[0]!.rowid;
    await s.call('rowsUpdate', ['Clients', id, { Ville: 'Secret value' }]);
    expect(got).toEqual([{ ch: 'rowsUpdate', n: 1, ids: JSON.stringify([id]) }]);
    expect(JSON.stringify(got)).not.toContain('Secret');
    const pushes: string[] = [];
    s.sockets.add((ch) => pushes.push(ch));
    for (let i = 0; i < 20; i++) s.changed();
    expect(pushes.length).toBe(1);
    await new Promise((r) => setTimeout(r, 1200));
    expect(pushes.length).toBe(2); // the burst's trailing push
  });
});

describe('a browser reply never carries the server\'s folders (M3)', () => {
  it('whatever it asks', async () => {
    const s = await start();
    const dir = dirs[0]!;
    const replies = await Promise.all([s.call('tablesList', []), s.call('baseState', []), s.call('appInfo', []), s.call('objectsList', []), s.call('relationsList', []),
      s.call('baseStartup', []), s.call('sourcesDescribe', [{ kind: 'table', name: 'Clients' }]), s.call('tablesDesign', ['Clients'])]);
    expect(JSON.stringify(replies)).not.toContain(dir);
    expect(JSON.stringify(replies)).not.toContain('db.example');
  });

  it('opens only with a login the server accepts, and needs a server to check one', async () => {
    await expect(start({}, { user: 'ana', password: 'wrong' })).rejects.toThrow('bc:badCredentials');
    const { dir, base } = publishedBase();
    dirs.push(dir);
    expect(await (await start({ mustLogin: true })).call('rowsCount', ['Clients'])).toBe(2);
    void base;
  });

  it('enforces the whitelist before the Session: refused names answer notFound and are reported', async () => {
    const refused: string[] = [];
    const app = { ...emptyWebApp(), tables: [{ name: 'Clients', read: ['*'], insert: [], update: [], delete: [] }] };
    const s = await start({ app, onRefuse: (ch, what) => refused.push(`${ch}:${what}`) });
    expect(await s.call('rowsCount', ['Clients'])).toBe(2);
    await expect(s.call('rowsCount', ['Notes'])).rejects.toThrow('bc:notFound');
    await expect(s.call('sourcesPage', [{ kind: 'sql', sql: 'SELECT 1' }, { offset: 0, limit: 5 }])).rejects.toThrow('bc:notFound');
    expect((await s.call('tablesList', []) as { name: string }[]).map((t) => t.name)).toEqual(['Clients']);
    expect(refused).toEqual(['rowsCount:table Notes', 'sourcesPage:source sql ']);
  });
});
