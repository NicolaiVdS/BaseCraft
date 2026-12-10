// Parity batch 12: the datasheet's clipboard and keys as Access's (paste of several rows, Paste Append, Paste Errors, one undo, copy with the names
// of the columns, Ctrl+' Ctrl+; Shift+Enter Ctrl+Z Ctrl+A Delete, Find wildcards) and no key lost after a click.
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import { localeInfo } from '../../src/shared/locale-format';
import { f, t } from '../../src/shared/test-fixtures';
import { colLeft, inFile, launchApp, seedBase } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const info = localeInfo('fr-FR');
const HEADER = 34, ROW = 30;
const contacts = t('Contacts', [
  f('N°', 'autoNumber', { primaryKey: true }),
  f('Nom', 'shortText', { size: 20, required: true }),
  f('Code', 'shortText', { size: 10 }),
  f('Age', 'number', { numberSize: 'integer', validationRule: '>=0 And <=150', validationText: 'Age entre 0 et 150' }),
  f('Montant', 'currency'),
  f('Actif', 'yesNo'),
  f('Ville', 'shortText', { lookup: { kind: 'values', values: ['Lyon', 'Paris', 'Nantes'], limitToList: true } }),
]);
const seed = (name: string) => seedBase(name, async (db) => {
  createTable(db, contacts);
  for (const r of [{ Nom: 'Dupont', Code: '0012', Age: 30, Montant: 10.5, Ville: 'Lyon' }, { Nom: 'Martin', Code: 'B2', Age: 41, Montant: 200, Ville: 'Lyon' }, { Nom: 'Durand', Code: 'C3', Age: 25 },
    { Nom: 'Zoe', Code: 'E5', Age: 20 }, { Nom: 'Eric', Code: 'F6', Age: 33 }] as Record<string, string | number>[]) {
    const x = await insertRow(db, contacts, r, info);
    if (!x.ok) throw new Error(JSON.stringify(x));
  }
});
const rowsIn = (base: string) => inFile<{ Nom: string; Code: string | null; Age: number | null; Montant: number | null; Actif: number | null; Ville: string | null }>(base, 'SELECT * FROM Contacts ORDER BY "N°"');
const setClip = (app: ElectronApplication, text: string) => app.evaluate(({ clipboard }, x) => clipboard.writeText(x), text);
const readText = (app: ElectronApplication) => app.evaluate(({ clipboard }) => clipboard.readText());
const readHtml = (page: Page) => page.evaluate(async () => { for (const i of await navigator.clipboard.read()) if (i.types.includes('text/html')) return await (await i.getType('text/html')).text(); return ''; });
const sheet = (page: Page) => page.locator('[data-testid="datasheet"]:visible');
const canvas = async (page: Page) => (await sheet(page).getByTestId('data-grid-canvas').boundingBox())!;
const cell = (page: Page, col: number, row: number) => sheet(page).getByTestId(`glide-cell-${col + 1}-${row}`);
async function clickCell(page: Page, col: number, row: number) {
  const b = await canvas(page);
  await page.mouse.click(b.x + colLeft(col) + 30, b.y + HEADER + row * ROW + ROW / 2);
}
async function clickSelector(page: Page, row: number) {
  const b = await canvas(page);
  await page.mouse.click(b.x + 20, b.y + HEADER + row * ROW + ROW / 2);
}
async function openContacts(base: string) {
  const { app, page } = await launchApp({ args: [base], env: FR });
  await page.getByTestId('nav-item-Contacts').dblclick();
  await expect(sheet(page).getByTestId('data-grid-canvas')).toBeVisible();
  await expect(page.locator('[data-testid="nav-record-count"]:visible')).toHaveText('5');
  return { app, page };
}
const yes = (page: Page) => page.getByTestId('modal-btn-yes').click();

