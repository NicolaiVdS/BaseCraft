// The down arrow of every ribbon command that drops something down: shown (aria-haspopup => .rcaret), inside its button, never over the label
// (a large button's follows the last word), in the 11 languages and in every tab of a datasheet, a form and a report.
import { test, expect, type Page } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import type { DesignDoc } from '../../src/shared/design/model';
import { clients } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm, seedReportsE2E } from './helpers';

const LANGUAGES = ['de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'zh'];
const fiche: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: { Width: 9072 }, sections: [
  { kind: 'formHeader', height: 0, props: { Visible: false }, controls: [] },
  { kind: 'detail', height: 4536, props: {}, controls: [{ kind: 'textBox', name: 'Nom', left: 1701, top: 0, width: 2268, height: 340, props: { ControlSource: 'Nom' } }] },
  { kind: 'formFooter', height: 0, props: { Visible: false }, controls: [] }] };

/** What is wrong with the arrows of the tab shown. */
const problems = (page: Page) => page.evaluate(() => {
  const out: string[] = [];
  const hit = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  for (const b of document.querySelectorAll<HTMLElement>('.rbody [data-cmd]')) {
    const id = b.dataset.cmd!;
    const caret = b.querySelector('.rcaret');
    if (b.getAttribute('aria-haspopup') && !caret && !b.classList.contains('rbox') && !b.classList.contains('rsplit-menu') && !b.querySelector('.cbx')) out.push(`${id}: drops down, no arrow`);
    if (!caret) continue;
    const c = caret.getBoundingClientRect(), r = b.getBoundingClientRect();
    if (c.right > r.right + 0.5 || c.left < r.left - 0.5 || c.bottom > r.bottom + 0.5) out.push(`${id}: arrow outside its button`);
    const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const range = document.createRange(); range.selectNodeContents(n);
      for (const t of range.getClientRects()) if (hit(t, c)) out.push(`${id}: arrow over the label`);
    }
  }
  return out;
});
const found = new Set<string>();   // every problem of every language, reported together
const tabs = async (page: Page, what: string) => {
  const ids = await page.locator('[role="tab"][data-testid^="ribbon-tab-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!));
  for (const id of ids) { await page.getByTestId(id).click(); for (const p of await problems(page)) found.add(`${what} ${id} ${p}`); }
};

test('ribbon down arrows: shown, inside the button, never over the label, in 11 languages', async () => {
  test.setTimeout(400000);
  const base = seedBase('fleches', (db) => { createTable(db, clients); seedForm(db, 'Fiche', fiche); seedReportsE2E(db); });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  const cur = page.locator('.doc:not([hidden])');
  try {
    await page.getByTestId('nav-item-Clients').dblclick();
    await page.getByTestId('nav-item-form-Fiche').click({ button: 'right' }); await page.getByTestId('nav-menu-design').click();
    await page.getByTestId('nav-item-report-Factures par client').click({ button: 'right' }); await page.getByTestId('nav-menu-design').click();
    for (const code of LANGUAGES) {
      await page.getByTestId('ribbon-tab-file').click(); await page.getByTestId('bs-options').click();
      await page.getByTestId('opt-lang').selectOption(code); await page.getByTestId('bs-back').click();
      for (const doc of ['Clients', 'form-Fiche', 'report-Factures par client']) {
        await page.getByTestId(`doc-tab-${doc}`).or(page.getByTestId(`doc-tab-table-${doc}`)).click();
        if (doc.startsWith('form')) await cur.getByTestId('ctl-Nom').click();
        await tabs(page, `${code} ${doc}`);
      }
    }
    expect([...found]).toEqual([]);
  } finally { await app.close(); }
});
