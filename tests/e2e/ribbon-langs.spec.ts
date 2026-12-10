import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createTable } from '../../src/main/db/schema';
import type { BasecraftApi } from '../../src/shared/api';
import { clients } from '../../src/shared/test-fixtures';
import { launchApp, seedBase } from './helpers';

// Long labels (German, Dutch, Polish, Portuguese) at 1024 px: a large button's label takes at most two lines, never runs into the
// group label, and neighbouring large buttons keep a gap. BASECRAFT_RIBBON_SHOTS=<folder> also saves a picture of every tab.
const REGIONS: Record<string, string> = { fr: 'fr-FR', de: 'de-DE', en: 'en-US', nl: 'nl-NL', pt: 'pt-BR', pl: 'pl-PL', ja: 'ja-JP', ko: 'ko-KR', zh: 'zh-CN', es: 'es-ES', it: 'it-IT' };
const SHOTS = process.env.BASECRAFT_RIBBON_SHOTS;

async function bigProblems(page: Page, tab: string): Promise<string[]> {
  return page.evaluate((tabId) => {
    const out: string[] = [];
    const big = [...document.querySelectorAll<HTMLElement>('.rbody .rbtn-lg')];
    for (const b of big) {
      const id = b.getAttribute('data-testid');
      const span = b.querySelector('span');
      if (span) {
        const lines = Math.round(span.getBoundingClientRect().height / (parseFloat(getComputedStyle(span).lineHeight) || 14.4));
        if (lines > 2) out.push(`${tabId}: ${id} label takes ${lines} lines`);
        const label = b.closest('.rgroup')?.querySelector('.rlabel')?.getBoundingClientRect();
        if (label && span.getBoundingClientRect().bottom > label.top + 0.5) out.push(`${tabId}: ${id} label runs into the group label`);
      }
    }
    big.forEach((a, i) => {
      for (const c of big.slice(i + 1)) {
        const r = a.getBoundingClientRect(), s = c.getBoundingClientRect();
        const sameRow = Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top) > 0.5;
        const gap = Math.max(s.left - r.right, r.left - s.right);
        if (sameRow && gap < 3) out.push(`${tabId}: ${a.getAttribute('data-testid')} and ${c.getAttribute('data-testid')} touch (gap ${gap.toFixed(1)})`);
      }
    });
    return out;
  }, tab);
}

for (const lang of Object.keys(REGIONS)) {
  test(`ribbon at 1024 px: big buttons keep two lines and a gap (${lang})`, async () => {
    test.setTimeout(240_000);
    const base = seedBase(`ruban-${lang}`, (db) => createTable(db, clients));
    const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: REGIONS[lang] } });
    try {
      for (const [kind, name] of [['query', 'Liste'], ['form', 'Saisie'], ['report', 'Factures']] as const) {
        await page.evaluate(([k, n]) =>
          (window as unknown as { basecraft: BasecraftApi }).basecraft.objects.save(k, n,
            k === 'query' ? { formatVersion: '1.0', sql: 'SELECT * FROM [Clients];' } : { formatVersion: '1.0', sections: [] }, null), [kind, name] as const);
      }
      await page.reload();
      await page.waitForSelector('[data-testid="app-root"]', { state: 'attached' });
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 720));
      await expect.poll(() => page.evaluate(() => Math.abs(window.innerWidth - 1024) <= 20)).toBe(true);
      const problems: string[] = [];
      const check = async (tabs: string[]) => {
        for (const id of tabs) {
          await page.getByTestId(`ribbon-tab-${id}`).click();
          await expect(page.getByTestId(`ribbon-tab-${id}`)).toHaveAttribute('aria-selected', 'true');
          await page.waitForTimeout(150);
          problems.push(...(await bigProblems(page, id)));
          if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.locator('header.ribbon').screenshot({ path: join(SHOTS, `${lang}-${id}.png`) }); }
        }
      };
      const contexts: [() => Promise<void>, string[]][] = [
        [async () => {}, ['home', 'create', 'externalData', 'databaseTools', 'help']],
        [() => page.getByTestId('nav-item-Clients').dblclick(), ['tableFields', 'table']],
        [() => page.getByTestId('status-view-design').click(), ['design']],
        [async () => { await page.getByTestId('nav-item-query-Liste').dblclick(); await page.getByTestId('status-view-design').click(); }, ['queryDesign']],
        [async () => { await page.getByTestId('nav-item-form-Saisie').dblclick(); await page.getByTestId('status-view-design').click(); }, ['formDesign', 'arrange', 'format']],
        [() => page.getByTestId('nav-item-report-Factures').dblclick(), ['printPreview']],
        [() => page.getByTestId('status-view-design').click(), ['reportDesign', 'pageSetup']],
      ];
      for (const [open, tabs] of contexts) { await open(); await check(tabs); }
      expect(problems).toEqual([]);
    } finally {
      await app.close();
    }
  });
}