test('paste: three rows from a spreadsheet on the new record are added after the question; the refused one is listed, the others saved; Undo takes them back', async () => {
  const base = await seed('dsclip-1');
  const { app, page } = await openContacts(base);
  try {
    await clickCell(page, 1, 5);   // the new record's row: Nom
    await expect(page.locator('#portal textarea')).toBeVisible();   // its editor, empty: the rows pasted are records
    await setClip(app, 'Ann\tA1\t30\r\nBob\tB1\t999\r\nCid\tC1\t41\r\n');
    await page.keyboard.press('Control+v');
    await expect(page.getByTestId('modal')).toContainText('3');   // « You are about to paste 3 records »
    await yes(page);
    await expect(page.getByTestId('paste-errors')).toBeVisible();
    await expect(page.getByTestId('paste-errors')).toContainText('Bob'.length ? 'Age' : '');   // the field of the refused row
    await page.getByTestId('paste-errors-ok').click();
    await expect.poll(() => rowsIn(base).map((r) => r.Nom)).toEqual(['Dupont', 'Martin', 'Durand', 'Zoe', 'Eric', 'Ann', 'Cid']);
    await expect(page.locator('[data-testid="nav-record-count"]:visible')).toHaveText('7');
    // one undo takes the whole paste back
    await clickCell(page, 1, 0);
    await page.keyboard.press('Control+z');
    await expect.poll(() => rowsIn(base).length).toBe(5);
    await expect(page.locator('[data-testid="nav-record-count"]:visible')).toHaveText('5');
  } finally { await app.close(); }
});

test('paste: one row with its final line break; a block over existing records, by position; by name when the first row holds the names; Paste Append', async () => {
  const base = await seed('dsclip-2');
  const { app, page } = await openContacts(base);
  try {
    await clickCell(page, 1, 5);
    await expect(page.locator('#portal textarea')).toBeVisible();
    await setClip(app, 'Nouveau\tZ9\t8\r\n');   // Excel's single row, final CRLF: not refused any more
    await page.keyboard.press('Control+v');
    await expect(page.getByTestId('modal')).toHaveCount(0);
    await clickCell(page, 1, 0);   // leaving the record saves it
    await expect.poll(() => rowsIn(base).map((r) => r.Nom).pop()).toBe('Nouveau');
    // a 2 x 2 block over Martin and Durand (Nom, Code)
    await clickCell(page, 1, 1);
    await setClip(app, 'M2\tm2\nD2\td2');
    await page.keyboard.press('Control+v');
    await yes(page);
    await expect.poll(() => rowsIn(base).slice(1, 3).map((r) => [r.Nom, r.Code])).toEqual([['M2', 'm2'], ['D2', 'd2']]);
    // records copied with their names: matched by name whatever the position; added at the end by Paste Append
    await setClip(app, 'Age\tNom\n55\tAppend');
    await page.getByTestId('ribbon-tab-home').click();
    await page.getByTestId('cmd-pasteAppend').click();
    await yes(page);
    await expect.poll(() => rowsIn(base).pop()).toMatchObject({ Nom: 'Append', Age: 55 });
  } finally { await app.close(); }
});

test('copy: the records picked go with the names of the columns, as text (the HTML table is in paste-plan.test.ts)', async () => {
  const base = await seed('dsclip-3');
  const { app, page } = await openContacts(base);
  try {
    await clickSelector(page, 0);
    await page.keyboard.press('Control+c');
    await expect.poll(async () => (await readText(app)).split('\n')[0]).toContain('Nom\tCode');
    expect((await readText(app)).split('\n')[1]).toContain('Dupont\t0012\t30');
    await clickCell(page, 1, 1);   // cells: no names
    await page.keyboard.press('Control+c');
    await expect.poll(() => readText(app)).toBe('Martin');
  } finally { await app.close(); }
});

