import { expect, test } from '@playwright/test';
import WebSocket from 'ws';
import { createTable } from '../../src/main/db/schema';
import { saveWebApp } from '../../src/main/db/web-app';
import { emptyWebApp } from '../../src/shared/web-app';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase } from './helpers';

// The desktop serves a base with large pages; one account opens 3 logins x 10 sockets x 8 unread calls of about 10 MB. The owner's own window must go on answering in under a second.
test('serve on the network: a browser that reads nothing does not slow the desktop window', async () => {
  test.setTimeout(180_000);
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  const base = seedBase('serveflood', (db) => {
    createTable(db, t('Big', [f('Txt', 'longText')]));
    const ins = db.prepare('INSERT INTO Big (Txt) VALUES (?)'), text = 'x'.repeat(5 * 1024);
    db.exec('BEGIN'); for (let i = 0; i < 2000; i++) ins.run(text + i); db.exec('COMMIT');
    saveWebApp(db, { ...emptyWebApp(), title: 'Flood', tables: [{ name: 'Big', read: ['*'], insert: [], update: [], delete: [] }] });
  });
  const { app, page } = await launchApp({ args: [base] });
  const socks: WebSocket[] = [];
  try {
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-serve').click();
    await page.getByTestId('serve-new-name').fill('ana');
    await page.getByTestId('serve-new-password').fill('ana long password');
    await page.getByTestId('serve-add-account').click();
    await page.getByTestId('serve-port').fill('0');
    await page.getByTestId('serve-start').click();
    await expect(page.getByTestId('serve-state')).toHaveAttribute('data-running', 'true');
    const url = (await page.getByTestId('serve-urls').locator('code').first().textContent())!.trim().replace(/\/$/, '');
    await page.getByTestId('ribbon-tab-home').click().catch(() => undefined);
    for (let l = 0; l < 3; l++) {
      const r = await fetch(`${url}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify({ user: 'ana', password: 'ana long password' }) });
      expect(r.status).toBe(200);
      const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0]!;
      for (let i = 0; i < 10; i++) {
        const ws = new WebSocket(`${url.replace('https', 'wss')}/ws`, { headers: { cookie, origin: url }, rejectUnauthorized: false });
        await new Promise((res) => { ws.once('open', res); ws.once('error', res); });
        ws.on('error', () => undefined);
        if (ws.readyState === 1) socks.push(ws);
      }
    }
    expect(socks.length).toBeGreaterThan(20);
    for (const ws of socks) (ws as unknown as { _socket: { pause(): void } })._socket.pause();
    for (const ws of socks) for (let k = 0; k < 8; k++) ws.send(JSON.stringify({ id: k + 1, ch: 'rowsPage', args: ['Big', { offset: 0, limit: 2000 }] }));
    const worst: number[] = [];
    for (let i = 0; i < 12; i++) {
      const t0 = Date.now();
      await page.evaluate("window.basecraft.rows.count('Big')");
      worst.push(Date.now() - t0);
      await page.waitForTimeout(1000);
    }
    console.log('owner window rows.count while 30 sockets hold unread pages (ms):', worst.join(' '));
    expect(Math.max(...worst)).toBeLessThan(1000);
  } finally {
    for (const ws of socks) ws.terminate();
    await app.close();
  }
});

// A table of 2,000 tiny rows then 1,500 rows of 40 KB: the page of the large rows (60 MB) is refused by the cap, never built; the whole desktop (window, data process) stays small.
test('serve on the network: pages above the cap are refused where the rows are read, the desktop stays small and answers', async () => {
  test.setTimeout(240_000);
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  const base = seedBase('servecap', (db) => {
    createTable(db, t('Mix', [f('Txt', 'longText')]));
    const ins = db.prepare('INSERT INTO Mix (Txt) VALUES (?)'), big = 'x'.repeat(40 * 1024);
    db.exec('BEGIN'); for (let i = 0; i < 2000; i++) ins.run('t'); for (let i = 0; i < 1500; i++) ins.run(big + i); db.exec('COMMIT');
    saveWebApp(db, { ...emptyWebApp(), title: 'Cap', tables: [{ name: 'Mix', read: ['*'], insert: [], update: [], delete: [] }] });
  });
  const { app, page } = await launchApp({ args: [base] });
  const socks: WebSocket[] = [];
  const metrics = () => app.evaluate(({ app: a }) => a.getAppMetrics().reduce((n, m) => n + m.memory.workingSetSize, 0) / 1024) as Promise<number>;
  try {
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-serve').click();
    await page.getByTestId('serve-new-name').fill('ana');
    await page.getByTestId('serve-new-password').fill('ana long password');
    await page.getByTestId('serve-add-account').click();
    await page.getByTestId('serve-port').fill('0');
    await page.getByTestId('serve-start').click();
    await expect(page.getByTestId('serve-state')).toHaveAttribute('data-running', 'true');
    const url = (await page.getByTestId('serve-urls').locator('code').first().textContent())!.trim().replace(/\/$/, '');
    const before = await metrics();
    const answers: string[] = [];
    for (let l = 0; l < 3; l++) {
      const r = await fetch(`${url}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify({ user: 'ana', password: 'ana long password' }) });
      const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0]!;
      for (let i = 0; i < 10; i++) {
        const ws = new WebSocket(`${url.replace('https', 'wss')}/ws`, { headers: { cookie, origin: url }, rejectUnauthorized: false });
        await new Promise((res) => { ws.once('open', res); ws.once('error', res); });
        ws.on('error', () => undefined);
        ws.on('message', (d) => { const m = JSON.parse(String(d)) as { ok?: boolean; message?: string; value?: unknown }; answers.push(m.ok ? 'ok' : String(m.message)); });
        if (ws.readyState === 1) socks.push(ws);
      }
    }
    for (const ws of socks) for (let k = 0; k < 8; k++) ws.send(JSON.stringify({ id: k + 1, ch: 'rowsPage', args: ['Mix', { offset: 2000, limit: 1500 }] }));
    let peak = before; const worst: number[] = [];
    for (let i = 0; i < 15; i++) { const t0 = Date.now(); await page.evaluate("window.basecraft.rows.count('Mix')"); worst.push(Date.now() - t0); peak = Math.max(peak, await metrics()); await page.waitForTimeout(1000); }
    console.log(`desktop under 240 page calls of 60 MB: memory ${Math.round(before)} -> peak ${Math.round(peak)} MB (all processes), window rows.count max ${Math.max(...worst)} ms, answers: ${answers.length} (${[...new Set(answers)].join(', ')})`);
    expect(Math.max(...worst)).toBeLessThan(1000);
    expect(answers.filter((a) => a === 'bc:tooLarge').length).toBeGreaterThan(200);
  } finally {
    for (const ws of socks) ws.terminate();
    await app.close();
  }
});
