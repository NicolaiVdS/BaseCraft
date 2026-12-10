import { test, expect, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveObject } from '../../src/main/db/objects';
import type { DesignDoc } from '../../src/shared/design/model';
import { FACTURES_REPORT } from '../../src/shared/report/fixtures/factures';
import { launchApp, layoutFromDom, seedBase, seedReportsE2E } from './helpers';

// An installed font (Segoe UI, on Windows) in a report: measured with its own metrics, shown, printed and exported to PDF with it (embedded),
// and the print document breaks its lines where the preview does. Skipped where the font is not installed.
const SEGOE = 'C:\\Windows\\Fonts\\segoeui.ttf';
test.skip(process.platform !== 'win32' || !existsSync(SEGOE), 'Segoe UI is not installed');

const REPORT = 'Segoe';
const LONG = 'Le café du coin sert des croissants chauds, des tartines généreuses et un excellent chocolat chaud toute la journée, même le dimanche matin quand la pluie tombe sur la place du marché. '.repeat(3);
const SEGOE_REPORT: DesignDoc = {
  ...FACTURES_REPORT,
  sections: FACTURES_REPORT.sections.map((s) => ({ ...s, controls: s.controls.map((c) => ({ ...c, props: { ...c.props, FontName: 'Segoe UI',
    ...(c.name === 'Libelle' ? { CanGrow: true, Height: undefined } : {}) } })) })),
};
SEGOE_REPORT.sections[0]!.controls[0]!.props.Caption = LONG.trim();
SEGOE_REPORT.sections[0]!.controls[0]!.width = 3000;
SEGOE_REPORT.sections[0]!.controls[0]!.props.CanGrow = true;

const seed = () => seedBase('segoe', (db) => {
  seedReportsE2E(db);
  const ok = saveObject(db, 'report', REPORT, SEGOE_REPORT, null);
  if (!ok.ok) throw new Error(ok.reason);
});

const lines = (html: string): string[] => [...html.matchAll(/<span class="bc-line[^"]*"[^>]*>([^<]*)<\/span>/g)].map((m) => m[1]!.replace(/&nbsp;/g, ' ').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&'));

async function open(page: Page) {
  await page.getByTestId('nav-group-report').getByTestId(`nav-item-report-${REPORT}`).dblclick();
  await expect(page.getByTestId(`doc-tab-report-${REPORT}`)).toBeVisible();
  await expect(page.locator('.doc:not([hidden])').getByTestId('preview-page-of')).toHaveText(/^Page 1 sur \d+$/);
}

test('a report in Segoe UI: preview, print and PDF draw with it, embedded, and break lines alike', async () => {
  const out = mkdtempSync(join(tmpdir(), 'basecraft-segoe-'));
  const pdf = join(out, 'segoe.pdf');
  const { app, page } = await launchApp({ args: [seed()], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_PDF_PATH: pdf } });
  try {
    await open(page);
    // the preview draws with the installed font first, the bundled stand-in second
    const family = await page.locator('.doc:not([hidden]) .bc-text').first().evaluate((e) => getComputedStyle(e).fontFamily);
    expect(family).toContain('Segoe UI');
    const preview = (await layoutFromDom(page)).pages.flatMap((p) => p.bands.flatMap((b) => b.lines.map((l) => l[0])));
    await page.getByTestId('cmd-exportPdf').click();
    await expect(page.getByTestId('modal')).toContainText('PDF');
    await page.getByTestId('modal-btn-ok').click();
    const bytes = readFileSync(pdf).toString('latin1');
    expect(bytes.startsWith('%PDF-')).toBe(true);
    expect(bytes).toMatch(/\/BaseFont\s*\/[A-Z]{6}\+SegoeUI/);
    expect(bytes).toMatch(/\/FontFile2/);
    // the print document holds the lines of the preview, in the same order and cut at the same places
    const html = await app.evaluate(() => (globalThis as unknown as { __bcPrintE2E: { html: string } }).__bcPrintE2E.html);
    expect(html).toContain('"Segoe UI"');
    expect(lines(html)).toEqual(preview);
    expect(preview.some((l) => l.startsWith('Le café'))).toBe(true);
  } finally { await app.close(); }
});

