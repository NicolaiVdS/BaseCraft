// Load test of the web server (G7): N signed-in sessions over HTTP and WebSocket (no browser) reading, writing and exporting for a while.
// node scripts/web-load.mjs [--sessions 30] [--seconds 180] [--pg postgres://postgres:g7admin@127.0.0.1:15447/postgres]
// Builds the G7 test base on the given PostgreSQL (tables g7_*), starts a server of its own (application accounts), prints latency p50/p95/p99 per operation,
// the server's memory before, at the end and per session, and the errors. Needs `npm run build:web` first.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const N = Number(arg('sessions', 30)), SECONDS = Number(arg('seconds', 180));
const PG = arg('pg', 'postgres://postgres:g7admin@127.0.0.1:15447/postgres');
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bcweb-load-')));
const env = { ...process.env, BASECRAFT_WEB_PG_URL: PG, BASECRAFT_WEB_AUDIT: join(dir, 'users-audit.log') };
delete env.ELECTRON_RUN_AS_NODE;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rss = (pid) => { try { const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }); const m = /"([\d.,\s]+) K"/.exec(out); return m ? Number(m[1].replace(/[^\d]/g, '')) / 1024 : NaN; } catch { try { return Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' })) / 1024; } catch { return NaN; } } };
const tree = (pid) => { try { const out = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${pid} -or $_.ProcessId -eq ${pid} } | Measure-Object WorkingSetSize -Sum).Sum / 1MB`], { encoding: 'utf8' }); return Number(out.trim().replace(',', '.')); } catch { return rss(pid); } };

console.log(`building the base and ${N} accounts...`);
execFileSync(process.execPath, ['scripts/run-ts.mjs', 'tests/e2e-web/make-g7-base.ts', dir], { env, stdio: 'inherit' });
const users = join(dir, 'users.json');
for (let i = 0; i < N; i++) execFileSync(process.execPath, ['out-web/server/main.mjs', 'user', 'add', '--name', `load${i}`, '--roles', 'staff,managers', '--users', users], { env: { ...env, BASECRAFT_WEB_NEW_PASSWORD: `load${i} long password` } });

const log = [];
const proc = spawn(process.execPath, ['out-web/server/main.mjs', '--base', join(dir, 'g7.basecraftr'), '--port', '0', '--python', 'build/python', '--audit', join(dir, 'audit.log'), '--auth', 'app', '--users', users,
  '--maxSessions', String(N + 10), '--callsPerSecond', '500', '--outputsPerMinute', '6000', '--maxExports', '8', '--refresh', '10'], { env: { ...env, BASECRAFT_WEB_DB_USER: 'g7_svc', BASECRAFT_WEB_DB_PASSWORD: 'g7_svc-pw' } });
const url = await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`no start: ${log.join('')}`)), 30000);
  proc.stdout.on('data', (d) => { log.push(String(d)); const m = /http:\/\/[^\s/]+:\d+\//.exec(String(d)); if (m) { clearTimeout(t); resolve(m[0]); } });
  proc.stderr.on('data', (d) => log.push(String(d)));
});
const idle = tree(proc.pid);
console.log(`server up (pid ${proc.pid}), idle memory ${idle.toFixed(0)} MB`);

const lat = { read: [], insert: [], update: [], delete: [], count: [], export: [], login: [] };
const errors = new Map();
let retries = 0;
const err = (what) => errors.set(what, (errors.get(what) ?? 0) + 1);
const pct = (a, p) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const timed = async (kind, f) => { const t = performance.now(); try { const r = await f(); lat[kind].push(performance.now() - t); return r; } catch (e) { err(`${kind}: ${String(e.message ?? e).slice(0, 80)}`); return undefined; } };
const origin = url.replace(/\/$/, '');

async function client(i, stopAt) {
  const user = `load${i}`;
  const r = await timed('login', async () => {
    for (let attempt = 0; ; attempt++) { // a busy server (429: too many sign-ins at once) is retried, as a person would reload
      const res = await fetch(`${url}api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ user, password: `${user} long password` }) });
      if (res.status === 200) return res.headers.get('set-cookie').split(';')[0];
      if (res.status !== 429 || attempt >= 8) throw new Error(`login ${res.status}`);
      retries++; await sleep(1500 + Math.random() * 1500);
    }
  });
  if (!r) return;
  const cookie = r;
  const ws = new WebSocket(`${url.replace('http', 'ws')}ws`, { headers: { cookie, origin } });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); }).catch((e) => err(`ws: ${e.message}`));
  const waiting = new Map(); let n = 0;
  ws.on('message', (d) => { const m = JSON.parse(String(d)); if (typeof m.id === 'number') waiting.get(m.id)?.(m); });
  ws.on('close', () => { if (Date.now() < stopAt) err('socket closed early'); });
  const call = (ch, ...args) => new Promise((resolve, reject) => { const id = ++n; const t = setTimeout(() => reject(new Error('timeout 30s')), 30000); waiting.set(id, (m) => { clearTimeout(t); m.ok ? resolve(m.value) : reject(new Error(m.message)); }); ws.send(JSON.stringify({ id, ch, args })); });
  await call('baseStartup').catch((e) => err(`startup: ${e.message}`));
  const mine = [];
  while (Date.now() < stopAt) {
    await sleep(100 + Math.random() * 500);
    const x = Math.random();
    if (x < 0.40) await timed('read', () => call('rowsPage', 'g7_items', { offset: Math.floor(Math.random() * 20), limit: 50 }));
    else if (x < 0.50) await timed('count', () => call('rowsCount', 'g7_items'));
    else if (x < 0.65) { const v = await timed('insert', () => call('rowsInsert', 'g7_items', { name: `load ${i} ${Date.now()}` })); if (v?.rowid != null) mine.push(v.rowid); }
    else if (x < 0.78) { if (mine.length) await timed('update', () => call('rowsUpdate', 'g7_items', mine[mine.length - 1], { name: `edited ${Date.now()}` })); }
    else if (x < 0.88) { if (mine.length > 3) await timed('delete', () => call('rowsDelete', 'g7_items', [mine.shift()])); }
    else await timed('export', async () => {
      const res = await fetch(`${url}api/export`, { method: 'POST', headers: { 'content-type': 'application/json', origin, cookie }, body: JSON.stringify({ format: Math.random() < 0.5 ? 'csv' : 'csv', source: { ref: { kind: 'table', name: 'g7_items' }, where: 'id <= 200' } }) });
      await res.arrayBuffer();
      if (res.status !== 200) throw new Error(`export ${res.status}`);
    });
  }
  ws.close();
}

