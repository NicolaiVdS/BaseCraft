// Acceptance of "VBA to Python at Access import", without Access: Ventes-complet.accdb is imported with a temp copy of its committed
// export folder (the copy gets a second form FDetail and three buttons on FClients: one opens FDetail on the current record and hides
// a control, one runs `Me.RecordSource = ...`, plus an unbound combo box). The report counts the converted modules and code-behind;
// the buttons run the converted procedures; a standard module's TODO is there; an edited module keeps its hidden `vba` field; and
// modules imported as comments by BaseCraft 0.6.0 (E5's format) convert from the editor's ribbon and from the Navigation Pane menu.
import { test, expect, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { saveObject } from '../../src/main/db/objects';
import type { BasecraftApi } from '../../src/shared/api';
import { copyComplet, copyExport, hasComplet, importTables, launch, removeTemp } from './recette-e2-common';
import { editorText, launchApp, seedBase } from './helpers';

const getModule = (page: Page, name: string) =>
  page.evaluate((n) => (window as unknown as { basecraft: BasecraftApi }).basecraft.objects.get('module', n), name)
    .then((r) => r.definition as { source: string; exports: { name: string }[]; vba?: { text: string; source: string } });
const editor = (page: Page) => page.locator('[data-testid="module-editor"]:visible');

/** The committed export folder, copied, plus what the buttons need (the fixture itself stays as the other specs count it). */
function vbaExport(): string {
  const dir = copyExport(false);
  const f1 = join(dir, 'forms/1.txt');
  let t = readFileSync(f1, 'utf8');
  const control = (kind: string, name: string, left: number, extra: string[]) => [
    `                Begin ${kind}`, `                    Left =${left}`, '                    Top =20', '                    Width =2000', '                    Height =283',
    `                    Name ="${name}"`, ...extra.map((l) => `                    ${l}`), '                End', ''].join('\n');
  const btn = (name: string, caption: string, left: number) => control('CommandButton', name, left, [`Caption ="${caption}"`, 'OnClick ="[Event Procedure]"']);
  const added = btn('BtnDetail', 'Detail', 343) + btn('BtnSource', 'Source', 2500)
    + control('ComboBox', 'CmbNom', 4700, ['RowSourceType ="Table/Query"', 'RowSource ="SELECT [N°], Nom FROM Clients ORDER BY Nom;"']);
  const at = t.indexOf('Begin TextBox', t.indexOf('Name ="Détail"'));
  const from = t.lastIndexOf('\n', at) + 1;
  t = t.slice(0, from) + added + t.slice(from);
  t += `

Private Sub BtnDetail_Click()
    DoCmd.OpenForm "FDetail", , , "[N°] = " & Me![N°]
    Me.Actif.Visible = False
End Sub

Private Sub BtnSource_Click()
    Me.RecordSource = "SELECT * FROM Clients WHERE [N°] > 1"
End Sub`;
  writeFileSync(f1, t);
  const detail = ['Version =21', 'Begin Form', '    RecordSource ="Clients"', '    Width =6000', '    Begin', '        Begin Section', '            Height =1200', '            Name ="Détail"', '            Begin',
    control('TextBox', 'N°', 1620, ['ControlSource ="N°"']).replace('Top =20', 'Top =100'), control('TextBox', 'Nom', 1620, ['ControlSource ="Nom"']).replace('Top =20', 'Top =600'),
    '            End', '        End', '    End', 'End', ''].join('\n');
  writeFileSync(join(dir, 'forms/2.txt'), detail);
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  m.objects.push({ type: 'form', name: 'FDetail', file: 'forms/2.txt' });
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  return dir;
}

/** What BaseCraft 0.6.0 (E5) saved for VBA it could not carry: its header, then every VBA line as a `# ` comment. */
const commented = (name: string, vba: string): { formatVersion: '1.0'; source: string; exports: [] } => ({
  formatVersion: '1.0', exports: [],
  source: [`# VBA module "${name}" imported from Access. Not converted: rewrite it in Python.`, ...vba.split('\n').map((l) => (l === '' ? '#' : `# ${l}`))].join('\n'),
});

test('import converts the VBA: report counts, the buttons of the converted code-behind, a TODO in a module, an edited module keeps its VBA', async () => {
  // the folder import still links the tables through ODBC (the data is read from the .accdb itself), so this test needs the real file;
  // test 2 needs no .accdb and runs everywhere
  test.skip(!hasComplet, 'Ventes-complet.accdb is not committed: copy it from the original files');
  test.setTimeout(480_000);
  let dir: string | undefined, exp: string | undefined, app: Awaited<ReturnType<typeof launch>>['app'] | undefined;
  try {
    const c = copyComplet();
    dir = c.dir;
    exp = vbaExport();
    const l = await launch(c.path, exp);
    app = l.app;
    const page = l.page;
    await importTables(page, ['Clients', 'Commandes', 'Divers'], 'folder', { macros: true });
    const mods = page.getByTestId('report-line-moduleConverted');
    await expect(mods).toHaveCount(3);
    await expect(mods.filter({ hasText: 'ModOutils' })).toHaveCount(1);
    await expect(page.getByTestId('report-line-moduleConverted').filter({ hasText: 'ModVentes' })).toContainText(/\d+ lignes, 5 à finir/);
    await expect(page.getByTestId('report-line-moduleConverted').filter({ hasText: 'Panier' })).toContainText(/\d+ lignes, 0 à finir/);
    await expect(page.getByTestId('report-line-codeBehindConverted')).toHaveCount(1);
    await expect(page.getByTestId('report-line-codeBehindConverted')).toContainText('FClients');
    await expect(page.getByTestId('report-line-codeBehindConverted')).toContainText('Form_FClients');
    await expect(page.getByTestId('report-line-moduleNotConverted')).toHaveCount(0);
    await page.getByTestId('import-close').click();
    await expect(page.getByTestId('nav-item-form-FDetail')).toBeVisible();

    // the buttons: 4 customers; Source narrows the form to N° > 1, and a filter by selection, its toggle and a combo box work on that source
    await page.getByTestId('nav-item-form-FClients').dblclick();
    const ctl = (n: string) => page.getByTestId(`form-ctl-${n}`);
    const count = page.getByTestId('nav-record-count').last(); // the form's own bar: the subform Fille21 (a datasheet made at import) has its own, earlier in the page
    await expect(count).toHaveText('4', { timeout: 120_000 });
    await ctl('BtnSource').click();
    await expect(count).toHaveText('3', { timeout: 60_000 });
    await expect(page.getByTestId('form-run-error')).toHaveCount(0);
    await expect(page.getByTestId('nav-filtered').last()).toBeDisabled(); // no stale filter on the new source
    await page.getByTestId('ribbon-tab-home').click();
    await ctl('Ville').click();
    await expect(ctl('Ville')).toBeFocused();
    await expect(ctl('Ville')).toHaveValue('LYON'); // first record of N° > 1 (Martin)
    await page.getByTestId('cmd-filterSelection').click();
    await page.getByTestId('filter-menu-equals').click();
    await expect(page.getByTestId('nav-filtered').last()).toHaveAttribute('aria-pressed', 'true');
    await expect(count).toHaveText('1'); // only LYON itself: the equality is exact (Lyon, Lyôn differ)
    await page.getByTestId('cmd-filterToggle').click();
    await expect(count).toHaveText('3');
    await expect(page.getByTestId('nav-filtered').last()).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('form-ctl-CmbNom-toggle').click();
    await expect(page.getByTestId('form-list-CmbNom').getByRole('option')).toHaveCount(4); // the combo reads Clients, not the form's source
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('form-list-CmbNom')).toBeHidden();
    await expect(page.getByTestId('form-run-error')).toHaveCount(0);

    // Detail: opens FDetail on the current record and hides Actif
    await expect(ctl('Actif')).toBeVisible();
    const n = await ctl('N°').inputValue();
    await ctl('BtnDetail').click();
    await expect(page.getByTestId('doc-tab-form-FDetail')).toBeVisible({ timeout: 60_000 });
    const shown = page.locator('section[role=tabpanel]:not([hidden])');
    await expect(shown.getByTestId('nav-record-count')).toHaveText('1', { timeout: 30_000 });
    await expect(shown.getByTestId('form-row-0').getByTestId('form-ctl-N°')).toHaveValue(n);
    await page.getByTestId('doc-tab-form-FClients').click();
    await expect(ctl('Actif')).toBeHidden();
    await page.getByTestId('doc-tab-close-form-FDetail').click();
    await page.getByTestId('doc-tab-close-form-FClients').click();
    // the filter by selection changed the form's view: closing asks, as Access does (since e205c377), and No leaves the stored form as imported
    await expect(page.getByTestId('modal')).toContainText('FClients');
    await page.getByTestId('modal-btn-no').click();

    // a standard module: its TODO line is in the editor
    await page.getByTestId('nav-item-module-ModVentes').dblclick();
    await expect(editor(page)).toBeVisible();
    await expect.poll(() => editorText(editor(page))).toMatch(/# TODO VBA \(line \d+, declare\)/);
    await editor(page).locator('.cm-content').click();
    await expect(editor(page).locator('.cm-content')).toBeFocused();
    await page.keyboard.press('Control+End'); // CodeMirror draws the lines in view only: the last procedure's TODO
    await expect.poll(() => editorText(editor(page))).toMatch(/# TODO VBA \(line \d+, office\)/);

    // edited, saved, closed, reopened: the edit is there and the hidden `vba` field is still in the saved definition
    const before = (await getModule(page, 'ModVentes')).vba;
    expect(before?.text).toContain('Public Function TotalTTC');
    await editor(page).locator('.cm-content').click();
    await expect(editor(page).locator('.cm-content')).toBeFocused();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('\n# edited by hand');
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await getModule(page, 'ModVentes')).source).toContain('# edited by hand');
    expect((await getModule(page, 'ModVentes')).vba).toEqual(before);
    await page.getByTestId('doc-tab-close-module-ModVentes').click();
    await page.getByTestId('nav-item-module-ModVentes').dblclick();
    await editor(page).locator('.cm-content').click();
    await expect(editor(page).locator('.cm-content')).toBeFocused();
    await page.keyboard.press('Control+End');
    await expect.poll(() => editorText(editor(page))).toContain('# edited by hand');
    expect((await getModule(page, 'ModVentes')).vba).toEqual(before);
  } finally {
    await app?.close();
    removeTemp(...[dir, exp].filter((d): d is string => d !== undefined));
  }
});

