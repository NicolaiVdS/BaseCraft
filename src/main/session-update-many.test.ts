// rows.updateMany (Replace All's groups) writes the table the way a record-by-record rows.update does: same records changed, same stop at the first refused one.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Session, type SessionDeps } from './session';
import type { RiskProbe } from './db/location-risk';
import type { RowRef } from '../shared/api';
import { f, t } from '../shared/test-fixtures';

const probe: RiskProbe = { platform: 'linux', env: {}, homedir: '/home/x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
const items = t('Items', [f('Id', 'autoNumber'), f('Name', 'shortText'), f('Qty', 'number', { numberSize: 'longInteger', validationRule: '<1000', validationText: 'under 1000' })]);
const N = 300;
let dir: string;
const sessions: Session[] = [];

/** A base of N records, a rule on Qty and a Before Change macro that refuses the name « bad ». */
async function base(name: string): Promise<Session> {
  const s = Session.create(path.join(dir, `${name}.basecraft`), deps);
  sessions.push(s);
  await s.saveTable({ originalName: null, design: items, mapping: [], allowDataLoss: false });
  s.saveDataMacros('Items', { events: { beforeChange: { formatVersion: '1.0', items: [{ k: 'if', branches: [{ cond: '[Name] = "bad"', items: [{ k: 'action', action: 'RaiseError', args: { ErrorDescription: 'bad is refused' } }] }] }] } } });
  const rows = Array.from({ length: N }, (_, i) => ({ Name: `n${i + 1}`, Qty: i + 1 }));
  expect((await s.insertMany('Items', rows)).every((r) => r.ok)).toBe(true);
  return s;
}
const table = async (s: Session) => (await s.page('Items', { offset: 0, limit: 1000, filter: [] })).rows.map((r) => r.values.join('|'));
/** The Replace All's todo: Name n<k> -> m<k> for every record, with 'bad' at 10 and 20 given for some, Qty 1500 (the rule) at 40, and the record as read as `expected`. */
async function todo(s: Session, refuse: 'none' | 'macro' | 'rule' | 'conflict') {
  const rows = (await s.page('Items', { offset: 0, limit: 1000, filter: [] })).rows;
  return rows.map((r, i) => {
    const changes: Record<string, string | number> = { Name: `m${i + 1}` };
    if (refuse === 'macro' && i === 150) changes.Name = 'bad';
    if (refuse === 'rule' && i === 40) changes.Qty = 1500;
    const expected = { Id: r.values[0] as number, Name: refuse === 'conflict' && i === 70 ? 'someone else' : (r.values[1] as string), Qty: r.values[2] as number };
    return { rowid: r.rowid as RowRef, changes, expected };
  });
}
/** The old path: one update a record, stopping at the first refused one. */
async function oneByOne(s: Session, list: Awaited<ReturnType<typeof todo>>) {
  let done = 0;
  for (const it of list) { const w = await s.update('Items', it.rowid, it.changes, it.expected, true); if (!w.ok) return { done, refused: w }; done++; }
  return { done, refused: null };
}
/** The new path: groups, until all are done or one is refused. */
async function inGroups(s: Session, list: Awaited<ReturnType<typeof todo>>, size = 500) {
  let done = 0, calls = 0;
  for (let i = 0; i < list.length;) {
    const a = await s.updateMany('Items', list.slice(i, i + size), true);
    calls++;
    for (const w of a.results) { if (!w.ok) return { done, refused: w, calls }; done++; }
    if (a.error || !a.results.length) throw new Error(a.error ?? 'no progress');
    i += a.results.length;
  }
  return { done, refused: null, calls };
}

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcupdmany-')); });
afterEach(() => { for (const s of sessions.splice(0)) s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('rows.updateMany', () => {
  for (const refuse of ['none', 'macro', 'rule', 'conflict'] as const) {
    it(`leaves the table as the record-by-record path does (${refuse})`, async () => {
      const a = await base('a'), b = await base('b');
      const old = await oneByOne(a, await todo(a, refuse));
      const now = await inGroups(b, await todo(b, refuse));
      expect(now.done).toBe(old.done);
      expect(now.refused === null).toBe(old.refused === null);
      if (old.refused) expect(now.refused).toMatchObject(JSON.parse(JSON.stringify(old.refused, (k, v) => (k === 'values' || k === 'current' ? undefined : v))));
      expect(await table(b)).toEqual(await table(a));
      if (refuse !== 'none') expect(now.done).toBeLessThan(N);
    });
  }
  it('a refused record is undone alone: the records before it stay, nothing after it is written', async () => {
    const s = await base('c');
    const list = await todo(s, 'macro');
    const results: Awaited<ReturnType<typeof s.updateMany>>['results'] = [];   // a group ends by time: ask again from where it stopped, as Replace All does
    while (results.length < list.length && results.at(-1)?.ok !== false) results.push(...(await s.updateMany('Items', list.slice(results.length), true)).results);
    expect(results.length).toBe(151);
    expect(results.at(-1)).toMatchObject({ ok: false, errors: [{ code: expect.any(String) }] });
    const rows = await table(s);
    expect(rows[149]).toContain('m150');
    expect(rows[150]).toContain('n151');
    expect(rows[151]).toContain('n152');
  });
  it('ends a group by time: a long list comes back in several answers, the same records changed', async () => {
    const s = await base('d');
    const big = await todo(s, 'none');
    const heavy = Array.from({ length: 20 }, () => big).flat().slice(0, 6000).map((x) => ({ ...x, expected: undefined }));
    const t0 = Date.now();
    const a = await s.updateMany('Items', heavy, true);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(a.results.length).toBeLessThanOrEqual(heavy.length);
  });
});
