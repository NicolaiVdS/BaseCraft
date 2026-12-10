// Export then import: the table that comes back holds the same values, for every type of field, through a text file, an Excel
// workbook and Access's XML.
import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { createTable } from '../db/schema';
import { defaultExportSpec } from '../../shared/exchange';
import { localeInfo } from '../../shared/locale-format';
import en from '../../shared/i18n/en.json';
import { f, t } from '../../shared/test-fixtures';
import type { ImportTexts } from '../import/text-import';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const fr = localeInfo('fr-FR');
const words = { yes: 'Vrai', no: 'Faux' };
const texts: ImportTexts = {
  fieldPrefix: 'Champ', idName: 'N', errorSuffix: '_Err', errorFields: { error: 'Erreur', field: 'Champ', line: 'Ligne' }, messages: en.fieldError, log: en.importText.log,
};
let dir: string;
let session: Session;
let db: DatabaseSync;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcrt-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  createTable(db, t('T', [
    f('Texte', 'shortText'), f('Long', 'longText'), f('Entier', 'number'), f('Dbl', 'number', { numberSize: 'double' }), f('Monnaie', 'currency'),
    f('Quand', 'dateTime'), f('Heure', 'dateTime'), f('Ok', 'yesNo'),
  ]));
  const ins = db.prepare('INSERT INTO "T" ("Texte", "Long", "Entier", "Dbl", "Monnaie", "Quand", "Heure", "Ok") VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  ins.run('Il a dit "oui"; puis', 'ligne1\r\nligne2', 42, 0.1, 1234.56, '2026-10-23 09:05:00', '1899-12-30 13:45:00', 1);
  ins.run('é€', 'x', -7, 0.25, 0, // 1 / 3: a number of 16 digits is guessed as text (exchange-06, the numbers batch)
     '2026-10-24 00:00:00', '1899-12-30 00:00:00', 0);
  ins.run('00123', null, null, -2.5e-7, null, '1950-01-01 23:59:59', null, 1);
  ins.run('=1+1', 'a,b', 2147483647, 1e14, -0.05, '1900-03-01 00:00:00', '1899-12-30 23:59:59', 0);
});
afterEach(() => {
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const COLS = '"Texte", "Long", "Entier", "Dbl", "Monnaie", "Quand", "Heure", "Ok"';
const all = (table: string) => db.prepare(`SELECT ${COLS} FROM "${table}" ORDER BY rowid`).all().map((r) => ({ ...r }));

it('through a text file', async () => {
  const file = path.join(dir, 'a.csv');
  await session.exportText({ ref: { kind: 'table', name: 'T' } }, { ...defaultExportSpec(fr), protectFormulas: false }, file, words);
  const pv = session.importPreview(file, null, 'Champ');
  expect(await session.importRun(file, { spec: pv.spec, target: { kind: 'new', table: 'T2', primaryKey: { kind: 'none' } } }, texts)).toMatchObject({ ok: true, imported: 4, errors: 0 });
  expect(all('T2')).toEqual(all('T'));
});

it('through an Excel workbook', async () => {
  const file = path.join(dir, 'a.xlsx');
  await session.exportExcel({ ref: { kind: 'table', name: 'T' } }, file, 'T');
  const pv = await session.importExcelPreview(file, null, null, 'Champ');
  expect(await session.importExcelRun(file, pv.sheet, pv.hasHeader, { spec: { ...pv.fields.length ? { fields: pv.fields } : {} } as never, target: { kind: 'new', table: 'T2', primaryKey: { kind: 'none' } } }, texts)).toMatchObject({ ok: true, imported: 4, errors: 0 });
  expect(all('T2')).toEqual(all('T'));
});

it('through Access XML', async () => {
  const file = path.join(dir, 'a.xml');
  await session.exportMarkup({ ref: { kind: 'table', name: 'T' } }, 'xml', 'T', file, words);
  const pv = await session.importExcelPreview(file, null, null, 'Champ');
  expect(await session.importExcelRun(file, pv.sheet, pv.hasHeader, { spec: { fields: pv.fields } as never, target: { kind: 'new', table: 'T2', primaryKey: { kind: 'none' } } }, texts)).toMatchObject({ ok: true, imported: 4, errors: 0 });
  expect(all('T2')).toEqual(all('T'));
});
