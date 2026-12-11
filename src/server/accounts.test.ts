import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scryptSync } from 'node:crypto';
import { accountKey, Accounts, checkPassword, hashPassword, needsRehash } from './accounts';
import { line } from './audit';
import { Bucket, ipBucket, ipPrefix, LoginThrottle } from './limits';

let dir: string, file: string;
beforeEach(() => { dir = fs.mkdtempSync(join(os.tmpdir(), 'bcusers-')); file = join(dir, 'users.json'); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('application accounts', () => {
  it('hashes with scrypt (2^17), a fresh salt each time, and checks in constant shape', async () => {
    const h = await hashPassword('correct horse');
    expect(h).toMatch(/^scrypt\$131072\$8\$1\$/);
    expect(h).not.toContain('correct horse');
    expect(await hashPassword('correct horse')).not.toBe(h);
    expect(await checkPassword('correct horse', h)).toBe(true);
    expect(await checkPassword('correct horsf', h)).toBe(false);
    expect(await checkPassword('x', undefined)).toBe(false);
    expect(await checkPassword('x', 'scrypt$1$1$1$AA==$AA==')).toBe(false);
    expect(await checkPassword('x', 'garbage')).toBe(false);
  });
  it('adds, signs in, changes roles and password, disables, removes', async () => {
    const a = new Accounts(file);
    await a.add('Ana', 'long enough pw', ['sales']);
    await expect(a.add('ANA', 'long enough pw', [])).rejects.toThrow('already exists');
    await expect(a.add('Bob', 'short', [])).rejects.toThrow('at least 10');
    expect((await a.verify('ana', 'long enough pw'))?.roles).toEqual(['sales']);
    expect(await a.verify('ana', 'wrong password!')).toBeNull();
    expect(await a.verify('nobody', 'long enough pw')).toBeNull();
    a.setRoles('Ana', ['sales', 'hr']);
    expect(a.rolesOf('ANA')).toEqual(['sales', 'hr']);
    await a.setPassword('ana', 'another long pw');
    expect(await a.verify('ana', 'long enough pw')).toBeNull();
    expect(await a.verify('ana', 'another long pw')).not.toBeNull();
    a.setDisabled('ana', true);
    expect(await a.verify('ana', 'another long pw')).toBeNull();
    expect(a.rolesOf('ana')).toEqual([]);
    expect(JSON.stringify(a.list())).not.toContain('scrypt');
    a.remove('ana');
    expect(a.list()).toEqual([]);
    expect(() => a.remove('ana')).toThrow('does not exist');
  });
  it('a login with no password only carries roles (database accounts)', async () => {
    const a = new Accounts(file);
    await a.add('dbuser', null, ['sales']);
    expect(a.rolesOf('DBUSER')).toEqual(['sales']);
    expect(await a.verify('dbuser', '')).toBeNull();
  });
  it('sees an edit made while it runs, refuses a damaged file, never overwrites it', async () => {
    const a = new Accounts(file);
    await a.add('ana', 'long enough pw', []);
    const b = new Accounts(file);
    expect(b.find('ana')).toBeDefined();
    await new Promise((r) => setTimeout(r, 20));
    await a.add('bob', 'long enough pw', []);
    expect(b.find('bob')).toBeDefined();
    fs.writeFileSync(file, '{ not json');
    const c = new Accounts(file);
    expect(await c.verify('ana', 'long enough pw')).toBeNull();
    await expect(c.add('eve', 'long enough pw', [])).rejects.toThrow('does not read');
    expect(fs.readFileSync(file, 'utf8')).toBe('{ not json');
  });
  it('the file is private (0600) where the system has modes', async () => {
    await new Accounts(file).add('ana', 'long enough pw', []);
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });
});

describe('account names and old hashes', () => {
  it('one canonical key: NFKC, trimmed, folded', () => { expect(accountKey(' ＡNA ')).toBe('ana'); expect(accountKey('Éric')).toBe(accountKey('Éric')); });
  it('a database login takes the roles of the exact name only', async () => {
    const a = new Accounts(file);
    await a.add('bob', null, ['sales']);
    expect(a.rolesOfLogin('bob')).toEqual(['sales']);
    expect(a.rolesOfLogin('Bob')).toEqual([]); expect(a.rolesOfLogin('BOB')).toEqual([]);
  });
  it('rehashes a weaker hash at the next good sign-in', async () => {
    const a = new Accounts(file);
    await a.add('ana', 'long enough pw', []);
    const salt = Buffer.alloc(16, 1);
    const old = `scrypt$16384$8$1$${salt.toString('base64')}$${scryptSync('long enough pw', salt, 32, { N: 16384, r: 8, p: 1 }).toString('base64')}`;
    const j = JSON.parse(fs.readFileSync(file, 'utf8')); j.users[0].hash = old; fs.writeFileSync(file, JSON.stringify(j));
    expect(needsRehash(old)).toBe(true);
    expect(await a.verify('ana', 'long enough pw')).not.toBeNull();
    expect(needsRehash(JSON.parse(fs.readFileSync(file, 'utf8')).users[0].hash)).toBe(false);
    expect(await a.verify('ana', 'long enough pw')).not.toBeNull();
  });
  it('two writers do not lose each other\'s change (lock file)', async () => {
    const a = new Accounts(file), b = new Accounts(file);
    await Promise.all([a.add('u1', null, []), b.add('u2', null, [])]);
    expect(new Accounts(file).list().map((u) => u.name).sort()).toEqual(['u1', 'u2']);
  });
});

describe('limits and audit', () => {
  const opts = { perIp: 3, windowMs: 1000, perAccount: 2, lockMs: 5000, maxKeys: 4, maxInFlight: 3, maxDelayMs: 8000 };
  it('counts an attempt when it starts: parallel guesses cannot all run before the first answer', () => {
    const l = new LoginThrottle(() => 0, { ...opts, perAccount: 3, perIp: 100, maxInFlight: 100 });
    const results = Array.from({ length: 6 }, () => l.begin('1.1.1.1', 'ana'));
    expect(results.filter((r) => r === null).length).toBe(3);
    expect(results.filter((r) => r === 'account').length).toBe(3);
  });
  it('refunds a success, caps the logins in flight, and cancels what was not an attempt', () => {
    const l = new LoginThrottle(() => 0, opts);
    expect(l.begin('1.1.1.1', 'a')).toBeNull(); l.end('1.1.1.1', 'a', true);
    expect(l.begin('1.1.1.1', 'a')).toBeNull(); l.end('1.1.1.1', 'a', true);
    expect(l.begin('1.1.1.1', 'a')).toBeNull(); // still allowed: successes were refunded
    l.cancel('1.1.1.1', 'a');
    expect([l.begin('2.2.2.2', 'x'), l.begin('3.3.3.3', 'y'), l.begin('4.4.4.4', 'z'), l.begin('5.5.5.5', 'w')]).toEqual([null, null, null, 'busy']);
  });
  it('locks an account per network, not for everybody; a network that signed in before is not stopped by the delay others cause', () => {
    let t = 0;
    const l = new LoginThrottle(() => t, opts);
    l.begin('10.0.0.5', 'ana'); l.end('10.0.0.5', 'ana', true); // the owner signs in from 10.0.0.x
    for (let i = 0; i < 2; i++) { l.begin('9.9.9.1', 'ana'); l.end('9.9.9.1', 'ana', false); t += 100; }
    expect(l.begin('9.9.9.77', 'ana')).toBe('account'); // the attacker's /24 is locked
    expect(l.begin('10.0.0.6', 'ana')).toBeNull(); // the owner's network is not
    l.end('10.0.0.6', 'ana', true);
    t = 10_000;
    expect(l.begin('9.9.9.9', 'ana')).toBeNull(); // no permanent lock
  });
  it('an attacker failing from one network does not keep the owner, on another, from signing in with the right password', () => {
    let t = 0;
    const l = new LoginThrottle(() => t, { ...opts, perAccount: 100, perIp: 100, maxInFlight: 100 });
    for (let i = 0; i < 10; i++) { expect(l.begin('9.9.9.1', 'ana')).toBeNull(); l.end('9.9.9.1', 'ana', false); t += 8000; }
    expect(l.begin('9.9.9.1', 'ana')).toBeNull(); l.end('9.9.9.1', 'ana', false); // the attacker is slowed
    expect(l.begin('9.9.9.2', 'ana')).toBe('account');
    expect(l.begin('10.0.0.5', 'ana')).toBeNull(); // the owner, from a network that never failed, signs in at once
    l.end('10.0.0.5', 'ana', true);
  });
  it('delays an account more after each consecutive failure, never past the cap', () => {
    let t = 0;
    const l = new LoginThrottle(() => t, { ...opts, perAccount: 100, perIp: 100, maxInFlight: 100 });
    for (const wait of [1000, 2000, 4000, 8000, 8000]) {
      expect(l.begin('1.2.3.4', 'ana')).toBeNull(); l.end('1.2.3.4', 'ana', false);
      t += wait - 1; expect(l.begin('1.2.3.9', 'ana')).toBe('account'); // the same network
      t += 1; // the delay is over
    }
  });
  it('keeps its tables bounded and keys networks (v4 /24, v6 /64)', () => {
    const l = new LoginThrottle(() => 0, { ...opts, maxInFlight: 1000, perIp: 1000 });
    for (let i = 0; i < 50; i++) { l.begin(`10.${i}.0.1`, `u${i}`); l.end(`10.${i}.0.1`, `u${i}`, false); }
    expect((l as unknown as { ips: Map<string, unknown> }).ips.size).toBeLessThanOrEqual(4);
    expect(ipPrefix('1.2.3.4')).toBe('1.2.3'); expect(ipPrefix('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2'); expect(ipPrefix('::ffff:1.2.3.4')).toBe('1.2.3'); expect(ipPrefix('2001:db8::1')).toBe('2001:db8:0:0');
  });
  it('the per-address limit counts an IPv4 address alone and a whole IPv6 /64 together', () => {
    expect(ipBucket('1.2.3.4')).toBe('1.2.3.4'); expect(ipBucket('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(ipBucket('2001:db8:1:2:aaaa::1')).toBe(ipBucket('2001:db8:1:2:bbbb:cccc::9')); expect(ipBucket('2001:db8:1:3::1')).not.toBe(ipBucket('2001:db8:1:2::1'));
    const l = new LoginThrottle(() => 0, { ...opts, maxInFlight: 1000, perIp: 3, perAccount: 1000 });
    for (let i = 0; i < 3; i++) { expect(l.begin(`2001:db8:1:2:${i}::1`, `u${i}`)).toBeNull(); l.end(`2001:db8:1:2:${i}::1`, `u${i}`, false); }
    expect(l.begin('2001:db8:1:2:ffff::1', 'z')).toBe('address');
    expect(l.begin('1.2.3.5', 'z')).toBeNull(); // another IPv4 address is another bucket
  });
  it('a bucket lets a burst through then the rate', () => {
    let t = 0;
    const b = new Bucket(10, 3, () => t);
    expect([b.take(), b.take(), b.take(), b.take()]).toEqual([true, true, true, false]);
    t = 100;
    expect([b.take(), b.take()]).toEqual([true, false]);
  });
  it('an audit line is one JSON object: a hostile name cannot forge another line', () => {
    const l = line({ ev: 'login.failed', user: 'ana"}\n{"ev":"login.ok"', ip: '1.2.3.4' }, new Date(0));
    expect(l.split('\n').length).toBe(2);
    expect(JSON.parse(l)).toMatchObject({ t: '1970-01-01T00:00:00.000Z', ev: 'login.failed', user: 'ana"}\n{"ev":"login.ok"' });
    expect(JSON.parse(line({ ev: 'x', user: 'a'.repeat(500) })).user.length).toBe(203);
  });
});