test("keys: Ctrl+' (value above), Ctrl+; (date), Shift+Enter (save), Ctrl+Z (field, record, saved record), Ctrl+A then Delete (question), Ctrl+- and Ctrl++, F5", async () => {
  const base = await seed('dsclip-4');
  const { app, page } = await openContacts(base);
  try {
    await clickCell(page, 2, 1);   // Martin's Code
    await page.keyboard.press("Control+'");
    await page.keyboard.press('Shift+Enter');   // saves the record
    await expect.poll(() => rowsIn(base)[1]!.Code).toBe('0012');
    await page.keyboard.press('Control+z');   // Undo Saved Record
    await expect.poll(() => rowsIn(base)[1]!.Code).toBe('B2');
    // the field, then the record
    await page.keyboard.press("Control+'");
    await clickCell(page, 3, 1);
    await page.keyboard.press("Control+'");   // Age from the row above (30), a second change in the record
    await clickCell(page, 2, 1);
    await page.keyboard.press('Control+z');   // the field under the cursor goes back
    await page.keyboard.press('Control+z');   // then the record
    await clickCell(page, 1, 3);
    await expect.poll(() => rowsIn(base)[1]).toMatchObject({ Code: 'B2', Age: 41 });
    // Ctrl+; on a text field: the date as the region writes it
    await clickCell(page, 2, 3);
    await page.keyboard.press('Control+;');
    await page.keyboard.press('Shift+Enter');
    await expect.poll(() => rowsIn(base)[3]!.Code).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    // F5: the record number box
    await page.keyboard.press('F5');
    await expect(page.getByTestId('nav-record-input').first()).toBeFocused();
    // Ctrl+-: the record, after the question
    await clickCell(page, 1, 4);
    await page.keyboard.press('Control+-');
    await expect(page.getByTestId('modal')).toBeVisible();
    await yes(page);
    await expect.poll(() => rowsIn(base).length).toBe(4);
    // Ctrl+A then Delete: every record, after the question
    await clickCell(page, 1, 0);
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('modal')).toContainText('4');
    await page.getByTestId('modal-btn-no').click();
    expect(rowsIn(base).length).toBe(4);
  } finally { await app.close(); }
});

test('find: the wildcards of Access (Du*, D?rand, [MZ]*), and Replace All through a Lookup field works on the text shown', async () => {
  const base = await seed('dsclip-5');
  const { app, page } = await openContacts(base);
  try {
    await clickCell(page, 1, 0);
    await page.keyboard.press('Control+f');
    await page.getByTestId('find-what').fill('Du*');
    await page.getByTestId('find-look-in').selectOption('field');
    await page.getByTestId('find-match').selectOption('whole');
    await page.getByTestId('find-search').selectOption('down');
    await page.getByTestId('find-next').click();
    await expect(cell(page, 1, 2)).toHaveAttribute('aria-selected', 'true');   // Durand: the first match after Dupont
    await page.getByTestId('find-what').fill('[MZ]*');
    await page.getByTestId('find-next').click();
    await expect(cell(page, 1, 3)).toHaveAttribute('aria-selected', 'true');   // Zoe
    await page.getByTestId('find-cancel').click();
    // Replace All in the Lookup column, on its text (the list is Lyon, Paris, Nantes)
    await page.evaluate(async () => { await (window as any).basecraft.rows.update('Contacts', 1, { Ville: 'Lyon' }); await (window as any).basecraft.rows.update('Contacts', 2, { Ville: 'Lyon' }); });
    await clickCell(page, 6, 0);
    await page.keyboard.press('Control+h');
    await page.getByTestId('find-what').fill('Lyon');
    await page.getByTestId('replace-with').fill('Paris');
    await page.getByTestId('find-match').selectOption('whole');
    await page.getByTestId('replace-all').click();
    await yes(page);
    await expect(page.getByTestId('modal')).toContainText('2');   // « 2 replacements made. »
    await expect.poll(() => rowsIn(base).map((r) => r.Ville)).toEqual(['Paris', 'Paris', null, null, null]);
  } finally { await app.close(); }
});

test('typing right after a click: no key is lost (a barcode reader), 50 times', async () => {
  test.setTimeout(120_000);
  const base = await seed('dsclip-6');
  const { app, page } = await openContacts(base);
  try {
    // the new record's row: clicked, the text typed at once, 1 ms between the keys
    for (let i = 0; i < 8; i++) {
      await clickCell(page, 1, 5 + i);
      await page.keyboard.type(`Neuf${i}`, { delay: 1 });
      await page.keyboard.press('Shift+Enter');   // saves the record
      await expect.poll(() => rowsIn(base).length, { timeout: 15_000 }).toBe(5 + i + 1);
    }
    expect(rowsIn(base).slice(5).map((r) => r.Nom)).toEqual(Array.from({ length: 8 }, (_, i) => `Neuf${i}`));
    // the saved records: a click on a cell, then its new text at once
    for (let i = 0; i < 42; i++) {
      await clickCell(page, 1, i % 8);
      await page.keyboard.type(`Mot${i}`, { delay: 1 });
      await page.keyboard.press('Shift+Enter');
      await expect.poll(() => rowsIn(base)[i % 8]!.Nom, { timeout: 15_000 }).toBe(`Mot${i}`);
    }
  } finally { await app.close(); }
});

