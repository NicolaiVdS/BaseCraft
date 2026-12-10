// A script's transaction (Python's begin_trans / commit_trans / rollback): DAO's nesting, one transaction for every write of the session, the rules still
// applied inside, rolled back when its time is up, and the file lock given back.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createBaseFile } from './db/file-format';
import type { RiskProbe } from './db/location-risk';
import { Session } from './session';
import { MAX_SCRIPT_TRANSACTION_DEPTH, SCRIPT_TRANSACTION_LIMIT_MS } from '../shared/api';
import { f, t } from '../shared/test-fixtures';

let dir: string;
let s: Session;
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const A = t('A', [f('Id', 'autoNumber'), f('Nom', 'shortText', { required: true })]);
const B = t('B', [f('Id', 'autoNumber'), f('Nom', 'shortText')]);
const count = async (table: string) => (await s.count(table));

beforeEach(async () => {
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bctx-')));
  const fe = join(dir, 'front.basecraft');
  createBaseFile(fe, '0.0.0');
  s = Session.open(fe, { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'a' });
  for (const d of [A, B]) expect(await s.saveTable({ originalName: null, design: d, mapping: [], allowDataLoss: false })).toEqual({ ok: true });
});
afterEach(async () => { vi.useRealTimers(); await s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('scriptTransaction', () => {
  it('commit keeps the writes of several tables, rollback undoes them', async () => {
    s.scriptTransaction('begin');
    await s.insert('A', { Nom: 'x' }); await s.insert('B', { Nom: 'y' });
    expect([await count('A'), await count('B')]).toEqual([1, 1]);   // read inside: its own writes
    s.scriptTransaction('rollback');
    expect([await count('A'), await count('B')]).toEqual([0, 0]);
    s.scriptTransaction('begin');
    await s.insert('A', { Nom: 'x' }); await s.insert('B', { Nom: 'y' });
    s.scriptTransaction('commit');
    expect([await count('A'), await count('B')]).toEqual([1, 1]);
  });
  it('nests as DAO: an inner rollback undoes its level only, an inner commit follows the outer rollback', async () => {
    s.scriptTransaction('begin'); await s.insert('A', { Nom: '1' });
    s.scriptTransaction('begin'); await s.insert('A', { Nom: '2' });
    s.scriptTransaction('rollback'); s.scriptTransaction('commit');
    expect(await count('A')).toBe(1);
    s.scriptTransaction('begin'); await s.insert('A', { Nom: '3' });
    s.scriptTransaction('begin'); await s.insert('A', { Nom: '4' });
    s.scriptTransaction('commit'); s.scriptTransaction('rollback');
    expect(await count('A')).toBe(1);
  });
  it('the depth is DAO\'s 7; commit or rollback with nothing begun is refused', () => {
    for (let i = 0; i < MAX_SCRIPT_TRANSACTION_DEPTH; i++) expect(s.scriptTransaction('begin')).toEqual({ depth: i + 1 });
    expect(() => s.scriptTransaction('begin')).toThrow('bc:transactionDepth||7');
    for (let i = 0; i < MAX_SCRIPT_TRANSACTION_DEPTH; i++) s.scriptTransaction('rollback');
    expect(() => s.scriptTransaction('commit')).toThrow('bc:noTransaction');
    expect(() => s.scriptTransaction('rollback')).toThrow('bc:noTransaction');
  });
  it('a refused record inside (a required field) is refused as ever and the transaction goes on', async () => {
    s.scriptTransaction('begin');
    await s.insert('A', { Nom: 'ok' });
    const r = await s.insert('A', {});
    expect(r.ok).toBe(false);
    s.scriptTransaction('commit');
    expect(await count('A')).toBe(1);
  });
  it('left without a write past its limit it is rolled back and LOST: every later write is refused until rollback or the end; a write counts as activity', async () => {
    vi.useFakeTimers();
    s.scriptTransaction('begin');
    await s.insert('A', { Nom: 'x' });
    vi.advanceTimersByTime(SCRIPT_TRANSACTION_LIMIT_MS - 1000);
    await s.insert('A', { Nom: 'y' });                      // a write: the limit counts from here
    vi.advanceTimersByTime(SCRIPT_TRANSACTION_LIMIT_MS - 1000);
    expect(s.scriptTransaction('begin')).toEqual({ depth: 2 }); s.scriptTransaction('rollback');   // still open: the limit was not reached
    vi.advanceTimersByTime(SCRIPT_TRANSACTION_LIMIT_MS + 1000);
    await expect(s.insert('A', { Nom: 'z' })).rejects.toThrow('bc:transactionLost');   // never committed one by one
    expect(() => s.scriptTransaction('commit')).toThrow('bc:transactionTooLong||60');
    expect(() => s.scriptTransaction('begin')).toThrow('bc:transactionLost');
    expect(await count('A')).toBe(0);
    expect(s.scriptTransaction('rollback')).toMatchObject({ depth: 0 });             // the script says so: writes are allowed again
    await s.insert('A', { Nom: 'ok' });
    expect(await count('A')).toBe(1);
  });
  it('`end` rolls back what is open and clears a loss', async () => {
    s.scriptTransaction('begin'); s.scriptTransaction('begin');
    await s.insert('A', { Nom: 'x' });
    expect(s.scriptTransaction('end')).toMatchObject({ depth: 2 });
    expect(await count('A')).toBe(0);
    expect(s.scriptTransaction('end')).toMatchObject({ depth: 0 });
  });
  it('closing the session with a transaction open rolls it back', async () => {
    s.scriptTransaction('begin');
    await s.insert('A', { Nom: 'x' });
    await s.close();
    const again = Session.open(join(dir, 'front.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, lockDeps: { now: () => 0 }, sessionId: 'b' });
    expect(await again.count('A')).toBe(0);
    await again.close();
    s = again;
  });
});
