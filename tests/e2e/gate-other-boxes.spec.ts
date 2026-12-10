// Text meant for a box outside the grid (Find and Replace, the Navigation Pane's search) is never held for the grid, and never played into another box:
// each text lands in its own box, with real keys at 1 to 5 ms and a data process slowed by a main process that is busy a good part of the time.
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import { localeInfo } from '../../src/shared/locale-format';
import { f, t } from '../../src/shared/test-fixtures';
import { colLeft, launchApp, seedBase } from './helpers';

const N = Number(process.env.BC_BOXES_N ?? 50);
const info = localeInfo('fr-FR');
const contacts = t('Contacts', [f('N°', 'autoNumber', { primaryKey: true }), f('Nom', 'shortText', { size: 20 }), f('Ville', 'shortText', { size: 20 })]);
const seed = () => seedBase('gate-boxes', async (db) => {
  createTable(db, contacts);
  for (const r of [{ Nom: 'Dupont', Ville: 'Lyon' }, { Nom: 'Martin', Ville: 'Paris' }, { Nom: 'Durand', Ville: 'Nantes' }]) {
    const x = await insertRow(db, contacts, r, info);
    if (!x.ok) throw new Error(JSON.stringify(x));
  }
});
const slow = (app: ElectronApplication) => app.evaluate(() => { setInterval(() => { const end = Date.now() + 200; while (Date.now() < end) { /* the data process is busy */ } }, 300); });
/** What the gate holds has been played (the keys typed meanwhile are in their boxes). */
const settled = (page: Page) => expect.poll(() => page.evaluate(() => (window as unknown as { __bcBusy(): boolean }).__bcBusy()), { timeout: 20_000 }).toBe(false);
const rnd = () => 1 + Math.floor(Math.random() * 5);
async function clickCell(page: Page, col: number, row: number) {
  const b = (await page.locator('[data-testid="datasheet"]:visible').getByTestId('data-grid-canvas').boundingBox())!;
  await page.mouse.click(b.x + colLeft(col) + 30, b.y + 34 + row * 30 + 15);
}
async function open() {
  const { app, page } = await launchApp({ args: [await seed()], env: { BASECRAFT_REGION: 'fr-FR' } });
  await page.getByTestId('nav-item-Contacts').dblclick();
  await expect(page.locator('[data-testid="datasheet"]:visible').getByTestId('data-grid-canvas')).toBeVisible();
  await slow(app);
  return { app, page };
}

test('Ctrl+H: Find What and Replace With each hold their own text, N times', async () => {
  test.setTimeout(900_000);
  const { app, page } = await open();
  try {
    const bad: string[] = [];
    for (let i = 0; i < N; i++) {
      await clickCell(page, 1, i % 3);
      await page.keyboard.press('Control+h');
      await page.keyboard.type('Lyon', { delay: rnd() });
      await page.keyboard.press('Tab');
      await page.keyboard.type('Paris', { delay: rnd() });
      await settled(page);
      const what = await page.getByTestId('find-what').inputValue(), rep = await page.getByTestId('replace-with').inputValue();
      if (what !== 'Lyon' || rep !== 'Paris') bad.push(`${i}: ${what} | ${rep}`);
      await page.keyboard.press('Enter');
      await settled(page);
      if (await page.getByTestId('modal').isVisible()) await page.locator('[data-testid^="modal-btn"]').first().click();   // « finished searching »
      await page.getByTestId('find-cancel').click({ timeout: 5000 }).catch(() => undefined);
      await expect(page.getByTestId('find-what')).toHaveCount(0, { timeout: 5000 });
    }
    expect(bad).toEqual([]);
  } finally { await app.close(); }
});

test('Ctrl+F: the text goes to Find What, the Tab moves on, N times', async () => {
  test.setTimeout(900_000);
  const { app, page } = await open();
  try {
    const bad: string[] = [];
    for (let i = 0; i < N; i++) {
      await clickCell(page, 1, i % 3);
      await page.keyboard.press('Control+f');
      await page.keyboard.type('Lyon', { delay: rnd() });
      await page.keyboard.press('Tab');
      await settled(page);
      const what = await page.getByTestId('find-what').inputValue();
      if (what !== 'Lyon') bad.push(`${i}: ${what}`);
      await page.getByTestId('find-cancel').click({ timeout: 5000 }).catch(() => undefined);
      await expect(page.getByTestId('find-what')).toHaveCount(0, { timeout: 5000 });
    }
    expect(bad).toEqual([]);
  } finally { await app.close(); }
});

test('the Navigation Pane search box: a text typed right after a click in a cell stays in it, N times', async () => {
  test.setTimeout(900_000);
  const { app, page } = await open();
  try {
    const bad: string[] = [];
    const box = page.getByTestId('nav-search');
    for (let i = 0; i < N; i++) {
      await clickCell(page, 1, i % 3);
      await box.click();
      await page.keyboard.type('Con', { delay: rnd() });
      await settled(page);
      const v = await box.inputValue();
      if (v !== 'Con') bad.push(`${i}: ${v}`);
      await box.fill('');
    }
    expect(bad).toEqual([]);
  } finally { await app.close(); }
});

// a text with no key (Playwright's fill, like a paste, dictation or an input method) into Find What right after a click in a cell
test('Find What filled at once after a cell is clicked (no key): the text is in its box, N times', async () => {
  test.setTimeout(900_000);
  const { app, page } = await open();
  try {
    const bad: string[] = [];
    for (let i = 0; i < N; i++) {
      await clickCell(page, 1, i % 3);
      await page.keyboard.press('Control+h');
      await page.getByTestId('find-what').fill('Lyon');
      await page.getByTestId('replace-with').fill('Paris');
      await settled(page);
      const what = await page.getByTestId('find-what').inputValue(), rep = await page.getByTestId('replace-with').inputValue();
      if (what !== 'Lyon' || rep !== 'Paris') bad.push(`${i}: ${what} | ${rep}`);
      await page.getByTestId('find-cancel').click({ timeout: 5000 }).catch(() => undefined);
      await expect(page.getByTestId('find-what')).toHaveCount(0, { timeout: 5000 });
    }
    expect(bad).toEqual([]);
  } finally { await app.close(); }
});
