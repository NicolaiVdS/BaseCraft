import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';
import { PDF_FOOTER, PDF_MIN_PT, pdfColumns, pdfDocument, pdfFontPt } from './export-pdf';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
let dir: string;
let session: Session;
let db: DatabaseSync;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcpdf-'));
  session = Session.create(path.join(dir, 'test.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
});
afterEach(() => { session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const html = async (table: string) => {
  const out = path.join(dir, 'o.html');
  const r = await session.exportMarkup({ ref: { kind: 'table', name: table } }, 'html', table, out, { yes: 'Vrai', no: 'Faux' });
  expect(r).toMatchObject({ ok: true });
  return fs.readFileSync(out, 'utf8');
};

it('the table keeps the region formats, wraps long texts and repeats its header row on each page', async () => {
  createTable(db, t('Ventes', [f('Nom', 'longText'), f('Montant', 'currency'), f('Quand', 'dateTime')]));
  db.prepare('INSERT INTO "Ventes" ("Nom", "Montant", "Quand") VALUES (?, ?, ?)').run('x'.repeat(5000), 1234.5, '2026-10-23 00:00:00');
  const doc = pdfDocument(await html('Ventes'));
  expect(doc.columns).toBe(3);
  expect(doc.landscape).toBe(false);
  expect(doc.html).toContain('23/10/2026');                                  // the region's date
  expect(doc.html).toContain('1234,5');                                      // and its decimal comma
  expect(doc.html).toContain('x'.repeat(5000));                              // the long text is whole, not cut
  expect(doc.html).toContain('thead{display:table-header-group}');           // header on each page
  expect(doc.html).toContain('overflow-wrap:anywhere');                      // wrapped inside its column
  expect(doc.html).not.toMatch(/overflow:\s*hidden|display:\s*none|text-overflow/); // nothing clipped
  expect(PDF_FOOTER).toContain('pageNumber');
  expect(PDF_FOOTER).toContain('totalPages');
});

it('40 columns: every column stays, on a landscape page, in the smallest type that is allowed', async () => {
  const names = Array.from({ length: 40 }, (_, i) => `C${i + 1}`);
  createTable(db, t('Large', names.map((n) => f(n, 'shortText'))));
  db.prepare(`INSERT INTO "Large" (${names.map((n) => `"${n}"`).join(',')}) VALUES (${names.map(() => '?').join(',')})`).run(...names.map((n) => 'v' + n));
  const doc = pdfDocument(await html('Large'));
  expect(doc.columns).toBe(40);
  expect(doc.landscape).toBe(true);
  for (const n of names) { expect(doc.html).toContain(`<th>${n}</th>`); expect(doc.html).toContain(`<td>v${n}</td>`); }
  expect(doc.html).toContain(`font:${PDF_MIN_PT}pt`);
});

it('the type shrinks with the columns and stops at the minimum', () => {
  expect(pdfFontPt(3)).toBe(9);
  expect(pdfFontPt(10)).toBe(8);
  expect(pdfFontPt(200)).toBe(PDF_MIN_PT);
  expect(pdfColumns('<th>a</th><th>b</th>')).toBe(2);
});
