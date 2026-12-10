import { describe, expect, it } from 'vitest';
import type { SourceField } from '../../shared/record-source';
import { testConnector } from '../connectors/test-connector';
import { runServerExport } from './export';

const P = { host: 'db.example', port: 5432, database: 'ventes', user: 'ana', tls: 'verify-full', timeout: 60 };
const fld = (name: string, type: string, props: object = {}): SourceField => ({ name, type, props: { type, ...props } } as SourceField);
const FIELDS = [fld('Id', 'autoNumber', { primaryKey: true }), fld('Nom', 'shortText', { size: 50 }), fld('Note', 'attachment')];
const ROWS = [[1, 'Ana', null], [2, 'Bob', null], [7, 'Cy', null]];
async function setup(opts: Parameters<typeof testConnector>[0] = {}) {
  const fake = testConnector(opts);
  const c = await fake.open(P as never, { user: 'ana', password: 'secret' });
  const run = (over: Partial<Parameters<typeof runServerExport>[0]> = {}, ticks: number[] = []) => runServerExport({
    c, caps: fake.capabilities as never, label: 'db.example/ventes', schema: 'public', table: 'Clients2', replace: false, fields: FIELDS, isTable: true,
    page: async (o, l) => ({ rows: ROWS.slice(o, o + l), rowids: [], total: ROWS.length }) as never,
    tick: async (d) => { ticks.push(d); }, ...over });
  return { fake, c, run };
}

describe('export to a server', () => {
  it('creates the table, fills it in one transaction, leaves out an attachment, continues the AutoNumber', async () => {
    const { fake, c, run } = await setup();
    const ticks: number[] = [];
    expect(await run({}, ticks)).toMatchObject({ ok: true, rows: 3, table: 'Clients2', skipped: ['Note'] });
    expect(ticks).toEqual([3]);
    expect(fake.log.filter((x) => ['begin', 'commit', 'rollback', 'createTable', 'insertRows', 'countRows', 'finishTable'].includes(x)))
      .toEqual(['begin', 'createTable', 'insertRows', 'countRows', 'finishTable', 'commit']);
    expect(await c.schema!.names('public')).toContain('Clients2');
  });

  it('never replaces an existing table without being told, then replaces it in the same transaction', async () => {
    const { fake, run } = await setup();
    await run();
    expect(await run()).toEqual({ ok: false, reason: 'nameExists', name: 'Clients2' });
    expect(await run({ replace: true })).toMatchObject({ ok: true, rows: 3 });
    expect(fake.log.filter((x) => x === 'dropTables')).toHaveLength(1);
  });

  it('a Cancel mid-way rolls back: nothing is left on the server', async () => {
    const { c, run } = await setup();
    await expect(run({ tick: async () => { throw new Error('bc:exportCancelled'); } })).rejects.toThrow('bc:exportCancelled');
    expect(await c.schema!.names('public')).not.toContain('Clients2');
  });

  it('a read error of the source ends the export and rolls back: nothing is left on the server', async () => {
    const { fake, c, run } = await setup();
    expect(await run({ page: async () => { throw new Error('bc:readFailed'); } })).toMatchObject({ ok: false, reason: 'failed' });
    expect(fake.log).toContain('rollback');
    expect(await c.schema!.names('public')).not.toContain('Clients2');
  });

  it('refuses a missing schema and a name the server cannot hold', async () => {
    const { run } = await setup();
    expect(await run({ schema: 'nope' })).toEqual({ ok: false, reason: 'noSchema', schema: 'nope' });
    expect(await run({ table: 'x'.repeat(64) })).toMatchObject({ ok: false, reason: 'nameTooLong' });
  });

  it('a failure on the server is reported and rolled back', async () => {
    const { fake, c, run } = await setup();
    const w = c.schema! as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    w.insertRows = async () => { throw new Error('bc:serverError|insert|boom'); };
    expect(await run()).toMatchObject({ ok: false, reason: 'failed', error: 'bc:serverError|insert|boom' });
    expect(fake.log).toContain('rollback');
    expect(await c.schema!.names('public')).not.toContain('Clients2');
  });
});
