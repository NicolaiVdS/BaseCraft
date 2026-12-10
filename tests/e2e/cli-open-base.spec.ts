// basecraft-cli and the running application on the same base: a script refuses a base the application holds, at the start, and says who holds
// it; the application opened on a base while a script runs finds it held (read-only); nothing is lost either way.
import { test, expect } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BasecraftApi } from '../../src/shared/api';
import { acquireLock } from '../../src/main/db/lock';
import { launchApp, seedBase } from './helpers';

const cli = (...args: string[]) => spawnSync(process.execPath, ['out/cli/basecraft-cli.mjs', ...args], { encoding: 'utf8' });
const state = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.base.state());
const count = (base: string, table: string): number => { const db = new DatabaseSync(base, { readOnly: true }); try { return Number((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n); } finally { db.close(); } };

test('a script refuses a base the application holds, at the start; once the application is closed it runs', async () => {
  test.setTimeout(120000);
  const base = seedBase('held.basecraft');
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-cli-open-'));
  const spec = join(dir, 's.json');
  writeFileSync(spec, JSON.stringify([{ op: 'table.create', name: 'T', fields: [{ name: 'ID', type: 'autoNumber' }] }]));
  const a = await launchApp({ args: [base] });
  try {
    const r = cli('script', spec, base, '--json');
    expect(r.status).toBe(1);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: false, code: 'baseInUse', index: -1 });
    expect(JSON.parse(r.stdout).message).toContain('is open in BaseCraft');
  } finally { await a.app.close(); }
  const again = cli('script', spec, base, '--json');
  expect(again.status).toBe(0);
});

test('the application opened on a base while a long script runs: the script ends well and the application sees the base as held', async () => {
  test.setTimeout(400000);
  const base = seedBase('running.basecraft');
  const dir = mkdtempSync(join(tmpdir(), 'basecraft-cli-open-'));
  const spec = join(dir, 's.json');
  const rows = Array.from({ length: 500000 }, (_, i) => ({ A: `n${i}` }));
  writeFileSync(spec, JSON.stringify([{ op: 'table.create', name: 'T', fields: [{ name: 'ID', type: 'autoNumber' }, { name: 'A', type: 'shortText', size: 20 }] }, { op: 'rows.insert', table: 'T', rows }]));
  // A script does not hold the base for a fixed time (500,000 rows take about a second), so the hold is made deterministic: a lock of a script
  // ("cli-" session) is taken here, the script waits for it (--wait), the application opens the base while it is held, and only then it is released.
  const hold = acquireLock(base, 'cli-test-hold');
  if (hold.status !== 'acquired') throw new Error('the test could not hold the base');
  const child = spawn(process.execPath, ['out/cli/basecraft-cli.mjs', 'script', spec, base, '--json', '--wait', '120'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  let endedAt = 0;
  const done = new Promise<number | null>((r) => child.on('close', (c) => { endedAt = Date.now(); r(c); }));
  const a = await launchApp({ args: [base] });
  let seen: Awaited<ReturnType<typeof state>> | undefined;
  try {
    seen = await state(a.page);
    expect(endedAt, 'the script was still waiting when the application opened the base').toBe(0);
    hold.lock.release();   // the script takes the base now and runs to its end, the application being open on it
    const code = await done;
    console.log('CLI-OPEN app state', JSON.stringify(seen), 'cli code', code, 'out', out.slice(0, 300), 'err', err.slice(-200));
    // the application found the base held by the script: read-only
    expect(seen).toMatchObject({ readOnly: true });
    // and the script's result is not lost: it replaced the base, or it is kept beside it with the way out in the message
    const j = JSON.parse(out);
    if (code === 0) { expect(j).toMatchObject({ ok: true }); } else {
      expect(j).toMatchObject({ ok: false, code: 'baseReplaceFailed' });
      expect(existsSync(j.details.result)).toBe(true);
      expect(count(j.details.result, 'T')).toBe(500000);
    }
  } finally { await a.app.close(); }
  if (JSON.parse(out).ok) expect(count(base, 'T')).toBe(500000);
});