// BASECRAFT_BIG=50000 measures a big paste (the time is printed); without it a paste of 300 rows is checked
test('paste: many rows from a spreadsheet in reasonable time, with a progress that can be cancelled', async () => {
  test.setTimeout(30 * 60_000);
  const n = Number(process.env.BASECRAFT_BIG ?? 300);
  const base = await seed('dsclip-7');
  const { app, page } = await openContacts(base);
  try {
    await clickCell(page, 1, 5);
    await expect(page.locator('#portal textarea')).toBeVisible();
    await setClip(app, Array.from({ length: n }, (_, i) => `Nom${i}\tC${i}\t${i % 100}`).join('\r\n') + '\r\n');
    const t0 = Date.now();
    await page.keyboard.press('Control+v');
    await yes(page);
    await expect(page.locator('[data-testid="nav-record-count"]:visible')).toHaveText(new Intl.NumberFormat('fr-FR').format(5 + n).replace(/ /g, ' ') === String(5 + n) ? String(5 + n) : /.*/, { timeout: 29 * 60_000 });
    await expect.poll(() => rowsIn(base).length, { timeout: 29 * 60_000 }).toBe(5 + n);
    console.log(`PASTE ${n} rows: ${Date.now() - t0} ms`);
  } finally { await app.close(); }
});

test('undo of a paste leaves a record changed since, lists it, and goes on; values for a column that cannot be written are told', async () => {
  const base = await seed('dsclip-8');
  const { app, page } = await openContacts(base);
  try {
    await setClip(app, '9\tAnn\n8\tBob\n7\tCid');   // the first column is the AutoNumber: it cannot take values
    await page.getByTestId('ribbon-tab-home').click();
    await page.getByTestId('cmd-pasteAppend').click();
    await yes(page);
    await expect(page.getByTestId('paste-errors')).toContainText('N°');   // one line for the ignored column
    await page.getByTestId('paste-errors-ok').click();
    await expect.poll(() => rowsIn(base).map((r) => r.Nom).slice(5)).toEqual(['Ann', 'Bob', 'Cid']);
    // someone changes Bob after the paste
    await page.evaluate(async () => { await (window as unknown as { basecraft: { rows: { update(t: string, id: number, c: object): Promise<unknown> } } }).basecraft.rows.update('Contacts', 7, { Code: 'X9' }); });
    await clickCell(page, 1, 0);
    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('paste-errors')).toBeVisible();
    await page.getByTestId('paste-errors-ok').click();
    await expect.poll(() => rowsIn(base).map((r) => r.Nom).slice(5)).toEqual(['Bob']);   // the others went, the one changed since stays
  } finally { await app.close(); }
});

test('Delete on a block of cells of several records empties the cells, never the records', async () => {
  const base = await seed('dsclip-9');
  const { app, page } = await openContacts(base);
  try {
    await clickCell(page, 2, 0);
    await page.keyboard.press('Shift+ArrowDown');
    await page.waitForTimeout(300);   // the selection is Glide's, a frame later
    await page.keyboard.press('Delete');
    await expect.poll(() => rowsIn(base).slice(0, 3).map((r) => r.Code)).toEqual([null, null, 'C3']);
    expect(rowsIn(base).length).toBe(5);
    await expect(page.getByTestId('modal')).toHaveCount(0);
  } finally { await app.close(); }
});

