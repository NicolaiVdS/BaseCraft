// A base that holds a trigger of its own, its content enabled: what its user authors (macro, module, form event, data macro, a table, a field) never brings the
// Enable Content bar back, and the records still write (the trigger runs): the gate follows the content re-approved after each of the user's own writes.
import { test, expect, type Page } from '@playwright/test';
import type { DatabaseSync } from 'node:sqlite';
import { createTable } from '../../src/main/db/schema';
import type { DesignDoc } from '../../src/shared/design/model';
import { f, t } from '../../src/shared/test-fixtures';
import { inFile, launchApp, seedBase } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (page: Page, fn: string, ...args: unknown[]): Promise<any> => page.evaluate(([n, a]) => { const [ns, m] = (n as string).split('.'); return (window as any).basecraft[ns][m](...(a as unknown[])); }, [fn, args] as const);
const macro = { formatVersion: '1.0', items: [{ k: 'action', action: 'Beep', args: {} }] };
const doc: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' }, props: { Width: 6000, OnLoad: { embedded: macro } }, sections: [{ kind: 'detail', height: 1200, props: {}, controls: [] }] } as never;

test('own edits in a base with a trigger: still allowed, the bar does not come back', async () => {
  test.setTimeout(120_000);
  const p = seedBase('trigger-own-edit', (db: DatabaseSync) => {
    createTable(db, t('T', [f('Id', 'autoNumber'), f('Nom', 'shortText', { size: 50 })]));
    createTable(db, t('Marker', [f('Id', 'autoNumber'), f('X', 'shortText', { size: 20 })]));
    db.exec(`CREATE TRIGGER tg AFTER INSERT ON T BEGIN INSERT INTO Marker (X) VALUES ('t'); END`);
  });
  const { app, page } = await launchApp({ args: [p] });
  const marks = () => inFile<{ n: number }>(p, 'SELECT count(*) AS n FROM Marker')[0]!.n;
  const still = async (n: number) => {
    expect(await call(page, 'rows.insert', 'T', { Nom: `r${n}` })).toMatchObject({ ok: true });
    expect(marks()).toBe(n);
    await expect(page.getByTestId('banner-content')).toHaveCount(0);
  };
  try {
    await expect.poll(() => call(page, 'base.state').then((s) => s?.content)).toBe('enabled');
    await still(1);
    expect(await call(page, 'objects.save', 'macro', 'M', macro, null)).toMatchObject({ ok: true }); await still(2);
    expect(await call(page, 'objects.save', 'module', 'Mod', { formatVersion: '1.0', source: 'Sub A()\nEnd Sub', exports: [{ name: 'A', params: [] }] }, null)).toMatchObject({ ok: true }); await still(3);
    expect(await call(page, 'objects.save', 'form', 'F', doc, null)).toMatchObject({ ok: true }); await still(4);
    await call(page, 'tables.saveDataMacros', 'T', { events: { beforeChange: { formatVersion: '1.0', items: [{ k: 'if', branches: [{ cond: '[Nom] = "never"', items: [{ k: 'action', action: 'RaiseError', args: { ErrorDescription: 'x' } }] }] }] } } }); await still(5);
    expect(await call(page, 'tables.save', { originalName: null, design: t('U', [f('Id', 'autoNumber'), f('V', 'shortText')]), mapping: [], allowDataLoss: false })).toEqual({ ok: true }); await still(6);
    const d = await call(page, 'tables.design', 'U');   // (a table that holds a trigger is external: its structure is not rebuilt)
    expect(await call(page, 'tables.save', { originalName: 'U', allowDataLoss: false, design: { name: 'U', fields: [...d.fields, f('Extra', 'shortText')] }, mapping: d.fields.map((x: { name: string }) => ({ name: x.name, sourceName: x.name })).concat([{ name: 'Extra', sourceName: null }]) })).toEqual({ ok: true }); await still(7);
  } finally { await app.close(); }
});
