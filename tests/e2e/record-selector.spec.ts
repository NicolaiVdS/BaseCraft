// A click on the record selector saves the dirty record and selects it; on another row of a continuous form it moves there.
import { test, expect, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import type { BasecraftApi } from '../../src/shared/api';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const table = t('Gens', [f('N°', 'autoNumber'), f('Nom', 'shortText', { validationRule: '<> "refus"', validationText: 'Nom refusé' })]);
const controls: ControlDef[] = [
  { kind: 'textBox', name: 'Nom', left: 1700, top: 100, width: 1800, height: 340, props: { ControlSource: 'Nom', TabIndex: 0 } },
];
const formOn = (props: Record<string, unknown>): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'Gens' }, props: { Width: 4000, ...props },
  sections: [{ kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail', height: 600, props: {}, controls },
    { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }],
});
const base = () => seedBase('record-selector', (db) => {
  createTable(db, table);
  db.exec(`INSERT INTO "Gens"("Nom") VALUES ('Un'), ('Deux'), ('Trois')`);
  seedForm(db, 'Fiche', formOn({}));
  seedForm(db, 'Liste', formOn({ DefaultView: 'continuous' }));
});
const rows = (page: Page) => page.evaluate(() => (window as unknown as { basecraft: BasecraftApi }).basecraft.rows.page('Gens', { offset: 0, limit: 100 })
  .then((p) => p.rows.map((r) => r.values[1])));
const shown = (page: Page, id: string) => page.locator(`[data-testid="${id}"]:visible`);

async function open(form: string) {
  const { app, page } = await launchApp({ args: [base()], env: FR });
  await page.getByTestId(`nav-item-form-${form}`).dblclick();
  return { app, page, nom: shown(page, 'form-ctl-Nom').first(), sel: shown(page, 'form-selector'), dirty: shown(page, 'form-dirty') };
}

test('click saves the dirty record', async () => {
  const { app, page, nom, sel, dirty } = await open('Fiche');
  try {
    await expect(nom).toHaveValue('Un');
    await nom.fill('Un bis');
    await expect(dirty).toBeVisible();
    await sel.click();
    await expect(dirty).toHaveCount(0);
    await expect.poll(() => rows(page)).toEqual(['Un bis', 'Deux', 'Trois']);
    await expect(sel).toHaveAttribute('data-selected', 'true');
  } finally { await app.close(); }
});

test('click on a clean record selects it', async () => {
  const { app, page, nom, sel } = await open('Fiche');
  try {
    await expect(nom).toHaveValue('Un');
    await expect(sel).not.toHaveAttribute('data-selected', 'true');
    await sel.click();
    await expect(sel).toHaveAttribute('data-selected', 'true');
    expect(await rows(page)).toEqual(['Un', 'Deux', 'Trois']);
  } finally { await app.close(); }
});

test('refused save keeps the record dirty', async () => {
  const { app, nom, sel, dirty, page } = await open('Fiche');
  try {
    await expect(nom).toHaveValue('Un');
    await nom.fill('refus');
    await sel.click();
    await expect(page.getByTestId('modal')).toContainText('Nom refusé');
    await expect(dirty).toBeVisible();
    await expect(sel).not.toHaveAttribute('data-selected', 'true');
  } finally { await app.close(); }
});

test('continuous form, another row', async () => {
  const { app, page, nom, dirty } = await open('Liste');
  try {
    await expect(nom).toHaveValue('Un');
    await nom.fill('Un bis');
    await expect(dirty).toBeVisible();
    await page.getByTestId('form-row-2').locator('.frun-selector').click();
    await expect(page.getByTestId('nav-record-input')).toHaveValue('3');
    await expect(shown(page, 'form-selector')).toHaveAttribute('data-selected', 'true');
    await expect(dirty).toHaveCount(0);
    expect(await rows(page)).toEqual(['Un bis', 'Deux', 'Trois']);
  } finally { await app.close(); }
});

test('new record row', async () => {
  const { app, page, sel } = await open('Liste');
  try {
    await expect(page.getByTestId('form-row-3')).toBeVisible();
    await page.getByTestId('form-row-3').locator('.frun-selector').click();
    await expect(page.getByTestId('nav-record-input')).toHaveValue('4');
    await expect(sel).toHaveAttribute('data-selected', 'true');
    expect(await rows(page)).toEqual(['Un', 'Deux', 'Trois']);
  } finally { await app.close(); }
});