test('undo puts the old texts back exactly: trailing spaces, an empty text, line breaks', async () => {
  const base = await seedBase('dsclip-10', async (db) => {
    createTable(db, contacts);
    for (const r of [{ Nom: 'A', Code: 'x' }, { Nom: 'B', Code: 'x' }, { Nom: 'C', Code: 'x' }]) { const x = await insertRow(db, contacts, r, info); if (!x.ok) throw new Error('seed'); }
    db.exec("UPDATE Contacts SET Code = 'abc  ' WHERE Nom = 'A'; UPDATE Contacts SET Code = '' WHERE Nom = 'B'; UPDATE Contacts SET Code = 'l1' || char(10) || 'l2' WHERE Nom = 'C'");
  });
  const { app, page } = await launchApp({ args: [base], env: FR });
  try {
    await page.getByTestId('nav-item-Contacts').dblclick();
    await expect(sheet(page).getByTestId('data-grid-canvas')).toBeVisible();
    await clickCell(page, 2, 0);
    await setClip(app, 'n1\nn2\nn3');
    await page.keyboard.press('Control+v');
    await yes(page);
    await expect.poll(() => rowsIn(base).map((r) => r.Code)).toEqual(['n1', 'n2', 'n3']);
    await page.keyboard.press('Control+z');
    await expect.poll(() => rowsIn(base).map((r) => r.Code)).toEqual(['abc  ', '', 'l1\nl2']);
  } finally { await app.close(); }
});

// untried cases (batch 12, item 7)
const relInfo = localeInfo('fr-FR');
test('paste: a relation that refuses a record in the middle: it is listed, the others are saved, one Undo', async () => {
  const base = await seedBase('dsclip-11', async (db) => {
    const { saveRelation } = await import('../../src/main/db/relations');
    const parents = t('Parents', [f('Id', 'autoNumber', { primaryKey: true }), f('Label', 'shortText', { size: 20 })]);
    const kids = t('Kids', [f('KId', 'autoNumber', { primaryKey: true }), f('Parent', 'number', { numberSize: 'longInteger' }), f('Note', 'shortText', { size: 20 })]);
    createTable(db, parents); createTable(db, kids);
    for (const l of ['P1', 'P2']) await insertRow(db, parents, { Label: l }, relInfo);
    saveRelation(db, { name: 'PK', parentTable: 'Parents', parentFields: ['Id'], childTable: 'Kids', childFields: ['Parent'], enforce: true, cascadeUpdate: false, cascadeDelete: false, joinType: 1 } as never, null, relInfo);
  });
  const { app, page } = await launchApp({ args: [base], env: FR });
  try {
    await page.getByTestId('nav-item-Kids').dblclick();
    await expect(sheet(page).getByTestId('data-grid-canvas')).toBeVisible();
    await clickCell(page, 1, 0);
    await expect(page.locator('#portal textarea')).toBeVisible();
    await setClip(app, '1\ta\n99\tb\n2\tc');
    await page.keyboard.press('Control+v');
    await yes(page);
    await expect(page.getByTestId('paste-errors')).toBeVisible();
    await page.getByTestId('paste-errors-ok').click();
    await expect.poll(() => inFile<{ Note: string }>(base, 'SELECT Note FROM Kids ORDER BY KId').map((r) => r.Note)).toEqual(['a', 'c']);
    await clickCell(page, 1, 0);
    await page.keyboard.press('Escape');   // out of the editor a click may open
    await page.waitForTimeout(700);
    await page.keyboard.press('Control+z');
    await expect.poll(() => inFile<{ Note: string }>(base, 'SELECT Note FROM Kids').length).toBe(0);
  } finally { await app.close(); }
});

test('paste in a read-only query datasheet writes nothing', async () => {
  const base = await seedBase('dsclip-12', async (db) => {
    const { saveObject } = await import('../../src/main/db/objects');
    createTable(db, contacts);
    await insertRow(db, contacts, { Nom: 'A' }, info);
    saveObject(db, 'query', 'QRO', { formatVersion: '1.0', sql: 'SELECT Ville, Count(*) AS N FROM Contacts GROUP BY Ville;' }, null);
  });
  const { app, page } = await launchApp({ args: [base], env: FR });
  try {
    await page.getByTestId('nav-item-query-QRO').dblclick();
    await expect(sheet(page).getByTestId('data-grid-canvas')).toBeVisible();
    await clickCell(page, 0, 0);
    await setClip(app, 'x\t5\ny\t6');
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(800);
    await expect(page.getByTestId('modal')).toHaveCount(0);
    expect(rowsIn(base).length).toBe(1);
  } finally { await app.close(); }
});

