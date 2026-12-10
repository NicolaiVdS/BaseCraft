// Layout view of a form with a subform control: the subform shows the records linked to the master's current record, as the Form view
// does (a continuous subform: one band per record), and follows the master's record.
import { test, expect } from '@playwright/test';
import { createTable } from '../../src/main/db/schema';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { launchApp, seedBase, seedForm } from './helpers';

const box = (kind: ControlDef['kind'], name: string, left: number, top: number, props: Record<string, unknown>, width = 1500, height = 340): ControlDef => ({ kind, name, left, top, width, height, props });
const form = (table: string, detail: ControlDef[], props: Record<string, unknown> = {}, height = 4000): DesignDoc => ({ formatVersion: '1.0', recordSource: { kind: 'table', name: table }, props: { Width: 9000, ...props },
  sections: [{ kind: 'detail', height, props: {}, controls: detail }] });

test('Layout view: a subform shows the records linked to the master record', async () => {
  test.setTimeout(120000);
  const path = seedBase('fx-sous-layout', (db) => {
    createTable(db, t('Clients', [f('N°', 'autoNumber'), f('Nom', 'shortText')]));
    createTable(db, t('Commandes', [f('N°', 'autoNumber'), f('Client', 'number', { numberSize: 'longInteger' }), f('Article', 'shortText')]));
    db.exec(`INSERT INTO "Clients"("Nom") VALUES ('Dupont'), ('Martin');
      INSERT INTO "Commandes"("Client","Article") VALUES (1,'Vélo'), (1,'Casque'), (2,'Pompe')`);
    seedForm(db, 'Sous', form('Commandes', [box('textBox', 'Art', 100, 50, { ControlSource: 'Article' })], { DefaultView: 'continuous' }, 400));
    seedForm(db, 'Maitre', form('Clients', [box('textBox', 'Nom', 100, 100, { ControlSource: 'Nom' }),
      box('subform', 'Cmd', 100, 600, { SourceObject: 'Sous', LinkMasterFields: 'N°', LinkChildFields: 'Client' }, 4000, 2500)]));
  });
  const { app, page } = await launchApp({ args: [path] });
  try {
    await page.getByTestId('nav-item-form-Maitre').click({ button: 'right' });
    await page.getByTestId('nav-menu-layout').click();
    const sub = page.locator('.doc:not([hidden])').getByTestId('ctl-Cmd');
    await expect(sub).toContainText('Vélo');
    await expect(sub).toContainText('Casque');
    await expect(sub).not.toContainText('Pompe');
    await expect(sub.locator('.dz-sub-body')).toHaveCount(2);
  } finally { await app.close(); }
});
