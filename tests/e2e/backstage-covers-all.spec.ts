// The File tab (Backstage) covers the whole window below the title bar, above every document (tabbed, overlapping windows, pop-up forms):
// nothing of the base shows through or over it, the keyboard stays in it, Esc gives the documents back as they were.
import { test, expect, type Page } from '@playwright/test';
import { saveStartupOptions } from '../../src/main/db/startup';
import { seedSales } from '../../src/main/query/test-db';
import { DEFAULT_STARTUP } from '../../src/shared/startup';
import { launchApp, seedBase, seedForm } from './helpers';

const FORM = (props: Record<string, unknown>) => ({
  formatVersion: '1.0' as const, recordSource: { kind: 'table' as const, name: 'Clients' }, props: { Width: 6000, ...props },
  sections: [{ kind: 'formHeader' as const, height: 0, props: { Visible: false }, controls: [] },
    { kind: 'detail' as const, height: 1200, props: {}, controls: [...Array.from({ length: 40 }, (_, i) => ({ kind: 'textBox' as const, name: `T${i}`, left: 1701, top: 100, width: 2268, height: 340, props: {} })),   // a control's z-index is its rank: Nom is far above the backstage's 30
      { kind: 'textBox' as const, name: 'Nom', left: 1701, top: 100, width: 2268, height: 340, props: { ControlSource: 'Nom' } }] },
    { kind: 'formFooter' as const, height: 0, props: { Visible: false }, controls: [] }],
});
const cases = [
  { name: 'tabbed', props: {}, overlapping: false, testid: 'form-ctl-Nom' },
  { name: 'overlapping', props: {}, overlapping: true, testid: 'form-ctl-Nom' },
  { name: 'popup', props: { PopUp: true, AutoCenter: true }, overlapping: false, testid: 'form-ctl-Nom' },
];

/** True when nothing of the control can be hit outside the backstage (hidden counts as covered). */
const hitInBackstage = (page: Page, tid: string) => page.evaluate((id) => {
  const el = [...document.querySelectorAll(`[data-testid="${id}"]`)].find((e) => (e as HTMLElement).getClientRects().length > 0);
  if (!el) return true;
  const r = el.getBoundingClientRect();
  return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('[data-testid="backstage"]');
}, tid);

for (const c of cases) {
  test(`backstage covers the whole window above documents (${c.name} startup form)`, async () => {
    const path = seedBase(`bs-full-${c.name}`, (db) => {
      seedSales(db);
      seedForm(db, 'FStart', FORM(c.props));
      saveStartupOptions(db, { ...DEFAULT_STARTUP, overlappingWindows: c.overlapping, startupForm: 'FStart' });
    });
    const { app, page } = await launchApp({ args: [path] });
    try {
      await expect(page.getByTestId(c.testid).filter({ visible: true }).first()).toBeVisible();
      if (c.name === 'popup') await expect(page.getByTestId('popup-FStart')).toBeVisible();
      await page.getByTestId('ribbon-tab-file').click();
      await page.getByTestId('bs-options').click();
      const bs = page.getByTestId('backstage');
      await expect(bs).toBeVisible();
      expect(await hitInBackstage(page, c.testid)).toBe(true);
      await page.getByTestId('bs-serve').click(); // Serve on the network is a page of the File tab too
      await expect(page.getByTestId('serve-panel')).toBeVisible();
      expect(await hitInBackstage(page, c.testid)).toBe(true);
      if (c.name === 'popup') await expect(page.getByTestId('popup-FStart')).toBeHidden();
      // the backstage fills the window below the title bar
      const b = (await bs.boundingBox())!, vp = page.viewportSize() ?? (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
      expect(b.width).toBeGreaterThanOrEqual(vp.width - 1); expect(b.height).toBeGreaterThanOrEqual(vp.height - 1);
      // Tab cycles inside the backstage
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press('Tab');
        expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="backstage"]'))).toBe(true);
      }
      if (process.env.BS_SHOT) await page.screenshot({ path: `${process.env.BS_SHOT}/backstage-${c.name}-fr.png` });   // optional visual check
      await page.keyboard.press('Escape');
      await expect(bs).toHaveCount(0);
      await expect(page.getByTestId(c.testid).filter({ visible: true }).first()).toBeVisible();
      if (c.name === 'popup') await expect(page.getByTestId('popup-FStart')).toBeVisible();
    } finally {
      await app.close();
    }
  });
}
