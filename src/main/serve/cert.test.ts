import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fingerprint, loadOrCreate, makeCertificate, storedFingerprint } from './cert';

const dirs: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(join(os.tmpdir(), 'bccert-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe('the self-signed certificate', () => {
  it('is a valid X.509 for the names and addresses given, signed by its own key', () => {
    const m = makeCertificate(['pc-ana', 'localhost', '127.0.0.1', '192.168.1.20', '::1']);
    const x = new crypto.X509Certificate(m.cert);
    expect(x.subject).toBe('CN=pc-ana');
    expect(x.subjectAltName).toBe('DNS:pc-ana, DNS:localhost, IP Address:127.0.0.1, IP Address:192.168.1.20, IP Address:0:0:0:0:0:0:0:1');
    expect(x.verify(x.publicKey)).toBe(true); // self-signed
    expect(x.checkPrivateKey(crypto.createPrivateKey(m.key))).toBe(true);
    expect(x.ca).toBe(false);
    expect(x.checkHost('localhost')).toBe('localhost');
    expect(x.checkIP('192.168.1.20')).toBe('192.168.1.20');
    expect(fingerprint(m.cert)).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });
  it('carries a TLS server (a client trusting it as its authority connects)', async () => {
    const m = makeCertificate(['localhost', '127.0.0.1']);
    const s = https.createServer({ key: m.key, cert: m.cert }, (_q, r) => r.end('hi'));
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const port = (s.address() as { port: number }).port;
    const body = await new Promise<string>((resolve, reject) => https.get({ host: '127.0.0.1', port, ca: m.cert, servername: 'localhost' }, (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve(d)); }).on('error', reject));
    s.close();
    expect(body).toBe('hi');
  });
  it('is kept while it covers the addresses, made again when one is new', () => {
    const d = tmp();
    const a = loadOrCreate(d, ['pc', 'localhost']);
    expect(a.created).toBe(true);
    expect(fs.existsSync(join(d, 'key.pem'))).toBe(true);
    if (process.platform !== 'win32') expect(fs.statSync(join(d, 'key.pem')).mode & 0o077).toBe(0);
    else { // the inherited rights are gone: no group of users can read the key
      const acl = execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'), [join(d, 'key.pem')], { encoding: 'utf8' });
      expect(acl).not.toMatch(/Everyone|BUILTIN\Users|Authenticated Users/);
    }
    const b = loadOrCreate(d, ['localhost']);
    expect(b.created).toBe(false);
    expect(b.fingerprint).toBe(a.fingerprint);
    expect(storedFingerprint(d)).toBe(a.fingerprint);
    const c = loadOrCreate(d, ['pc', 'localhost', '10.0.0.5']);
    expect(c.created).toBe(true);
    expect(c.fingerprint).not.toBe(a.fingerprint);
  });
  it('is made again 30 days before its end', () => {
    const d = tmp();
    loadOrCreate(d, ['pc']);
    expect(loadOrCreate(d, ['pc'], new Date(Date.now() + 300 * 86400_000)).created).toBe(false);
    expect(loadOrCreate(d, ['pc'], new Date(Date.now() + 380 * 86400_000)).created).toBe(true);
  });
  it('is made again when the key file does not match', () => {
    const d = tmp();
    loadOrCreate(d, ['pc']);
    fs.writeFileSync(join(d, 'key.pem'), makeCertificate(['x']).key);
    expect(loadOrCreate(d, ['pc']).created).toBe(true);
  });
});
