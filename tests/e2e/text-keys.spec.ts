// Unique text keys as Access: « abc » and « ABC » (or « é » and « É », « abc » and « abc␣ ») are one key, a child « ABC » under a
// parent « abc » is valid, and a table whose old values collide keeps its old rule and says which values do.
import { test, expect } from '@playwright/test';
import { saveRelation } from '../../src/main/db/relations';
import { createTable } from '../../src/main/db/schema';
import { applyTextKeys } from '../../src/main/db/text-keys';
import { tableDesign } from '../../src/main/db/schema';
import { localeInfo } from '../../src/shared/locale-format';
import { f, t } from '../../src/shared/test-fixtures';
import { inFile, launchApp, seedBase } from './helpers';

const FR = { BASECRAFT_REGION: 'fr-FR' };
const call = (page: import('@playwright/test').Page, fn: string, ...args: unknown[]) =>
  page.evaluate(async ([fn, args]) => { const [ns, m] = (fn as string).split('.'); return await (window as any).basecraft[ns!][m!](...(args as unknown[])); }, [fn, args]);

test('text keys: duplicates refused in every spelling, a child ABC under abc accepted and written abc, a colliding table says so', async () => {
  const base = seedBase('text-keys', (db) => {
    createTable(db, t('Clients', [f('Code', 'shortText', { indexed: 'yesNoDuplicates' }), f('Nom', 'shortText')]));
    createTable(db, t('Commandes', [f('N°', 'autoNumber'), f('Client', 'shortText')]));
    createTable(db, t('Vieux', [f('Code', 'shortText')]));
    db.exec(`INSERT INTO "Vieux" ("Code") VALUES ('abc'), ('ABC')`);
    applyTextKeys(db, tableDesign(db, 'Clients'));
    const sr = saveRelation(db, { name: '', parentTable: 'Clients', parentFields: ['Code'], childTable: 'Commandes', childFields: ['Client'], enforce: true, cascadeUpdate: false, cascadeDelete: false, joinType: 1 }, null, localeInfo('fr-FR'));
    if (!sr.ok) throw new Error(`relation: ${JSON.stringify(sr)}`);
  });
  const { app, page } = await launchApp({ args: [base], env: FR });
  try {
    expect(await call(page, 'rows.insert', 'Clients', { Code: 'abc', Nom: 'a' })).toMatchObject({ ok: true });
    for (const v of ['ABC', 'abc  ', 'Abc']) expect(await call(page, 'rows.insert', 'Clients', { Code: v })).toMatchObject({ ok: false, errors: [{ field: 'Code', code: 'duplicate' }] });
    expect(await call(page, 'rows.insert', 'Clients', { Code: ' abc' })).toMatchObject({ ok: true }); // a space before counts
    expect(await call(page, 'rows.insert', 'Commandes', { Client: 'ABC' })).toMatchObject({ ok: true }); // written as its parent writes it
    expect(await call(page, 'rows.insert', 'Commandes', { Client: 'zzz' })).toMatchObject({ ok: false, errors: [{ code: 'noParent' }] });
    // the colliding table: saving its design keeps its old rule and names the values
    const d = await call(page, 'tables.design', 'Vieux');
    const r = await call(page, 'tables.save', { originalName: 'Vieux', allowDataLoss: false, design: { name: 'Vieux', fields: d.fields.map((x: any) => ({ ...x, props: { ...x.props, indexed: 'yesNoDuplicates' } })) }, mapping: d.fields.map((x: any) => ({ name: x.name, sourceName: x.name })) });
    // SQLite's own unique index (bytes) is fine with them; BaseCraft's key says they collide: a key asked now is refused with the values
    expect(r).toMatchObject({ ok: false, reason: 'keyCollision', collisions: [{ field: 'Code' }] });
    expect([...r.collisions[0].values].sort()).toEqual(['ABC', 'abc']);
  } finally {
    await app.close();
  }
  expect(inFile<{ n: number }>(base, `SELECT count(*) AS n FROM "Clients"`)[0]!.n).toBe(2);
  expect(inFile<{ Client: string }>(base, `SELECT "Client" FROM "Commandes"`)).toEqual([{ Client: 'abc' }]);
});
