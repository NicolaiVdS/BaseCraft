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
import { seedSales } from '../query/test-db';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
const fr = localeInfo('fr-FR');
const words = { yes: 'Vrai', no: 'Faux' };
const importTexts: ImportTexts = {
  fieldPrefix: 'Champ', idName: 'N°', errorSuffix: '_ErreursImportation',
  errorFields: { error: 'Erreur', field: 'Champ', line: 'Ligne' }, messages: en.fieldError, log: en.importText.log,
};
let dir: string;
let session: Session;
let db: DatabaseSync;
const out = () => path.join(dir, 'out.csv');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcexp-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
});
afterEach(() => {
  session.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// The importer (and the write layer) trim text, as Access does: a value stored with spaces (raw SQL here) comes back trimmed.
const rowsOf = (table: string) => db.prepare(`SELECT "Texte", "Long", "Montant", "Quand", "Ok" FROM "${table}" ORDER BY rowid`).all()
  .map((r) => ({ ...r, Texte: String(r.Texte).trim() }));

it('round trip through the importer', async () => {
  createTable(db, t('T', [f('Texte', 'shortText'), f('Long', 'longText'), f('Montant', 'currency'), f('Quand', 'dateTime'), f('Ok', 'yesNo')]));
  const ins = db.prepare('INSERT INTO "T" ("Texte", "Long", "Montant", "Quand", "Ok") VALUES (?, ?, ?, ?, ?)');
  ins.run('Il a dit "oui"', 'ligne1\r\nligne2', 0.1, '2026-10-23 09:05:00', 1);
  ins.run(' espaces ', null, 1234.56, '2026-10-24 00:00:00', 0);
  ins.run('a;b', 'x', null, null, 1);
  const r = await session.exportText({ ref: { kind: 'table', name: 'T' } }, defaultExportSpec(fr), out(), words);
  expect(r).toMatchObject({ ok: true, rows: 3, warnings: { unmappable: 0, truncated: 0, ambiguous: 0 } });
  const raw = fs.readFileSync(out());
  expect([...raw.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(raw.toString('utf8').split('\r\n')[0]).toBe('\ufeff"Texte";"Long";"Montant";"Quand";"Ok"');

  expect(raw.toString('utf8')).toContain('\r\n" espaces ";'); // the spaces are exported (the importer trims them back)
  const pv = session.importPreview(out(), null, 'Champ');
  const res = await session.importRun(out(), { spec: pv.spec, target: { kind: 'new', table: 'T2', primaryKey: { kind: 'none' } } }, importTexts);
  expect(res).toMatchObject({ ok: true, imported: 3, errors: 0 });
  expect(rowsOf('T2')).toEqual(rowsOf('T'));
});

it('query export gives the query rows with parameters', async () => {
  seedSales(db);
  session.saveObject('query', 'QVille', { formatVersion: '1.0', sql: 'PARAMETERS [Quelle ville] Text; SELECT Nom, Ville FROM Clients WHERE Ville = [Quelle ville] ORDER BY Nom' }, null);
  const r = await session.exportText({ ref: { kind: 'query', name: 'QVille' }, params: { 'Quelle ville': 'Lyon' } }, { ...defaultExportSpec(fr), encoding: 'utf-8' }, out(), words);
  expect(r).toMatchObject({ ok: true, rows: 2 });
  expect(fs.readFileSync(out(), 'utf8')).toBe('"Nom";"Ville"\r\n"Dupont";"Lyon"\r\n"Martin";"LYON"\r\n');
});

it('sort and filter of the datasheet are honoured; windows-1252 counts what it cannot write', async () => {
  seedSales(db);
  db.prepare('INSERT INTO "Clients" ("Nom", "Ville") VALUES (?, ?)').run('Zoé 😀', 'Nice');
  const spec = { ...defaultExportSpec(fr), encoding: 'windows-1252' as const, hasHeader: false };
  const r = await session.exportText({ ref: { kind: 'table', name: 'Clients' }, sort: [{ field: 'Nom', dir: 'desc' }], filter: [{ field: 'Ville', criteria: '"Nice"' }] }, spec, out(), words);
  expect(r).toMatchObject({ ok: true, rows: 1, warnings: { unmappable: 1 } });
  expect([...fs.readFileSync(out())]).toEqual([...Buffer.from('5;"Zo\xe9 ?";"Nice"\r\n', 'latin1')]);
});

it('a Where Condition (a report opened by OpenReport) exports only the matching rows', async () => {
  seedSales(db);
  const spec = { ...defaultExportSpec(fr), encoding: 'utf-8' as const, hasHeader: false };
  const r = await session.exportText({ ref: { kind: 'table', name: 'Clients' }, where: '[Nom] = "Dupont"' }, spec, out(), words);
  expect(r).toMatchObject({ ok: true, rows: 1 });
  expect(await session.exportRowCount({ ref: { kind: 'table', name: 'Clients' }, where: '[Nom] = "Dupont"' })).toBe(1);
});

it('no rows and no header still writes the BOM; the unqualified ambiguous cells are counted', async () => {
  createTable(db, t('V', [f('A', 'shortText')]));
  expect(await session.exportText({ ref: { kind: 'table', name: 'V' } }, { ...defaultExportSpec(fr), hasHeader: false }, out(), words)).toMatchObject({ ok: true, rows: 0 });
  expect([...fs.readFileSync(out())]).toEqual([0xef, 0xbb, 0xbf]);
  db.prepare('INSERT INTO "V" ("A") VALUES (?)').run('a;b');
  expect(await session.exportText({ ref: { kind: 'table', name: 'V' } }, { ...defaultExportSpec(fr), qualifier: '' }, out(), words))
    .toMatchObject({ ok: true, warnings: { ambiguous: 1 } });
});

it('failure leaves no temp file and the old file intact', async () => {
  createTable(db, t('V', [f('A', 'shortText')]));
  fs.writeFileSync(out(), 'old');
  fs.writeFileSync(`${out()}.bc-tmp`, 'theirs'); // a file of the user's with the old temporary name: never touched
  // a source error in the middle: nothing left behind either
  await expect(session.exportText({ ref: { kind: 'table', name: 'Nope' } }, defaultExportSpec(fr), out(), words)).rejects.toThrow('bc:notFound');
  expect(fs.readFileSync(`${out()}.bc-tmp`, 'utf8')).toBe('theirs');
  expect(fs.readFileSync(out(), 'utf8')).toBe('old');
});

it('reports progress between pages', async () => {
  createTable(db, t('V', [f('A', 'number')]));
  const ins = db.prepare('INSERT INTO "V" ("A") VALUES (?)');
  db.exec('BEGIN');
  for (let i = 0; i < 5200; i++) ins.run(i);
  db.exec('COMMIT');
  const ticks: [number, number][] = [];
  const r = await session.exportText({ ref: { kind: 'table', name: 'V' } }, defaultExportSpec(fr), out(), words, async (d, tot) => { ticks.push([d, tot]); });
  expect(r).toMatchObject({ ok: true, rows: 5200 });
  expect(ticks).toEqual([[5000, 5200], [5200, 5200]]);
  expect(fs.readFileSync(out(), 'utf8').split('\r\n')).toHaveLength(5202); // header + 5200 rows + the empty rest after the last CRLF
});

it('a text a spreadsheet would run as a formula gets an apostrophe; numbers, phone numbers and negative numbers are untouched', async () => {
  createTable(db, t('F', [f('Texte', 'shortText'), f('Nb', 'number', { numberSize: 'double' })]));
  const ins = db.prepare('INSERT INTO "F" ("Texte", "Nb") VALUES (?, ?)');
  for (const v of ['=1+1', '@SUM(A1)', '+cmd|x', '-2+3x', '+33 6 12 34 56', '-5', 'plain']) ins.run(v, -5);
  await session.exportText({ ref: { kind: 'table', name: 'F' } }, defaultExportSpec(fr), out(), { ...words, neutralise: true, keepNumbers: true });
  const lines = fs.readFileSync(out(), 'utf8').split('\r\n').slice(1, 8);
  expect(lines).toEqual(['"\'=1+1";-5', '"\'@SUM(A1)";-5', '"\'+cmd|x";-5', '"\'-2+3x";-5', '"+33 6 12 34 56";-5', '"-5";-5', '"plain";-5']);
});

it('a time alone is written as a time, without the 1899 date', async () => {
  createTable(db, t('H', [f('Quand', 'dateTime')]));
  const ins = db.prepare('INSERT INTO "H" ("Quand") VALUES (?)');
  ins.run('1899-12-30 13:45:00'); ins.run('1899-12-30 00:00:00'); ins.run('2026-10-24 09:05:00');
  await session.exportText({ ref: { kind: 'table', name: 'H' } }, defaultExportSpec(fr), out(), words);
  expect(fs.readFileSync(out(), 'utf8').split('\r\n').slice(1, 4)).toEqual(['13:45:00', '00:00:00', '24/10/2026 09:05:00']);
});

it('with the protection on nothing the file holds starts a formula: header names, typed fields that hold text, pieces after a missing qualifier', async () => {
  const P = `=cmd|' /C calc'!A0`;
  createTable(db, t('G', [f('=1+1', 'shortText'), f('Nb', 'number', { numberSize: 'double' }), f('Quand', 'dateTime')]));
  db.prepare('INSERT INTO "G" VALUES (?, ?, ?)').run(`safe;${P}`, P, P);
  const on = { ...words, neutralise: true, keepNumbers: true };
  await session.exportText({ ref: { kind: 'table', name: 'G' } }, { ...defaultExportSpec(fr), protectFormulas: true }, out(), on);
  expect(fs.readFileSync(out(), 'utf8').replace(/^﻿/, '').split('\r\n').slice(0, 2)).toEqual([`"'=1+1";"Nb";"Quand"`, `"safe;${P}";'${P};'${P}`]);
  await session.exportText({ ref: { kind: 'table', name: 'G' } }, { ...defaultExportSpec(fr), qualifier: '', protectFormulas: true }, out(), on);
  expect(fs.readFileSync(out(), 'utf8').replace(/^﻿/, '').split('\r\n').slice(0, 2)).toEqual([`'=1+1;Nb;Quand`, `safe;'${P};'${P};'${P}`]);
});