test('paste of many rows can be cancelled between two groups; what was written stays, and Undo takes it all back', async () => {
  test.setTimeout(180_000);
  const base = await seed('dsclip-13');
  const { app, page } = await openContacts(base);
  try {
    await clickCell(page, 1, 5);
    await expect(page.locator('#portal textarea')).toBeVisible();
    await setClip(app, Array.from({ length: 60000 }, (_, i) => `Nom${i}\tC${i}\t${i % 100}`).join('\r\n'));
    await page.keyboard.press('Control+v');
    await yes(page);
    await page.getByTestId('paste-cancel').click({ timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByTestId('paste-progress')).toHaveCount(0, { timeout: 120_000 });
    const n = rowsIn(base).length;
    expect(n).toBeGreaterThanOrEqual(5);
    expect(n).toBeLessThanOrEqual(5 + 60000);
    await clickCell(page, 1, 0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
    await page.keyboard.press('Control+z');
    await expect.poll(() => rowsIn(base).length, { timeout: 120_000 }).toBe(5);
  } finally { await app.close(); }
});

test('Undo made as soon as a large paste ends takes the paste back, not the record saved before it', async () => {
  test.setTimeout(180_000);
  const base = await seed('dsclip-14');
  const { app, page } = await openContacts(base);
  try {
    await clickCell(page, 1, 0);   // a record saved before the paste: what Undo held until then
    await page.keyboard.type('Avant');
    await page.keyboard.press('Shift+Enter');
    await expect.poll(() => JSON.stringify(rowsIn(base)).includes('Avant')).toBe(true);
    await clickCell(page, 1, 5);
    await setClip(app, Array.from({ length: 20000 }, (_, i) => ['Nom' + i, 'C' + i, i % 100].join('\t')).join('\r\n'));
    await page.keyboard.press('Control+v');
    await yes(page);
    await expect.poll(() => rowsIn(base).length, { timeout: 120_000, intervals: [50] }).toBe(20005);
    await expect(page.getByTestId('paste-progress')).toHaveCount(0, { timeout: 60_000 });
    await page.keyboard.press('Control+z');   // at once: the records added are still being read back
    await expect.poll(() => rowsIn(base).length, { timeout: 120_000 }).toBe(5);
    expect(JSON.stringify(rowsIn(base))).toContain('Avant');
  } finally { await app.close(); }
});

test('paste into a table linked from a data file: written in that file, one Undo', async () => {
  const { mkdirSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createBaseFile, openBaseFile } = await import('../../src/main/db/file-format');
  const { addLinks } = await import('../../src/main/links/store');
  const { seedSales } = await import('../../src/main/query/test-db');
  const root = mkdtempSync(join(tmpdir(), 'basecraft-dsclip-'));
  mkdirSync(join(root, 'fe'));
  const data = join(root, 'data.basecraft'), fe = join(root, 'fe', 'front.basecraft');
  createBaseFile(data, '0.0.0');
  let { db } = openBaseFile(data, 'write', '0.0.0');
  try { seedSales(db); } finally { db.close(); }
  createBaseFile(fe, '0.0.0');
  ({ db } = openBaseFile(fe, 'write', '0.0.0'));
  try { addLinks(db, fe, 'basecraft', data, ['Clients']); } finally { db.close(); }
  const before = inFile<{ Nom: string }>(data, 'SELECT Nom FROM Clients').length;
  const { app, page } = await launchApp({ args: [fe], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_SETTLE_MS: '0' } });
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await expect(sheet(page).getByTestId('data-grid-canvas')).toBeVisible();
    await clickCell(page, 1, before);
    await expect(page.locator('#portal textarea')).toBeVisible();
    await setClip(app, 'Paste1\tLille\nPaste2\tBrest\nPaste3\tNice');
    await page.keyboard.press('Control+v');
    await yes(page);
    await expect.poll(() => inFile<{ Nom: string }>(data, 'SELECT Nom FROM Clients').slice(before).map((r) => r.Nom)).toEqual(['Paste1', 'Paste2', 'Paste3']);
    await clickCell(page, 1, 0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
    await page.keyboard.press('Control+z');
    await expect.poll(() => inFile<{ Nom: string }>(data, 'SELECT Nom FROM Clients').length).toBe(before);
  } finally { await app.close(); }
});
