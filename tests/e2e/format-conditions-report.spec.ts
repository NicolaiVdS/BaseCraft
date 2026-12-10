// Conditional Formatting in a report (the form's is in format-background-conditions.spec.ts), and the dialog's size: no horizontal scroll bar nor
// cut text in any language or in a small window, a long list scrolls while the buttons stay in view; why the button is greyed.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { launchApp, pickView, seedBase, seedReportsE2E } from './helpers';

const LANGUAGES = ['de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'zh'];
async function language(page: Page, code: string) {
  await page.getByTestId('ribbon-tab-file').click();
  await page.getByTestId('bs-options').click();
  await page.getByTestId('opt-lang').selectOption(code);
  await page.getByTestId('bs-back').click();
}
/** Nothing of the dialog sticks out of it: no horizontal scroll bar, every child inside its frame, the buttons in the window. */
async function fits(page: Page, what: string) {
  const modal = page.getByTestId('modal');
  const bad = await modal.evaluate((m) => {
    const box = m.getBoundingClientRect();
    const out: string[] = [];
    if (m.scrollWidth > m.clientWidth) out.push(`horizontal scroll ${m.scrollWidth} > ${m.clientWidth}`);
    for (const e of m.querySelectorAll<HTMLElement>('.cond-rule, .cond-rule *, .modal-buttons, .modal-buttons *')) {
      const r = e.getBoundingClientRect();
      if (r.width && (r.right > box.right + 0.5 || r.left < box.left - 0.5)) out.push(`${e.tagName}.${e.className} ${Math.round(r.right)} > ${Math.round(box.right)}`);
    }
    const hs = [...m.querySelectorAll('.cond-rule')].map((r) => Math.round(r.getBoundingClientRect().height));
    if (hs.some((h) => h !== hs[0])) out.push(`rules of different heights ${hs}`);
    const ok = document.querySelector('[data-testid="cond-cancel"]')!.getBoundingClientRect();
    if (ok.bottom > innerHeight || ok.right > innerWidth) out.push('buttons outside the window');
    return out;
  });
  expect(bad, what).toEqual([]);
}
const widest = async (page: Page, i: number) => {
  await page.getByTestId('cond-add').click();
  await page.getByTestId(`cond-op-${i}`).selectOption('greaterEqual');   // the longest operator text, with a colour set below
  await page.getByTestId(`cond-back-${i}`).click();
  await page.getByTestId(`cond-picker-${i}`).getByTestId('colorpicker-more').locator('input').fill('#ffcc00');
};

test('report: Conditional Formatting works, says why it is greyed, and its dialog fits', async ({}, info) => {
  test.setTimeout(300000);
  const base = seedBase('cond-etat', seedReportsE2E);
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR' } });
  const cur = page.locator('.doc:not([hidden])');
  const size = (w: number, h: number) => app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(300, 300); b.setSize(w, h); }, [w, h]);
  try {
    await page.getByTestId('nav-item-report-Factures par client').click({ button: 'right' });
    await page.getByTestId('nav-menu-design').click();
    await page.getByTestId('ribbon-tab-format').click();
    // greyed: nothing selected (the tooltip says what is needed); several text boxes take the same rules at once
    const button = page.getByTestId('cmd-conditionalFormatting');
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute('title', /zones de texte/);
    await cur.getByTestId('ctl-Client').click();
    await cur.getByTestId('ctl-Montant').click({ modifiers: ['Shift'] });
    await expect(button).toBeEnabled();
    await cur.getByTestId('ctl-Montant').click();
    await expect(button).toBeEnabled();
    await expect(button).not.toHaveAttribute('title', /zones de texte/);

    // empty: the dialog is not a strip
    await button.click();
    const modal = page.getByTestId('modal');
    await expect(page.getByTestId('cond-dialog')).toBeVisible();
    expect((await modal.boundingBox())!.height).toBeGreaterThan(260);
    await fits(page, 'empty');
    // a rule: greater than 0,05, yellow background
    await page.getByTestId('cond-add').click();
    await page.getByTestId('cond-op-0').selectOption('greater');
    await page.getByTestId('cond-a-0').fill('0,05');
    await page.getByTestId('cond-back-0').click();
    await page.getByTestId('cond-picker-0').getByTestId('colorpicker-more').locator('input').fill('#ffcc00');
    await fits(page, 'one rule');
    await page.getByTestId('cond-ok').click();
    await expect(page.getByTestId('cond-dialog')).toHaveCount(0);

    // the rule works in the preview
    await page.getByTestId('ribbon-tab-reportDesign').click();
    await pickView(page, 'viewPrintPreview');
    await cur.locator('.bc-page').first().waitFor();
    const yellow = () => cur.locator('.bc-line').evaluateAll((ls) => ls.filter((l) => /€/.test(l.textContent ?? '')).filter((l) =>
      [l, l.parentElement!].some((e) => getComputedStyle(e as HTMLElement).backgroundColor === 'rgb(255, 204, 0)')).length);
    await expect.poll(yellow).toBeGreaterThan(0);
    await pickView(page, 'viewDesign');

    // every language: the longest rule (between, with colours) fits
    for (const code of LANGUAGES) {
      await language(page, code);
      await cur.getByTestId('ctl-Montant').click();
      await page.getByTestId('ribbon-tab-format').click();
      await page.getByTestId('cmd-conditionalFormatting').click();
      await expect(page.getByTestId('cond-dialog')).toBeVisible();
      await page.getByTestId('cond-add').click();
      await page.getByTestId('cond-add').click();
      await page.getByTestId('cond-op-1').selectOption('equal');
      await fits(page, code);
      await page.getByTestId('cond-cancel').click();
    }
    await language(page, 'fr');

    // a small window, six rules: the list scrolls, the buttons stay in view
    await size(900, 520);
    await cur.getByTestId('ctl-Montant').click();
    await page.getByTestId('ribbon-tab-format').click();
    await page.getByTestId('cmd-conditionalFormatting').click();
    for (let i = 1; i < 6; i++) await widest(page, i);
    await fits(page, 'six rules, small window');
    expect(await page.locator('.cond-rules').evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);
    await expect(page.getByTestId('cond-ok')).toBeInViewport();
    await page.screenshot({ path: info.outputPath('six-rules.png') });
    await page.getByTestId('cond-cancel').click();
  } finally { await app.close(); }
});