test('Convert VBA to Python on modules imported as comments: from the editor (undo, again, saved) and from the Navigation Pane menu', async () => {
  test.setTimeout(240_000);
  const vba = 'Public Function Double2(x)\n    Double2 = x * 2\nEnd Function\n';
  const base = seedBase('vba-comments', (db) => {
    for (const n of ['VbaA', 'VbaB']) {
      const r = saveObject(db, 'module', n, commented(n, vba), null);
      if (!r.ok) throw new Error(r.reason);
    }
  });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  try {
    // editor: confirm, the Python is there and saved with its exports
    await page.getByTestId('nav-item-module-VbaA').dblclick();
    await expect(editor(page)).toBeVisible();
    const first = await editorText(editor(page));
    expect(first).toMatch(/^# VBA module "VbaA" imported from Access/);
    await page.getByTestId('ribbon-tab-moduleDesign').click();
    await page.getByTestId('cmd-convertVba').click();
    await page.getByTestId('modal-btn-ok').click();
    await expect.poll(() => editorText(editor(page)), { timeout: 60_000 }).toContain('def Double2(');
    await expect.poll(async () => (await getModule(page, 'VbaA')).exports.map((e) => e.name), { timeout: 60_000 }).toEqual(['Double2']);
    expect((await getModule(page, 'VbaA')).vba?.text).toContain('Public Function Double2');
    // Ctrl+Z puts the commented text back
    await editor(page).locator('.cm-content').click();
    await expect(editor(page).locator('.cm-content')).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => editorText(editor(page))).toBe(first);
    // again, then saved
    await page.getByTestId('ribbon-tab-moduleDesign').click();
    await page.getByTestId('cmd-convertVba').click();
    await page.getByTestId('modal-btn-ok').click();
    await expect.poll(() => editorText(editor(page)), { timeout: 60_000 }).toContain('def Double2(');
    await expect.poll(async () => (await getModule(page, 'VbaA')).source, { timeout: 60_000 }).toContain('def Double2(');
    await page.getByTestId('doc-tab-close-module-VbaA').click();

    // Navigation Pane menu, the module closed
    await page.getByTestId('nav-item-module-VbaB').click({ button: 'right' });
    await page.getByTestId('nav-menu-convertVba').click();
    await page.getByTestId('modal-btn-ok').click();
    await expect.poll(async () => (await getModule(page, 'VbaB')).exports.map((e) => e.name), { timeout: 60_000 }).toEqual(['Double2']);
    expect((await getModule(page, 'VbaB')).source).toContain('def Double2(');
    expect((await getModule(page, 'VbaB')).vba?.source).toBe('VbaB');
  } finally {
    await app.close();
    removeTemp(dirname(base));
  }
});