const stopAt = Date.now() + SECONDS * 1000;
const peaks = [];
const sampler = setInterval(() => peaks.push(tree(proc.pid)), 5000);
const started = performance.now();
await Promise.all(Array.from({ length: N }, async (_, i) => { await sleep(i * 150); await client(i, stopAt).catch((e) => err(`client: ${e.message}`)); }));
clearInterval(sampler);
const total = performance.now() - started;
const end = tree(proc.pid), peak = Math.max(...peaks, end);
const ops = Object.values(lat).reduce((a, l) => a + l.length, 0);
console.log(`\n${N} sessions, ${SECONDS}s, ${ops} operations (${(ops / (total / 1000)).toFixed(0)}/s)`);
console.log('operation   count     p50     p95     p99    (ms)');
for (const [k, l] of Object.entries(lat)) console.log(`${k.padEnd(10)} ${String(l.length).padStart(6)} ${pct(l, 50).toFixed(0).padStart(7)} ${pct(l, 95).toFixed(0).padStart(7)} ${pct(l, 99).toFixed(0).padStart(7)}`);
console.log(`memory (server process + children): idle ${idle.toFixed(0)} MB, peak ${peak.toFixed(0)} MB, end ${end.toFixed(0)} MB => about ${((peak - idle) / N).toFixed(0)} MB per session`);
console.log(`sign-in retries after a 429: ${retries}`);
console.log(`errors: ${errors.size ? '' : 'none'}`); for (const [k, v] of errors) console.log(`  ${v} x ${k}`);
proc.kill();
await new Promise((r) => proc.once('exit', r));
rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
process.exit(errors.size ? 1 : 0);
