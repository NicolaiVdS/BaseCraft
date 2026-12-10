// Form view: a tab control starts on its first page that can be used; with none, no page and no control of it is shown.
import { test, expect } from '@playwright/test';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { launchApp, seedBase, seedForm } from './helpers';

const tb = (name: string, props: Record<string, unknown> = {}): ControlDef => ({ kind: 'textBox', name, left: 600, top: 800, width: 1700, height: 340, props });
const doc = (pageProps: Record<string, unknown>[]): DesignDoc => ({ formatVersion: '1.0', recordSource: null, props: { Width: 6000 }, sections: [{ kind: 'detail', height: 3000, props: {}, controls: [
  { kind: 'tabControl', name: 'Onglets', left: 300, top: 200, width: 4500, height: 2400, props: { Pages: ['Un', 'Deux'], PageProps: pageProps }, children: [tb('A'), tb('B', { PageIndex: 1 })] }] }] });

for (const [name, pp, want] of [['first page hidden', [{ Visible: false }, {}], ['B']], ['first page disabled', [{ Enabled: false }, {}], ['B']], ['no page usable', [{ Visible: false }, { Enabled: false }], []]] as const) {
  test(`tab control, ${name}`, async () => {
    const base = seedBase('tab-usable', (db) => seedForm(db, 'Fiche', doc(pp as unknown as Record<string, unknown>[])));
    const { app, page } = await launchApp({ args: [base] });
    try {
      await page.getByTestId('nav-item-form-Fiche').dblclick();
      await expect(page.getByTestId('form-ctl-Onglets')).toBeVisible();
      for (const n of ['A', 'B']) await expect(page.getByTestId(`form-ctl-${n}`)).toHaveCount(want.includes(n as never) ? 1 : 0);
    } finally { await app.close(); }
  });
}
