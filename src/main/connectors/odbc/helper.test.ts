import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromWire, toWire } from './charset';
import { openHelper, wire } from './helper';

// A stand-in for bc-odbc: answers `open`, echoes `echo`'s bytes back, fails `boom` with a driver-like error carrying the
// password, never answers `hang`, exits on `quit`.
const FAKE = `import readline from 'node:readline';
for await (const line of readline.createInterface({ input: process.stdin })) {
  const r = JSON.parse(line);
  const send = (o) => process.stdout.write(JSON.stringify({ id: r.id, ...o }).replace(/[\\u007f-\\uffff]/g, (c) => '\\\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\\n');
  if (r.op === 'open') send(r.connection.includes('bad') ? { error: { state: '08001', native: 1, message: 'cannot open ' + r.connection } }
    : { ok: true, dbms: 'Fake\\u00e9', version: '1', quote: '"', txn: true, absolute: false, nullsLow: true, functions: { string: 4 }, likeEscape: false });
  else if (r.op === 'echo') send({ ok: true, bytes: r.bytes });
  else if (r.op === 'boom') send({ error: { state: '42S02', native: 7, message: 'no table, PWD=s3cret' } });
  else if (r.op === 'drop') send({ error: { state: '08S01', native: 0, message: 'link failure' } });
  else if (r.op === 'garble') process.stdout.write('{"id":' + r.id + ',"ok":tr\\n');
  else if (r.op === 'quit') process.exit(0);
}
`;
let dir: string; let fake: string[];
const conn = Buffer.from('DSN=x;PWD=s3cret');
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcfakehelper-'));
  fs.writeFileSync(path.join(dir, 'fake.mjs'), FAKE);
  fake = [process.execPath, path.join(dir, 'fake.mjs')];
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('ODBC helper client', () => {
  it('writes plain-ASCII JSON: every character past ASCII escaped', () => {
    expect(wire({ s: 'aé\u0000' })).toBe('{"s":"a\\u00e9\\u0000"}');
  });
  it('opens, decodes the driver info, and matches answers to requests; bytes travel whole', async () => {
    const h = await openHelper(fake, conn, ['s3cret']);
    expect(h.info).toEqual({ dbms: 'Fakeé', version: '1', quote: '"', txn: true, absolute: false, nullsLow: true, functions: { string: 4 }, likeEscape: false });
    const b = Buffer.from([0, 10, 0x1f, 0xe5, 0xff]);
    const [x, y] = await Promise.all([h.call<{ bytes: string }>('echo', { bytes: toWire(b) }), h.call<{ bytes: string }>('echo', { bytes: 'z' })]);
    expect(fromWire(x.bytes)).toEqual(b);
    expect(y.bytes).toBe('z');
    h.kill();
  });
  it('a driver error is bc:serverError|<state>|<message>, the password masked', async () => {
    const h = await openHelper(fake, conn, ['s3cret']);
    await expect(h.call('boom')).rejects.toThrow('bc:serverError|42S02|no table, PWD=***');
    await expect(h.call('boom')).rejects.not.toHaveProperty('lost');
    await expect(h.call('drop')).rejects.toMatchObject({ lost: true }); // SQLSTATE 08xxx: the link, as R11 reads it
    h.kill();
  });
  it('a failed open rejects, masked; a missing program is bc:odbc|unavailable', async () => {
    await expect(openHelper(fake, Buffer.from('DSN=bad;PWD=s3cret'), ['s3cret'])).rejects.toThrow('bc:serverError|08001|cannot open DSN=bad;PWD=***');
    await expect(openHelper(['/no/such/bc-odbc'], conn)).rejects.toThrow('bc:odbc|unavailable|/no/such/bc-odbc');
  });
  it('the helper ending rejects what waits as lost; kill rejects with the given error', async () => {
    const h = await openHelper(fake, conn);
    const waiting = h.call('hang');
    void h.call('quit').catch(() => undefined);
    await expect(waiting).rejects.toMatchObject({ lost: true });
    await expect(h.call('echo', { bytes: 'a' })).rejects.toMatchObject({ lost: true });
    const g = await openHelper(fake, conn);
    await expect(g.call('garble')).rejects.toMatchObject({ lost: true, message: 'the ODBC helper answered: {"id":2,"ok":tr' });
    const k = await openHelper(fake, conn);
    const w = k.call('hang');
    k.kill(new Error('bc:cancelled'));
    await expect(w).rejects.toThrow('bc:cancelled');
    // a later call never left: a lost connection RemoteSources may open again, never the Stop again
    await expect(k.call('echo', { bytes: 'a' })).rejects.toMatchObject({ lost: true, unsent: true });
  });
});
