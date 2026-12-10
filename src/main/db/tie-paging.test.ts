import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Session, type SessionDeps } from '../session';
import type { RiskProbe } from './location-risk';
import { f, t } from '../../shared/test-fixtures';

let dir: string;
let s: Session;
const probe: RiskProbe = { platform: 'linux', env: {}, homedir: '/home/x', windowsDriveType: () => 3 };
const deps: SessionDeps = { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' };
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bctie-')); s = Session.create(path.join(dir, 'b.basecraft'), deps); });
afterEach(() => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('texts that are one key tie, and paging a sorted datasheet over the ties neither skips nor repeats a record', () => {
  it('2,000 records with many ties, paged forward and backward, with inserts between', async () => {
    await s.saveTable({ originalName: null, design: t('T', [f('N', 'autoNumber'), f('Nom', 'shortText')]), mapping: [], allowDataLoss: false });
    const forms = ['abc', 'ABC', 'Abc ', 'abc  ', 'ß', 'ss', 'SS', 'é', 'É', 'e'];
    for (let i = 0; i < 2000; i++) await s.insert('T', { Nom: forms[i % forms.length]! }, true);
    const req = (offset: number) => ({ offset, limit: 100, sort: { field: 'Nom', dir: 'asc' as const } });
    const seen: number[] = [];
    for (let o = 0; o < 2000; o += 100) {
      seen.push(...(await s.page('T', req(o))).rows.map((r) => Number(r.values[0])));
    }
    expect(new Set(seen).size).toBe(2000); // none twice, none skipped
    await s.insert('T', { Nom: 'abc' }, true); // a record entered between the passes: it takes its place in the ties, after the older ones
    const all = new Set<number>();
    for (let o = 0; o < 2001; o += 100) for (const r of (await s.page('T', req(o))).rows) all.add(Number(r.values[0]));
    expect(all.size).toBe(2001);
    const again: number[] = [];
    for (let o = 1900; o >= 0; o -= 100) again.unshift(...(await s.page('T', req(o))).rows.map((r) => Number(r.values[0])));
    expect(await s.count('T')).toBe(2001);
    for (let o = 0; o < 2000; o += 100) expect((await s.page('T', req(o))).rows.length, `page ${o}`).toBe(100);
    expect(again.length).toBe(2000);
    expect(new Set([...again].filter((x) => seen.includes(x))).size).toBeGreaterThan(1990); // the same records but the new one
    expect(new Set(again).size).toBe(again.length);
    // inside a tie, the records come in the order they were entered
    const tie = (await s.page('T', req(0))).rows.map((r) => [r.values[1], Number(r.values[0])] as const);
    const abc = tie.filter(([v]) => String(v).trim().toLowerCase() === 'abc').map(([, id]) => id);
    expect(abc).toEqual([...abc].sort((a, b) => a - b));
  });
});
