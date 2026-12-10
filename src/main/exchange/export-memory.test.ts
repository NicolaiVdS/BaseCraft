// Memory of each export writer on 1,000,000 rows. Slow: only with BASECRAFT_MEM_TEST=1 (the peak resident memory above the level before the writer
// starts must stay under 300 MB; the rows stream page by page, nothing holds the whole table).
import { expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { createTable } from '../db/schema';
import { EXCEL_SPEC, defaultExportSpec } from '../../shared/exchange';
import { localeInfo } from '../../shared/locale-format';
import { f, t } from '../../shared/test-fixtures';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
const ROWS = 1_000_000, LIMIT_MB = 300;
const words = { yes: 'Vrai', no: 'Faux' };

it.runIf(process.env.BASECRAFT_MEM_TEST === '1')('every writer exports 1,000,000 rows within 300 MB more than before it started', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcmem-'));
  const session = Session.create(path.join(dir, 'm.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  const db = (session as unknown as { db: DatabaseSync }).db;
  try {
    createTable(db, t('Gros', [f('Nom', 'shortText'), f('Montant', 'currency'), f('Quand', 'dateTime')]));
    const ins = db.prepare('INSERT INTO "Gros" ("Nom", "Montant", "Quand") VALUES (?, ?, ?)');
    db.exec('BEGIN');
    for (let i = 0; i < ROWS; i++) ins.run('Client numéro ' + i, i / 100, '2026-10-23 09:05:00');
    db.exec('COMMIT');
    const src = { ref: { kind: 'table' as const, name: 'Gros' } };
    const out = path.join(dir, 'out.bin');
    const jobs: [string, () => Promise<unknown>][] = [
      ['text', () => session.exportText(src, { ...defaultExportSpec(localeInfo('fr-FR')) }, out, words)],
      ['excel', () => session.exportExcel(src, out, 'Gros')],
      ['xml', () => session.exportMarkup(src, 'xml', 'Gros', out, words)],
      ['html', () => session.exportMarkup(src, 'html', 'Gros', out, words)],
      ['rtf', () => session.exportMarkup(src, 'rtf', 'Gros', out, words)],
      ['dbf', () => session.exportMarkup(src, 'dbf', 'Gros', out, words)],
    ];
    void EXCEL_SPEC;
    for (const [name, run] of jobs) {
      global.gc?.();
      const base = process.memoryUsage().rss;
      let peak = base;
      const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 20);
      const t0 = Date.now();
      const r = await run();
      clearInterval(timer);
      peak = Math.max(peak, process.memoryUsage().rss);
      const mb = Math.round((peak - base) / 1048576);
      if (process.env.BASECRAFT_MEM_LOG) fs.appendFileSync(process.env.BASECRAFT_MEM_LOG, `MEM ${name}: +${mb} MB, ${Math.round((Date.now() - t0) / 1000)} s
`);
      expect(r, name).toMatchObject({ ok: true, rows: ROWS });
      expect(mb, name).toBeLessThan(LIMIT_MB);
      fs.rmSync(out, { force: true });
    }
  } finally {
    session.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 1_800_000);