// A font without bold or italic faces (Ink Free): a bold or italic text is made up by the system, as Access does, in the preview, in print and in the PDF.
const INK = 'C:/Windows/Fonts/Inkfree.ttf';
test('a bold italic text in a font that has neither face is drawn emboldened and slanted, in the preview, in print and in the PDF', async () => {
  test.skip(!existsSync(INK), 'Ink Free is not installed');
  const out = mkdtempSync(join(tmpdir(), 'basecraft-ink-'));
  const pdf = join(process.env.BASECRAFT_E2E_PICTURES ?? out, 'ink.pdf');
  const doc: DesignDoc = { ...SEGOE_REPORT, sections: SEGOE_REPORT.sections.map((s) => ({ ...s, controls: s.controls.map((c) => ({ ...c, props: { ...c.props, FontName: 'Ink Free', FontWeight: 'bold', FontItalic: true } })) })) };
  const base = seedBase('ink', (db) => { seedReportsE2E(db); const ok = saveObject(db, 'report', REPORT, doc, null); if (!ok.ok) throw new Error(ok.reason); });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_PDF_PATH: pdf } });
  try {
    await open(page);
    const style = await page.locator('.doc:not([hidden]) .bc-text').first().evaluate((e) => { const s = getComputedStyle(e); return [s.fontFamily, s.fontWeight, s.fontStyle, s.fontSynthesisWeight, s.fontSynthesisStyle]; });
    expect(style[0]).toContain('Ink Free');
    expect(style.slice(1)).toEqual(['700', 'italic', 'auto', 'auto']);
    await page.getByTestId('cmd-exportPdf').click();
    await page.getByTestId('modal-btn-ok').click();
    const html = await app.evaluate(() => (globalThis as unknown as { __bcPrintE2E: { html: string } }).__bcPrintE2E.html);
    expect(html).toContain('"Ink Free"');
    expect(html).toContain('font-weight:700');
    expect(html).not.toContain('font-synthesis:none');
    // Chromium draws the made-up faces from glyph outlines (Type 3 fonts: no font file is embedded, so nothing a licence could forbid)
    expect(readFileSync(pdf).toString('latin1')).toMatch(/\/Subtype\s*\/Type3/);
  } finally { await app.close(); }
});

// A font whose licence forbids embedding (OS/2 fsType bit 1: Engravers MT here): the report still uses it, the PDF holds its outlines (Type 3), never the font file.
const ENGR = 'C:/Windows/Fonts/ENGR.TTF';
test('a font that forbids embedding is drawn in the report and the PDF carries outlines, not the font file', async () => {
  test.skip(!existsSync(ENGR), 'Engravers MT is not installed');
  const out = mkdtempSync(join(tmpdir(), 'basecraft-engr-'));
  const pdf = join(process.env.BASECRAFT_E2E_PICTURES ?? out, 'engr.pdf');
  const doc: DesignDoc = { ...SEGOE_REPORT, sections: SEGOE_REPORT.sections.map((s) => ({ ...s, controls: s.controls.map((c) => ({ ...c, props: { ...c.props, FontName: 'Engravers MT' } })) })) };
  const base = seedBase('engr', (db) => { seedReportsE2E(db); const ok = saveObject(db, 'report', REPORT, doc, null); if (!ok.ok) throw new Error(ok.reason); });
  const { app, page } = await launchApp({ args: [base], env: { BASECRAFT_REGION: 'fr-FR', BASECRAFT_E2E_PDF_PATH: pdf } });
  try {
    await open(page);
    expect(await page.locator('.doc:not([hidden]) .bc-text').first().evaluate((e) => getComputedStyle(e).fontFamily)).toContain('Engravers MT');
    await page.getByTestId('cmd-exportPdf').click();
    await page.getByTestId('modal-btn-ok').click();
    const bytes = readFileSync(pdf).toString('latin1');
    expect(bytes.startsWith('%PDF-')).toBe(true);
    expect(bytes).not.toMatch(/\/FontFile2/);
    expect(bytes).toMatch(/\/Subtype\s*\/Type3/);
  } finally { await app.close(); }
});
