// Repair of a damaged base: offered where the damage is met (File > Open on a file SQLite cannot read, Compact and Repair on a base whose pages
// are damaged), it saves what can be read into a NEW file beside the damaged one, says exactly what is lost, and offers to open the new one.
import { test, expect, type Page } from '@playwright/test';
import { copyFileSync, existsSync, openSync, readdirSync, readFileSync, statSync, writeSync, closeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createTable } from '../../src/main/db/schema';
import { clients } from '../../src/shared/test-fixtures';
import { launchApp, seedBase } from './helpers';

const fr = JSON.parse(readFileSync(join(__dirname, '../../src/shared/i18n/fr.json'), 'utf8'));
const FR = { BASECRAFT_REGION: 'fr-FR' };
const SHOTS = process.env.PARITY_SHOTS; // a folder for the pictures of the windows, when asked
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };
const state = (page: Page) => page.evaluate(() => (window as unknown as { basecraft: { base: { state(): Promise<{ path: string } | null> } } }).basecraft.base.state());

const seed = (name: string) => seedBase(name, (db) => {
  createTable(db, clients);
  createTable(db, { name: 'Notes', fields: clients.fields.slice(0, 2) });
  db.exec('BEGIN');
  const ins = db.prepare('INSERT INTO Clients (Nom, Âge, Actif, Solde, Email) VALUES (?, ?, 1, 10.5, ?)');
  for (let i = 1; i <= 900; i++) ins.run(`Client ${i} ${'x'.repeat(30)}`, i % 90, `c${i}@exemple.test`);
  db.prepare('INSERT INTO Notes (Nom) VALUES (?)').run('une note');
  db.exec('COMMIT');
});
/** Zeroes one page of the file (a leaf of Clients: the first row numbers are lost), or its first page (the header and the schema). */
function damage(file: string, what: 'leaf' | 'first'): void {
  let page = 1;
  if (what === 'leaf') {
    const db = new DatabaseSync(file, { readOnly: true });
    const root = (db.prepare("SELECT rootpage AS r FROM sqlite_master WHERE name = 'Clients'").get() as { r: number }).r;
    db.close();
    const buf = readFileSync(file);
    const o = (root - 1) * 4096;
    page = buf.readUInt32BE(o + buf.readUInt16BE(o + 12 + 2)); // the second child of the root: a leaf in the middle of the table
  }
  const fd = openSync(file, 'r+');
  writeSync(fd, Buffer.alloc(4096), 0, 4096, (page - 1) * 4096);
  closeSync(fd);
}
const repaired = (dir: string) => readdirSync(dir).filter((f) => f.includes('.repaired-'));
const rowsOf = (file: string, table: string) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n; } finally { db.close(); }
};

test('Compact and Repair on a base with a damaged page offers the repair: the new base holds what could be read, the report says what is lost', async () => {
  const base = seed('abimee');
  damage(base, 'leaf');
  const { app, page } = await launchApp({ args: [base], env: FR });
  try {
    await page.getByTestId('ribbon-tab-databaseTools').click();
    await page.getByTestId('cmd-compactRepair').click();
    // Compact could not read the pages (or its check listed problems): the repair is offered, with the file's name
    await expect(page.getByTestId('modal')).toContainText('abimee.basecraft');
    await shot(page, 'repair-offer-fr');
    await page.getByTestId('modal-btn-yes').click();
    await expect(page.getByTestId('repair-report')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('repair-summary')).toContainText('pas pu être réparée complètement'); // never « repaired » when something is missing
    await expect(page.getByTestId('repair-table-Notes')).toContainText('1');
    const clients = page.getByTestId('repair-table-Clients');
    await expect(clients).toBeVisible();
    await expect(page.getByTestId('repair-problems')).toContainText('Clients');
    await shot(page, 'repair-report-fr');
    const files = repaired(dirname(base));
    expect(files).toHaveLength(1);
    const target = join(dirname(base), files[0]!);
    const saved = rowsOf(target, 'Clients');
    expect(saved).toBeLessThan(900);
    expect(saved).toBeGreaterThan(500);
    expect(rowsOf(target, 'Notes')).toBe(1);
    const errors = new DatabaseSync(target, { readOnly: true });
    expect((errors.prepare(`SELECT count(*) AS n FROM "${fr.repair.errorsTable}"`).get() as { n: number }).n).toBeGreaterThan(0); // the table of what was lost
    errors.close();
    // the damaged file is still there, untouched by the repair
    expect(existsSync(base)).toBe(true);
    await page.getByTestId('repair-open').click(); // « Ouvrir la nouvelle base maintenant ? »
    await expect.poll(async () => (await state(page))?.path).toBe(target);
  } finally { await app.close(); }
});

test('File > Open on a file whose first page is gone offers the repair; the schema is read by scanning the file', async () => {
  const base = seed('sanstete');
  const copy = join(dirname(base), 'sanstete-copie.basecraft');
  copyFileSync(base, copy);
  damage(copy, 'first');
  const before = statSync(copy).size;
  const { app, page } = await launchApp({ waitOpen: false, env: { ...FR, BASECRAFT_E2E_OPEN_PATH: copy } });
  try {
    await page.getByTestId('bs-open').click();
    await expect(page.getByTestId('modal')).toContainText(fr.repair.offer.split('{{name}}')[1]!.slice(0, 40));
    await page.getByTestId('modal-btn-yes').click();
    await expect(page.getByTestId('repair-report')).toBeVisible({ timeout: 60_000 });
    await shot(page, 'repair-open-fr');
    const target = join(dirname(base), repaired(dirname(base)).find((f) => f.startsWith('sanstete-copie'))!);
    expect(rowsOf(target, 'Clients')).toBe(900);
    expect(rowsOf(target, 'Notes')).toBe(1);
    expect(statSync(copy).size).toBe(before); // the damaged file is as it was
    await page.getByTestId('repair-close').click();
  } finally { await app.close(); }
});

test('base.repair takes the open base or a file whose opening failed, never another base the page names', async () => {
  const base = seed('ouverte'), other = seed('autre');
  const { app, page } = await launchApp({ args: [base] });
  try {
    const repair = (p?: string) => page.evaluate((x) => (window as unknown as { basecraft: { base: { repair(p?: string): Promise<unknown> } } }).basecraft.base.repair(x).then(() => 'ok', (e: Error) => e.message), p);
    expect(await repair(other)).toMatch(/bc:invalidArgument/);
    expect(repaired(dirname(other))).toHaveLength(0);   // nothing was written beside the other base
    expect(await repair(base)).toBe('ok');   // the open base itself
    expect(repaired(dirname(base))).toHaveLength(1);
  } finally { await app.close(); }
});

test('base.repair refuses a base the page opened by naming its path, whatever the order of the calls', async () => {
  const base = seed('ouverte'), other = seed('autre');
  const { app, page } = await launchApp({ args: [base] });
  try {
    const call = (m: 'open' | 'repair', p?: string) => page.evaluate(([k, x]) => (window as unknown as { basecraft: { base: Record<string, (p?: string) => Promise<unknown>> } }).basecraft.base[k!]!(x).then(() => 'ok', (e: Error) => e.message), [m, p] as const);
    expect(await call('open', other)).toBe('ok');   // the page makes `other` the open base
    expect(await call('repair', other)).toMatch(/bc:invalidArgument/);
    expect(await call('repair')).toMatch(/bc:invalidArgument/);
    expect(repaired(dirname(other))).toHaveLength(0);
  } finally { await app.close(); }
});
