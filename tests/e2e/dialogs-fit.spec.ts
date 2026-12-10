// Every dialog, opened once, keeps the layout rules (dialog-check.ts: a no sideways scroll, b title and buttons in view, c labels whole on
// one line, d never a strip, e nothing cut, outside or overlapping) in French and German at 1366x768, as the normal suite.
// Wider runs (BASECRAFT_DIALOGS_LANGS=fr,de,pl,..., BASECRAFT_DIALOGS_SIZE=1000x620, BASECRAFT_DIALOGS_THEME=dark) append the faults
// to BASECRAFT_DIALOGS_REPORT instead of failing, and BASECRAFT_DIALOGS_SHOTS=<folder> saves a picture of each dialog.
import { test, expect } from '@playwright/test';
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTable } from '../../src/main/db/schema';
import { saveObject } from '../../src/main/db/objects';
import { seedSales, seedSalesRelation } from '../../src/main/query/test-db';
import type { MacroItem } from '../../src/shared/macro/model';
import { makeA6Xlsx } from './fixtures/make-a6-xlsx';
import { clients } from '../../src/shared/test-fixtures';
import { checkDialogs, type DialogFault } from './dialog-check';
import { GROUPS, type Ctx, type SeedName } from './dialogs-list';
import { launchApp, SALES_QUERIES, seedBase, seedReportsE2E, seedSalesE2E } from './helpers';

const REGIONS: Record<string, string> = { fr: 'fr-FR', de: 'de-DE', en: 'en-US', es: 'es-ES', it: 'it-IT', ja: 'ja-JP', ko: 'ko-KR', nl: 'nl-NL', pt: 'pt-BR', pl: 'pl-PL', zh: 'zh-CN' };
const LANGS = (process.env.BASECRAFT_DIALOGS_LANGS ?? 'fr,de').split(',');
const [W, H] = (process.env.BASECRAFT_DIALOGS_SIZE ?? '1366x768').split('x').map(Number);
const REPORT = process.env.BASECRAFT_DIALOGS_REPORT;
const SHOTS = process.env.BASECRAFT_DIALOGS_SHOTS;
const SEEDS: Record<SeedName, (n: string) => string> = {
  sales: (n) => seedSalesE2E(n),
  reports: (n) => seedBase(n, seedReportsE2E),
  empty: (n) => seedBase(n, (db) => { createTable(db, clients); }),
  datamacros: (n) => seedBase(n),
  // the sales base with an action query of each kind, macros (a message box, a failure, a conversion) and a module
  sweep: (n) => seedBase(n, (db) => {
    seedSales(db);
    seedSalesRelation(db);
    for (const [q, sql] of SALES_QUERIES) saveObject(db, 'query', q, { formatVersion: '1.0', sql }, null);
    for (const [q, sql] of [['QDouble', 'UPDATE Commandes SET Montant = Montant * 2 WHERE Client = 2;'], ['QSuppr', 'DELETE FROM Commandes WHERE Client = 2;'],
      ['QCopie', 'SELECT * INTO CmdCopie FROM Commandes;'], ['QAjout', 'INSERT INTO Commandes (Client, Montant) SELECT Client, Montant FROM Commandes;']]) {
      saveObject(db, 'query', q!, { formatVersion: '1.0', sql: sql! }, null);
    }
    const act = (action: string, args: Record<string, string> = {}): MacroItem => ({ k: 'action', action, args });
    const macro = (name: string, items: MacroItem[]) => saveObject(db, 'macro', name, { formatVersion: '1.0', items }, null);
    macro('MMessage', [act('MessageBox', { Message: '"Cette opération va traiter toutes les commandes du client choisi, puis envoyer un message de confirmation à chacun des contacts de la liste."', Beep: 'no', Type: 'warning', Title: 'Traitement des commandes' })]);
    macro('MEchec', [act('OpenForm', { FormName: 'Inexistant' })]);
    macro('MConv', [act('SetTempVar', { Name: 'x', Expression: '5' }), act('Beep')]);
  }),
};

