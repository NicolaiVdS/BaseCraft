// Data macros as Access has them (batch 17): the blocks LookUpRecord, EditRecord and ForEachRecord built in the designer's language (French), run on a write, an error
// of an After event written in the application log, File > View Application Log Table, and a named macro with a parameter run as a user macro's RunDataMacro does
// (its engine is unit tested, tests in src/renderer/macro/engine.test.ts).
import { test, expect, type Page } from '@playwright/test';
import { createTable, tableDesign } from '../../src/main/db/schema';
import { insertRow } from '../../src/main/db/write-layer';
import { localeInfo } from '../../src/shared/locale-format';
import type { DataMacros } from '../../src/shared/macro/data-macro';
import type { MacroItem } from '../../src/shared/macro/model';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const act = (action: string, args: Record<string, string> = {}, items?: MacroItem[]): MacroItem => ({ k: 'action', action, args, ...(items && { items }) });
const num = { numberSize: 'longInteger' as const };
const seed = (name: string) => seedBase(name, async (db) => {
  const info = localeInfo('fr-FR');
  createTable(db, t('Lignes', [f('N°', 'autoNumber'), f('Article', 'number', num), f('Quantité', 'number', num)]));
  createTable(db, t('Articles', [f('Code', 'number', { ...num, primaryKey: true }), f('Stock', 'number', num), f('Vendu', 'number', num)]));
  const articles = tableDesign(db, 'Articles');
  for (const [code, stock] of [[1, 100], [2, 50], [3, 0]]) await insertRow(db, articles, { Code: code!, Stock: stock!, Vendu: 0 }, info);
});
const rows = async (page: Page, table: string) =>
  (await page.evaluate((n) => (window as any).basecraft.rows.page(n, { offset: 0, limit: 100 }), table)).rows.map((r: { values: unknown[] }) => r.values) as unknown[][];
const save = (page: Page, table: string, dm: DataMacros) => page.evaluate((a: { n: string; m: unknown }) => (window as any).basecraft.tables.saveDataMacros(a.n, a.m), { n: table, m: dm });

test('blocks in the designer (French), run on a write; an error of an After event goes to the application log', async () => {
  test.setTimeout(180_000);
  const { app, page } = await launchApp({ args: [await seed('t17-blocks')], env: FR });
  try {
    await save(page, 'Lignes', { events: { afterInsert: { formatVersion: '1.0', items: [
      act('LookUpRecord', { TableName: 'Articles', WhereCondition: '[Code] = [Lignes].[Article]' }, [act('EditRecord', {}, [
        act('SetField', { Name: 'Stock', Value: '[Stock] - [Lignes].[Quantité]' }), act('SetField', { Name: 'Vendu', Value: '[Vendu] + [Lignes].[Quantité]' })])]),
      act('ForEachRecord', { TableName: 'Articles', WhereCondition: '[Stock] < 0' }, [act('LogEvent', { Description: '="Stock négatif : " & [Articles].[Code]' })]),
    ] } } });
    await page.getByTestId('nav-item-Lignes').dblclick();
    await page.getByTestId('ribbon-tab-table').click();
    await page.getByTestId('cmd-afterInsert').click();
    await expect(page.getByTestId('macro-design')).toBeVisible();
    await expect(page.getByTestId('macro-item-0')).toContainText('RechercherEnregistrement');
    await expect(page.getByTestId('macro-item-1')).toContainText('PourChaqueEnregistrement');
    await page.screenshot({ path: test.info().outputPath('data-macro-blocks-fr.png') });
    // the catalog of an After event offers the blocks, a Before event only looks up, sets and refuses
    await page.getByTestId('cmd-actionCatalog').click();
    for (const a of ['CreateRecord', 'EditRecord', 'ForEachRecord', 'LookUpRecord', 'DeleteRecord', 'LogEvent', 'SetReturnVar', 'OnError']) await expect(page.getByTestId(`macro-catalog-item-${a}`)).toBeVisible();

    // a write runs them: the stock moves, a line past the stock leaves a line in the log (the write stays)
    await page.evaluate(() => (window as any).basecraft.rows.insert('Lignes', { Article: 1, Quantité: 30 }));
    await page.evaluate(() => (window as any).basecraft.rows.insert('Lignes', { Article: 3, Quantité: 5 }));
    await expect.poll(async () => (await rows(page, 'Articles')).map((r) => r.slice(1))).toEqual([[70, 30], [50, 0], [-5, 5]]);
    expect(await rows(page, 'Lignes')).toHaveLength(2);
    const log = await rows(page, 'USysApplicationLog');
    expect(log.map((r) => [r[3], r[4], r[1]])).toEqual([[1, 'User', 'Lignes.AfterInsert']]);
    expect(String(log[0]![6])).toBe('Stock négatif : 3');

    // File > View Application Log Table opens it
    await page.getByTestId('ribbon-tab-file').click();
    await page.getByTestId('bs-applog').click();
    await expect(page.getByTestId('doc-tab-USysApplicationLog')).toBeVisible();
    await expect(page.getByTestId('nav-item-USysApplicationLog')).toHaveCount(0);   // a system object: not in the pane
    await page.screenshot({ path: test.info().outputPath('application-log-fr.png') });
  } finally {
    await app.close();
  }
});

test('a named data macro with a parameter and a return value, run through the channel a user macro uses', async () => {
  test.setTimeout(180_000);
  const { app, page } = await launchApp({ args: [await seed('t17-named')], env: FR });
  try {
    await save(page, 'Articles', { named: { Reserver: { formatVersion: '1.0', params: [{ name: 'quantite', description: 'La quantité à retirer' }], items: [
      act('LookUpRecord', { TableName: 'Articles', WhereCondition: '[Code] = 2' }, [act('EditRecord', {}, [act('SetField', { Name: 'Stock', Value: '[Stock] - [quantite]' })])]),
      act('SetReturnVar', { Name: 'reste', Expression: '48' })] } as never } });
    const r = await page.evaluate(() => (window as any).basecraft.tables.runDataMacro('Articles.Reserver', { quantite: 2 }));
    expect(r).toEqual({ ok: true, returnVars: { reste: 48 } });
    await expect.poll(async () => (await rows(page, 'Articles')).map((x) => x[1])).toEqual([100, 48, 0]);
    expect(await page.evaluate(() => (window as any).basecraft.tables.runDataMacro('Articles.Reserver', {}))).toMatchObject({ ok: false, number: -8408 });
  } finally {
    await app.close();
  }
});
