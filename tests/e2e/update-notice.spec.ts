import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { saveStartupOptions } from '../../src/main/db/startup';
import { seedSales } from '../../src/main/query/test-db';
import { DEFAULT_STARTUP } from '../../src/shared/startup';
import type { BasecraftApi } from '../../src/shared/api';
import { launchApp, seedBase, seedForm } from './helpers';

// Batch 30: the notice of a newer version. A fake server on this computer stands for GitHub (the real one is never called): the
// application, started by the tests, only knows its address through BASECRAFT_UPDATE_URL, which a packaged one ignores.
const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
type Win = { basecraft: BasecraftApi };
const pics = process.env.BC_PICTURES;   // a folder: the pictures of the question, the notice, the important notice and the option
const shot = async (page: Page, name: string) => {   // light, then dark
  if (!pics) return;
  const theme = (t: 'light' | 'dark') => page.evaluate((v) => (window as unknown as Win).basecraft.app.setTheme(v), t);
  await theme('light'); await page.waitForTimeout(300);
  await page.screenshot({ path: join(pics, `${name}-light.png`) });
  await theme('dark'); await page.waitForTimeout(300);
  await page.screenshot({ path: join(pics, `${name}-dark.png`) });
  await theme('light');
};

let server: Server, base: string, seen: IncomingMessage[], reply: { status: number; body: string };
const releases = (...r: { tag: string; body?: string; draft?: boolean }[]) => JSON.stringify(r.map((x) => ({ tag_name: x.tag, draft: x.draft ?? false, prerelease: true, body: x.body ?? 'Notes' })));
test.beforeAll(async () => {
  server = createServer((req, res) => { seen.push(req); res.writeHead(reply.status, { 'content-type': 'application/json' }); res.end(reply.body); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/releases`;
});
test.afterAll(() => { server.close(); });
test.beforeEach(() => { seen = []; reply = { status: 200, body: releases({ tag: 'v99.0.0' }) }; });

const env = (extra: Record<string, string> = {}) => ({ BASECRAFT_UPDATE_URL: base, BASECRAFT_UPDATE_DELAY_MS: '200', BASECRAFT_REGION: 'fr-FR', ...extra });
const settle = (ms = 1500) => new Promise((r) => setTimeout(r, ms));

test('a normal test run neither asks nor requests anything', async () => {
  const { app, page } = await launchApp({ env: { BASECRAFT_UPDATE_DELAY_MS: '100' } });   // no BASECRAFT_UPDATE_URL
  try {
    await expect(page.getByTestId('backstage')).toBeVisible();
    await settle(1000);
    await expect(page.getByTestId('update-question')).toHaveCount(0);
    await page.getByTestId('bs-options').click();
    await expect(page.getByTestId('opt-theme')).toBeVisible();
    await expect(page.getByTestId('opt-update')).toHaveCount(0);
    expect(seen).toHaveLength(0);
  } finally { await app.close(); }
});

test('the question on the start screen sends nothing; yes sends one anonymous request; the notice shows and "Skip" is kept', async () => {
  const first = await launchApp({ env: env() });
  try {
    const { page } = first;
    await expect(page.getByTestId('update-question')).toBeVisible();
    await expect(page.getByTestId('update-question')).toContainText(fr.update.question);
    await expect(page.getByTestId('update-question')).not.toBeFocused();
    await shot(page, 'question-fr');
    await settle();
    expect(seen).toHaveLength(0);                   // asked, not answered: nothing left the computer
    await page.getByTestId('bs-options').click();   // Options opened: still nothing
    await expect(page.getByTestId('opt-update-on')).not.toBeChecked();
    await expect(page.getByTestId('opt-update-check')).toBeDisabled();
    await settle(500);
    expect(seen).toHaveLength(0);
    await page.getByTestId('bs-recent').click();
    await page.getByTestId('update-yes').click();
    await expect.poll(() => seen.length).toBe(1);
    const req = seen[0]!;
    expect(req.headers['user-agent']).toBe('BaseCraft');
    expect(req.headers.cookie).toBeUndefined();
    expect(req.headers.authorization).toBeUndefined();
    await expect(page.getByTestId('update-question')).toHaveCount(0);
    await expect(page.getByTestId('update-notice')).toContainText('99.0.0');
    await expect(page.getByTestId('update-skip')).toBeVisible();
    await shot(page, 'notice-fr');
    await page.getByTestId('update-later').click();
    await expect(page.getByTestId('update-notice')).toHaveCount(0);
  } finally { await first.app.close(); }

  // the next start: the notice comes from what was kept, no second request the same day
  const second = await launchApp({ userDataDir: first.userDataDir, env: env() });
  try {
    await expect(second.page.getByTestId('update-notice')).toBeVisible();
    await settle(1200);
    expect(seen).toHaveLength(1);
    await second.page.getByTestId('update-skip').click();
    await expect(second.page.getByTestId('update-notice')).toHaveCount(0);
  } finally { await second.app.close(); }
  const third = await launchApp({ userDataDir: first.userDataDir, env: env() });
  try {
    await settle(800);
    await expect(third.page.getByTestId('update-notice')).toHaveCount(0);
    expect(seen).toHaveLength(1);
  } finally { await third.app.close(); }
});

test('an important release is more visible and cannot be skipped; the notes are not shown', async () => {
  reply.body = releases({ tag: 'v99.0.1', body: '<script>window.x=1</script> Records could be lost.\n<!-- basecraft:important -->' });
  const { app, page } = await launchApp({ args: [seedBase('update-plain', seedSales)], env: env() });   // a base with no startup form or macro: asked over it
  try {
    await expect(page.getByTestId('update-question')).toBeVisible();
    await shot(page, 'question-in-base-fr');
    await page.getByTestId('update-yes').click();
    const band = page.getByTestId('update-important');
    await expect(band).toContainText('99.0.1');
    await expect(band).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('update-skip')).toHaveCount(0);
    await expect(band).not.toContainText('Records');
    await shot(page, 'important-in-base-fr');
    expect(await page.evaluate(() => (window as unknown as { x?: number }).x)).toBeUndefined();
  } finally { await app.close(); }
});

test('Options: the choice, the date, Check now (its failure is told); a No stops the notice', async () => {
  const { app, page } = await launchApp({ env: env() });
  try {
    await page.getByTestId('update-no').click();
    await expect(page.getByTestId('update-question')).toHaveCount(0);
    await page.getByTestId('bs-options').click();
    await expect(page.getByTestId('opt-update-on')).not.toBeChecked();
    await expect(page.getByTestId('opt-update-last')).toContainText(fr.update.options.never);
    await page.getByTestId('opt-update-on').click();   // controlled: it changes once the main process has answered
    await expect(page.getByTestId('opt-update-on')).toBeChecked();
    await expect(page.getByTestId('opt-update-check')).toBeEnabled();
    await expect.poll(() => seen.length).toBe(1);
    await shot(page, 'option-fr');
    reply = { status: 500, body: 'oops' };
    await page.getByTestId('opt-update-check').click();
    await expect(page.getByTestId('opt-update-msg')).toHaveText(fr.update.options.failed);
    reply = { status: 200, body: releases({ tag: 'v0.0.1' }) };
    await page.getByTestId('opt-update-check').click();
    await expect(page.getByTestId('opt-update-msg')).toHaveText(fr.update.options.upToDate);
    await page.getByTestId('opt-update-on').click();
    await expect(page.getByTestId('opt-update-on')).not.toBeChecked();
    await expect(page.getByTestId('opt-update-check')).toBeDisabled();
    const n = seen.length;
    await settle(600);
    expect(seen).toHaveLength(n);
  } finally { await app.close(); }
});

test('a base that opens with a startup form never gets the question over it; the start screen asks later', async () => {
  const path = seedBase('update-startup-form', (db) => {
    seedSales(db);
    seedForm(db, 'FStart', {
      formatVersion: '1.0' as const, recordSource: { kind: 'table' as const, name: 'Clients' }, props: { Width: 6000 },
      sections: [{ kind: 'formHeader' as const, height: 0, props: { Visible: false }, controls: [] },
        { kind: 'detail' as const, height: 1200, props: {}, controls: [{ kind: 'textBox' as const, name: 'Nom', left: 1701, top: 100, width: 2268, height: 340, props: { ControlSource: 'Nom' } }] },
        { kind: 'formFooter' as const, height: 0, props: { Visible: false }, controls: [] }],
    });
    saveStartupOptions(db, { ...DEFAULT_STARTUP, startupForm: 'FStart' });
  });
  const a = await launchApp({ args: [path], env: env() });
  try {
    await expect(a.page.getByTestId('form-ctl-Nom').filter({ visible: true }).first()).toBeVisible();
    await settle(800);
    await expect(a.page.getByTestId('update-question')).toHaveCount(0);
    await a.page.evaluate(() => (window as unknown as Win).basecraft.base.close());
    await expect(a.page.getByTestId('update-question')).toBeVisible();   // the start screen
  } finally { await a.app.close(); }
  expect(seen).toHaveLength(0);
});
