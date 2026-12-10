import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs, { existsSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireLock, BEAT_MIN_MS, keepAlive, lockPathFor, peekLock, releaseIfOurs, takeOverStaleLock, type HeldLock, type LockInfo, type LockResult } from './lock';

type HeldByOther = Extract<LockResult, { status: 'heldByOther' }>;

let dir: string;
let p: string;
let t = 0;
const now = () => t;
const held = (r: LockResult): HeldLock => {
  if (r.status !== 'acquired') throw new Error('not acquired: ' + r.status);
  return r.lock;
};
const overwriteLock = (basePath: string, info: Partial<LockInfo>) =>
  writeFileSync(lockPathFor(basePath), JSON.stringify(info), 'utf8');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bclock-'));
  p = path.join(dir, 'test.basecraft');
  t = 0;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('lock', () => {
  it('acquires and records holder', () => { const r = acquireLock(p, 's1', { now }); expect(r.status).toBe('acquired'); expect(JSON.parse(readFileSync(lockPathFor(p), 'utf8'))).toMatchObject({ sessionId: 's1', pid: process.pid }); });
  it('second acquirer sees fresh holder', () => { acquireLock(p, 's1', { now }); t = 5_000; expect(acquireLock(p, 's2', { now })).toMatchObject({ status: 'heldByOther', stale: false, info: { sessionId: 's1' } }); });
  it('stale after 30 s without heartbeat', () => { acquireLock(p, 's1', { now }); t = 31_000; expect(acquireLock(p, 's2', { now })).toMatchObject({ stale: true }); });
  it('heartbeat keeps it fresh', () => { const l = held(acquireLock(p, 's1', { now })); t = 20_000; l.heartbeat(); t = 40_000; expect(acquireLock(p, 's2', { now })).toMatchObject({ stale: false }); });
  it('take-over only replaces the observed lock', () => {
    acquireLock(p, 's1', { now }); t = 31_000; const r = acquireLock(p, 's2', { now }) as HeldByOther;
    overwriteLock(p, { ...r.info, sessionId: 's3' });
    expect(takeOverStaleLock(p, r.info, 's2', { now }).status).toBe('heldByOther');
  });
  it('take-over succeeds on the observed stale lock', () => {
    acquireLock(p, 's1', { now }); t = 31_000; const r = acquireLock(p, 's2', { now }) as HeldByOther;
    const l = held(takeOverStaleLock(p, r.info, 's2', { now }));
    expect(l.info.sessionId).toBe('s2');
    expect(JSON.parse(readFileSync(lockPathFor(p), 'utf8')).sessionId).toBe('s2');
  });
  it('heartbeat detects loss; release keeps foreign lock', () => {
    const l = held(acquireLock(p, 's1', { now })); overwriteLock(p, { sessionId: 's9' });
    expect(l.heartbeat()).toBe('lost'); l.release(); expect(existsSync(lockPathFor(p))).toBe(true);
  });
  it('release removes own lock', () => {
    const l = held(acquireLock(p, 's1', { now })); l.release(); expect(existsSync(lockPathFor(p))).toBe(false); l.release();
  });
  it('read-only location gives cannotLock', () => {
    const writeExclusive = () => { throw Object.assign(new Error('ro'), { code: 'EROFS' }); };
    expect(acquireLock(p, 's1', { now, writeExclusive })).toMatchObject({ status: 'cannotLock', reason: 'EROFS' });
  });
  it.each(['', 'not json{'])('unreadable lock %j is stale and can be taken over', (content) => {
    writeFileSync(lockPathFor(p), content);
    const r = acquireLock(p, 's2', { now }) as HeldByOther;
    expect(r).toMatchObject({ status: 'heldByOther', stale: true });
    expect(takeOverStaleLock(p, r.info, 's2', { now }).status).toBe('acquired');
    expect(JSON.parse(readFileSync(lockPathFor(p), 'utf8')).sessionId).toBe('s2');
  });
  it('heartbeat returns ok and refreshes the file', () => {
    const l = held(acquireLock(p, 's1', { now })); t = 10_000;
    expect(l.heartbeat()).toBe('ok');
    expect(JSON.parse(readFileSync(lockPathFor(p), 'utf8')).heartbeatAt).toBe(new Date(10_000).toISOString());
  });
  it('heartbeat returns lost when the write fails', () => {
    const writeInPlace = () => { throw Object.assign(new Error('io'), { code: 'EIO' }); };
    const l = held(acquireLock(p, 's1', { now, writeInPlace })); t = BEAT_MIN_MS; // a beat less than BEAT_MIN_MS after the last writes nothing, so cannot fail
    expect(l.heartbeat()).toBe('lost');
  });
  it('a heartbeat within BEAT_MIN_MS of the last beat writes nothing, yet sees a lock taken or deleted', () => {
    const writes: string[] = [];
    const writeInPlace = (lp: string, data: string) => { writes.push(data); writeFileSync(lp, data, { flag: 'r+' }); };
    const l = held(acquireLock(p, 's1', { now, writeInPlace })); t = 1_000;
    expect(l.heartbeat()).toBe('ok');
    expect(writes).toEqual([]);
    expect(JSON.parse(readFileSync(lockPathFor(p), 'utf8')).heartbeatAt).toBe(new Date(0).toISOString());
    t = BEAT_MIN_MS;
    expect(l.heartbeat()).toBe('ok');
    expect(writes).toHaveLength(1);
    t = BEAT_MIN_MS + 500;
    writeFileSync(lockPathFor(p), JSON.stringify({ user: 'u', host: 'h', pid: 1, sessionId: 'other', heartbeatAt: new Date(t).toISOString() }));
    expect(l.heartbeat()).toBe('lost');
    unlinkSync(lockPathFor(p));
    expect(l.heartbeat()).toBe('lost');
  });
  it('take-over refused when the holder heartbeats after the observation', () => {
    const l = held(acquireLock(p, 's1', { now })); t = 31_000;
    const r = acquireLock(p, 's2', { now }) as HeldByOther; expect(r.stale).toBe(true);
    l.heartbeat();
    expect(takeOverStaleLock(p, r.info, 's2', { now })).toMatchObject({ status: 'heldByOther', stale: false });
    expect(JSON.parse(readFileSync(lockPathFor(p), 'utf8')).sessionId).toBe('s1');
  });
  it('take-over refused on a lock that cannot be read', () => {
    acquireLock(p, 's1', { now }); t = 31_000;
    const r = acquireLock(p, 's2', { now }) as HeldByOther;
    const readText = () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
    expect(takeOverStaleLock(p, r.info, 's2', { now, readText }).status).toBe('heldByOther');
    expect(existsSync(lockPathFor(p))).toBe(true);
  });
  it('take-over with a copied info on a fresh lock is refused', () => {
    acquireLock(p, 's1', { now }); t = 5_000;
    const r = acquireLock(p, 's2', { now }) as HeldByOther;
    expect(takeOverStaleLock(p, { ...r.info }, 's2', { now })).toMatchObject({ status: 'heldByOther', stale: false });
    expect(JSON.parse(readFileSync(lockPathFor(p), 'utf8')).sessionId).toBe('s1');
  });
  it('peekLock shows the holder without touching the lock', () => {
    expect(peekLock(p, { now })).toBeNull();
    acquireLock(p, 's1', { now });
    expect(peekLock(p, { now })).toMatchObject({ status: 'heldByOther', stale: false, info: { sessionId: 's1' } });
    t = 31_000;
    const v = peekLock(p, { now })!;
    expect(v.stale).toBe(true);
    expect(takeOverStaleLock(p, v.info, 's2', { now }).status).toBe('acquired');
  });
  it('acquire adopts our own lock (a restarted data process), rewriting the heartbeat', () => {
    acquireLock(p, 'S1', { now }); t = 31_000;
    const l = held(acquireLock(p, 'S1', { now }));
    expect(Date.parse(JSON.parse(readFileSync(lockPathFor(p), 'utf8')).heartbeatAt)).toBe(31_000);
    expect(acquireLock(p, 'S2', { now })).toMatchObject({ status: 'heldByOther', stale: false });
    expect(l.heartbeat()).toBe('ok');
  });
  it('adoption rewrites the lock in place, padded to its old length (never truncated then written)', () => {
    const lp = lockPathFor(p);
    writeFileSync(lp, JSON.stringify({ user: 'u'.repeat(80), host: 'h'.repeat(80), pid: 123456789012, sessionId: 'S1', heartbeatAt: new Date(0).toISOString() }));
    const before = readFileSync(lp).length;
    const writes: string[] = [];
    const writeInPlace = (path: string, data: string) => { writes.push(data); writeFileSync(path, data, { flag: 'r+' }); };
    held(acquireLock(p, 'S1', { now, writeInPlace }));
    expect(writes).toHaveLength(1);
    expect(readFileSync(lp).length).toBe(before); // shorter: padded with spaces
    expect(JSON.parse(readFileSync(lp, 'utf8'))).toMatchObject({ sessionId: 'S1', pid: process.pid });
    expect(keepAlive(p, 'S1', { now })).toBe('ok');
    expect(JSON.parse(readFileSync(lp, 'utf8')).sessionId).toBe('S1');
  });
  it('a holder silent for long beats only if nobody is taking its lock over', () => {
    const late = () => now() + 40_000, guard = `${lockPathFor(p)}.takeover`;
    const held = acquireLock(p, 'S1', { now }) as { lock: HeldLock };
    const before = fs.readFileSync(lockPathFor(p), 'utf8');
    fs.writeFileSync(guard, '1');   // another process is taking the lock over
    expect(held.lock.heartbeat()).toBe('ok');   // beaten a moment ago: nothing to write
    expect(keepAlive(p, 'S1', { now: late })).toBe('lost');
    expect(fs.readFileSync(lockPathFor(p), 'utf8')).toBe(before);
    fs.rmSync(guard);
    expect(keepAlive(p, 'S1', { now: late })).toBe('ok');   // a PC that slept: still ours, nobody took it
    expect(fs.readFileSync(lockPathFor(p), 'utf8')).not.toBe(before);
    expect(fs.existsSync(guard)).toBe(false);
  });
  it('keepAlive beats only our lock', () => {
    acquireLock(p, 'S1', { now }); t = 20_000;
    expect(keepAlive(p, 'S1', { now })).toBe('ok');
    expect(keepAlive(p, 'S2', { now })).toBe('lost');
    t = 40_000;
    expect(acquireLock(p, 'S2', { now })).toMatchObject({ status: 'heldByOther', stale: false, info: { sessionId: 'S1', pid: process.pid } });
    fs.unlinkSync(lockPathFor(p));
    expect(keepAlive(p, 'S1', { now })).toBe('lost');
  });
  it('releaseIfOurs removes only our lock', () => {
    acquireLock(p, 'S1', { now });
    releaseIfOurs(p, 'S2'); expect(existsSync(lockPathFor(p))).toBe(true);
    releaseIfOurs(p, 'S1'); expect(existsSync(lockPathFor(p))).toBe(false);
    releaseIfOurs(p, 'S1');
  });
});