for (const lang of LANGS) {
  for (const group of GROUPS) {
    test(`dialogs fit: ${group.name} (${lang})`, async () => {
      test.setTimeout(240_000);
      const dir = mkdtempSync(join(tmpdir(), 'bc-dlg-'));
      const csv = join(dir, 'import.csv');
      writeFileSync(csv, 'Nom,Ville,Montant\nDupont,Lyon,12.5\nMartin,Brest,8\n', 'utf8');
      const xlsx = join(dir, 'import.xlsx');
      await makeA6Xlsx(xlsx);
      const xml = join(dir, 'import.xml');
      writeFileSync(xml, '<?xml version="1.0" encoding="UTF-8"?>\n<dataroot><Clients><Nom>Dupont</Nom><Ville>Lyon</Ville></Clients><Clients><Nom>Martin</Nom><Ville>Brest</Ville></Clients></dataroot>', 'utf8');
      const env = { BASECRAFT_REGION: REGIONS[lang], BASECRAFT_E2E_IMPORT_PATH: csv, BASECRAFT_E2E_LINK_PATH: seedSalesE2E(`dlg-link-${lang}`), BASECRAFT_E2E_EXPORT_PATH: join(dir, 'export.txt'), BASECRAFT_E2E_FAKE_SERVER: '1', BASECRAFT_E2E_FAKE_ODBC: '1', BASECRAFT_E2E_EXCEL_PATH: xlsx, BASECRAFT_E2E_XML_PATH: xml };
      const { app, page } = await launchApp({ args: [SEEDS[group.seed](`dlg-${group.seed}-${lang}`)], env });
      await app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(300, 300); b.setSize(w, h); }, [W, H]);
      if (process.env.BASECRAFT_DIALOGS_THEME) await page.emulateMedia({ colorScheme: process.env.BASECRAFT_DIALOGS_THEME as 'dark' });
      const faults: string[] = [];
      try {
        for (const step of group.steps) {
          let n = 0;
          const c: Ctx = {
            page, app, env,
            look: async (label) => {
              await expect(page.locator('.modal').last()).toBeVisible();
              await page.waitForTimeout(250);
              const found: DialogFault[] = await checkDialogs(page);
              for (const f of found) {
                const line = JSON.stringify({ step: step.id, page: label ?? '', ...f });
                if (REPORT) appendFileSync(REPORT, line + '\n'); else faults.push(line);
              }
              if (SHOTS && lang === 'fr') {
                mkdirSync(SHOTS, { recursive: true });
                await page.locator('.modal').last().screenshot({ path: join(SHOTS, `${step.id}${n ? `-${n}` : ''}.png`) }).catch(() => {});
              }
              n++;
            },
          };
          const tidy = async (): Promise<void> => {
            if (await page.getByTestId('bs-back').count()) { await page.keyboard.press('Escape'); await page.getByTestId('bs-back').click().catch(() => {}); }   // a step that failed inside the backstage
            for (let i = 0; i < 3 && (await page.locator('.modal').count()); i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(200);
              for (const id of ['wiz-cancel', 'import-btn-cancel', 'migrate-cancel']) { const b = page.getByTestId(id); if (await b.count()) await b.click().catch(() => {}); } }
          };
          for (let attempt = 0; attempt < 2; attempt++) {   // a slow machine can miss a click once: a second try tells a flake from a real failure
            try {
              n = 0;
              await step.run(c);
              if (!n) await c.look();
              break;
            } catch (e) {
              if (attempt === 0) { await tidy(); continue; }
              if (SHOTS) await page.screenshot({ path: join(SHOTS, `FAILED-${step.id}.png`) }).catch(() => {});
              const line = JSON.stringify({ step: step.id, lang, rule: 'open', what: String(e).slice(0, 200) });
              if (REPORT) appendFileSync(REPORT, line + '\n'); else faults.push(line);
            }
          }
          if (step.close) await step.close(c).catch(() => {});
          await tidy();
        }
      } finally { await app.close(); }
      expect(faults, `${lang}`).toEqual([]);
    });
  }
}
