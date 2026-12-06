// The self-signed certificate of "Serve on the network" (G8): ECDSA P-256, X.509 v3 written by hand (Node has no certificate maker and a dependency is not worth 60 lines).
// Kept in the serve folder (user data), the private key in a file only the user reads. Regenerated when this PC's addresses change or it nears its end.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const len = (n: number) => (n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]));
const der = (tag: number, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(body.length), body]); };
const oid = (s: string) => {
  const [a, b, ...rest] = s.split('.').map(Number) as [number, number, ...number[]];
  const enc = (n: number) => { const o = [n & 0x7f]; for (n >>= 7; n > 0; n >>= 7) o.unshift((n & 0x7f) | 0x80); return o; };
  return der(0x06, Buffer.from([a * 40 + b, ...rest.flatMap(enc)]));
};
const utf8 = (s: string) => der(0x0c, Buffer.from(s, 'utf8'));
const time = (d: Date) => der(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z')); // UTCTime, valid to 2049
const name = (cn: string) => der(0x30, der(0x31, der(0x30, oid('2.5.4.3'), utf8(cn))));
const sigAlg = () => der(0x30, oid('1.2.840.10045.4.3.2')); // ecdsa-with-SHA256
const ext = (id: string, value: Buffer, critical = false) => der(0x30, oid(id), ...(critical ? [der(0x01, Buffer.from([0xff]))] : []), der(0x04, value));

/** The addresses and names a certificate is made for: a DNS name, or an IPv4/IPv6 address. */
export function altNames(names: string[]): Buffer {
  return der(0x30, ...names.map((n) => (net.isIP(n) ? der(0x87, net.isIPv4(n) ? Buffer.from(n.split('.').map(Number)) : ipv6(n)) : der(0x82, Buffer.from(n, 'ascii')))));
}
function ipv6(a: string): Buffer {
  const [head = '', tail = ''] = a.split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const groups = [...h, ...Array(a.includes('::') ? 8 - h.length - t.length : 0).fill('0'), ...t];
  return Buffer.concat(groups.map((g) => Buffer.from(g.padStart(4, '0'), 'hex')));
}

export interface Material { cert: string; key: string }
/** A new certificate valid for `days`, for `names` (the first is the common name). */
export function makeCertificate(names: string[], days = 398, now = new Date()): Material {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const serial = crypto.randomBytes(16); serial[0]! &= 0x7f; serial[0]! |= 0x01;
  const cn = names[0] ?? 'BaseCraft';
  const tbs = der(0x30,
    der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), sigAlg(), name(cn),
    der(0x30, time(new Date(now.getTime() - 3600_000)), time(new Date(now.getTime() + days * 86400_000))), name(cn),
    publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, der(0x30,
      ext('2.5.29.19', der(0x30), true), ext('2.5.29.15', Buffer.from([0x03, 0x02, 0x07, 0x80]), true), // CA false; digitalSignature
      ext('2.5.29.37', der(0x30, oid('1.3.6.1.5.5.7.3.1'))), ext('2.5.29.17', altNames(names)))));
  const sig = crypto.sign('sha256', tbs, { key: privateKey, dsaEncoding: 'der' });
  const cert = der(0x30, tbs, sigAlg(), der(0x03, Buffer.concat([Buffer.from([0]), sig])));
  const pem = (label: string, b: Buffer) => `-----BEGIN ${label}-----\n${b.toString('base64').replace(/(.{64})/g, '$1\n')}\n-----END ${label}-----\n`;
  return { cert: pem('CERTIFICATE', cert), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string };
}

/** The SHA-256 fingerprint a browser shows (colon-separated hexadecimal). */
export const fingerprint = (certPem: string): string => new crypto.X509Certificate(certPem).fingerprint256;

/** Only the user may read the key. The file is made EMPTY first and restricted, and the key is written into it afterwards: it never sits on disk with the folder's rights.
 *  POSIX: created `wx` with mode 0600. Windows: the inherited rights are removed and the current user (by SID) alone is granted; a failure throws (the caller refuses to serve). */
function createKeyFile(file: string): number {
  fs.rmSync(file, { force: true });
  const fd = fs.openSync(file, 'wx', 0o600);
  if (process.platform !== 'win32') return fd;
  try {
    const sys = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
    const sid = /S-1-[0-9-]+/.exec(execFileSync(path.join(sys, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true }))?.[0];
    if (!sid) throw new Error('no user SID');
    execFileSync(path.join(sys, 'icacls.exe'), [file, '/inheritance:r', '/grant:r', `*${sid}:F`], { windowsHide: true, stdio: 'ignore' });
  } catch (e) { fs.closeSync(fd); fs.rmSync(file, { force: true }); throw new Error(`the private key file could not be restricted to your account: ${(e as Error).message}`); }
  return fd;
}

/** The certificate of `dir` when it still covers `names` and has more than 30 days left, else a new one (the old one is replaced). */
export function loadOrCreate(dir: string, names: string[], now = new Date()): Material & { fingerprint: string; created: boolean } {
  const certFile = path.join(dir, 'cert.pem'), keyFile = path.join(dir, 'key.pem'), listFile = path.join(dir, 'cert-names.json');
  try {
    const cert = fs.readFileSync(certFile, 'utf8'), key = fs.readFileSync(keyFile, 'utf8');
    const have = JSON.parse(fs.readFileSync(listFile, 'utf8')) as string[];
    const x = new crypto.X509Certificate(cert);
    if (names.every((n) => have.includes(n)) && new Date(x.validTo).getTime() - now.getTime() > 30 * 86400_000 && x.checkPrivateKey(crypto.createPrivateKey(key))) return { cert, key, fingerprint: x.fingerprint256, created: false };
  } catch { /* none, or unreadable: made again */ }
  const m = makeCertificate(names, 398, now);
  fs.mkdirSync(dir, { recursive: true });
  const fd = createKeyFile(keyFile);
  try { fs.writeFileSync(fd, m.key); } finally { fs.closeSync(fd); }
  fs.writeFileSync(certFile, m.cert);
  fs.writeFileSync(listFile, JSON.stringify(names));
  return { ...m, fingerprint: fingerprint(m.cert), created: true };
}
/** The fingerprint of the certificate on disk, or null (nothing made yet). */
export function storedFingerprint(dir: string): string | null {
  try { return fingerprint(fs.readFileSync(path.join(dir, 'cert.pem'), 'utf8')); } catch { return null; }
}