// R13: a lock written by another host is judged on OUR clock, from the first time we saw its bytes (clocks may disagree).
describe("stale on the reader's own clock", () => {
  const deps = { now, hostname: () => 'A', pidAlive: () => true, user: () => 'u', local: () => true };
  const iso = (ms: number) => new Date(ms).toISOString();
  const writeLock = (host: string, heartbeatAt: number) => overwriteLock(p, { user: 'u', host, pid: 1, sessionId: 's9', heartbeatAt: iso(heartbeatAt) });
  beforeEach(() => { t = 1_000_000; });

  it('another host ahead of our clock is live while it beats', () => {
    writeLock('B', t + 10 * 60_000);
    expect(peekLock(p, deps)!.stale).toBe(false);
    t += 20_000; writeLock('B', t + 10 * 60_000); t += 20_000;
    expect(peekLock(p, deps)!.stale).toBe(false);
  });
  it('another host behind our clock is live while it beats', () => {
    writeLock('B', t - 10 * 60_000);
    expect(peekLock(p, deps)!.stale).toBe(false); // the old rule said stale
    t += 25_000; writeLock('B', t - 10 * 60_000); t += 25_000;
    expect(peekLock(p, deps)!.stale).toBe(false);
  });
  it('another host that stops beating is stale after 30 s of our clock', () => {
    writeLock('B', t + 10 * 60_000); peekLock(p, deps);
    t += 29_000; expect(peekLock(p, deps)!.stale).toBe(false);
    t += 2_000; expect(peekLock(p, deps)!.stale).toBe(true);
    expect(takeOverStaleLock(p, peekLock(p, deps)!.info, 'me', deps).status).toBe('acquired');
  });
  it("a take-over of another host's lock first seen now is refused: not observed for 30 s yet", () => {
    writeLock('B', 0);
    expect(takeOverStaleLock(p, peekLock(p, { now, hostname: () => 'A' })!.info, 'me', { now, hostname: () => 'A' }).status).toBe('heldByOther');
  });
  it('our own host keeps the clock rule', () => {
    writeLock('A', t - 31_000); expect(peekLock(p, deps)!.stale).toBe(true);
    writeLock('A', t - 5_000); expect(peekLock(p, deps)!.stale).toBe(false);
  });
  // db-tools-02: a crash, then a restart at once
  it("this PC's lock whose process is gone is stale at once and taken over by the acquire itself", () => {
    writeLock('A', t - 1_000);
    const dead = { ...deps, pidAlive: () => false };
    expect(peekLock(p, dead)!.stale).toBe(true);
    const r = acquireLock(p, 'me', dead);
    expect(r.status).toBe('acquired');
    expect(JSON.parse(readFileSync(lockPathFor(p), 'utf8')).sessionId).toBe('me');
  });
  it('the shortcut is for a local disk and the same user only: on a share, or another user, the heartbeat rule stays', () => {
    writeLock('A', t - 1_000);
    const dead = { ...deps, pidAlive: () => false };
    expect(acquireLock(p, 'me', { ...dead, local: () => false })).toMatchObject({ status: 'heldByOther', stale: false });
    expect(acquireLock(p, 'me', { ...dead, user: () => 'someone else' })).toMatchObject({ status: 'heldByOther', stale: false });
  });
  // one take-over at a time: a guard file made exclusively; the loser never removes a lock, a guard whose maker died is moved away
  it('a take-over in progress (guard held) leaves the lock alone and the caller without it', () => {
    writeLock('A', t - 1_000);
    const dead = { ...deps, pidAlive: () => false };
    const seen = peekLock(p, dead)!;
    writeFileSync(`${lockPathFor(p)}.takeover`, '1');
    expect(takeOverStaleLock(p, seen.info, 'me', dead).status).toBe('heldByOther');
    expect(JSON.parse(readFileSync(lockPathFor(p), 'utf8')).sessionId).toBe('s9');
  }, 15_000);
  it('a guard left by a dead taker is moved away after 10 s and the take-over goes on', () => {
    writeLock('A', t - 1_000);
    const dead = { ...deps, pidAlive: () => false };
    const seen = peekLock(p, dead)!;
    const g = `${lockPathFor(p)}.takeover`;
    writeFileSync(g, '1');
    const old = new Date(Date.now() - 60_000); utimesSync(g, old, old);
    expect(takeOverStaleLock(p, seen.info, 'me', dead).status).toBe('acquired');
    expect(existsSync(g)).toBe(false);
  });
  it("a living process's lock is never taken over, nor another computer's", () => {
    writeLock('A', t - 1_000);
    expect(acquireLock(p, 'me', deps)).toMatchObject({ status: 'heldByOther', stale: false });
    writeLock('B', t - 1_000);
    expect(acquireLock(p, 'me', { ...deps, pidAlive: () => false })).toMatchObject({ status: 'heldByOther', stale: false });
  });
  it('the host we write is the injected one, so our own lock is judged on one clock', () => {
    acquireLock(p, 's1', deps); t += 31_000;
    expect(JSON.parse(readFileSync(lockPathFor(p), 'utf8')).host).toBe('A');
    expect(peekLock(p, deps)!.stale).toBe(true);
  });
  it('a lock that cannot be read stays stale at once, and is not removed by the take-over', () => {
    writeLock('A', t);
    const seen = peekLock(p, deps)!;
    const readText = () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
    expect(takeOverStaleLock(p, seen.info, 'me', { ...deps, readText })).toMatchObject({ status: 'heldByOther', stale: true });
    expect(existsSync(lockPathFor(p))).toBe(true);
  });
});
