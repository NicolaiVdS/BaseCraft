// Needs Microsoft Access's database engine (Windows) and BASECRAFT_ACCESS_TESTS=1: a Currency beyond what the storage keeps is counted in the report, never silently changed.
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { localeInfo } from '../../shared/locale-format';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { openAccess } from '../links/access';
import { importAccess } from './access-import';

const installed = process.platform === 'win32' && process.env.BASECRAFT_ACCESS_TESTS === '1' && spawnSync('reg', ['query', 'HKCR\\DAO.DBEngine.120'], { stdio: 'ignore' }).status === 0;
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'bccur-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe.skipIf(!installed)('Currency of a real .accdb (BASECRAFT_ACCESS_TESTS=1)', () => {
  it('the values the storage cannot keep to the last decimal are counted in the report', async () => {
    const file = join(tmp, 'cur.accdb');
    const made = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, '../../../tests/helpers/make-currency-accdb.ps1'), '-Path', file], { encoding: 'utf8', windowsHide: true });
    expect(made.stdout.trim(), made.stderr).toBe('ok');
    const front = new DatabaseSync(':memory:'); registerFunctions(front); for (const ddl of SYSTEM_DDL) front.exec(ddl);
    const res = await importAccess({ front, r: openAccess(file), jet3: false, source: 'cur.accdb', tables: [{ remote: 'T', name: 'T' }], linked: [], info: localeInfo('fr-FR'), tick: async () => {}, stopped: () => false });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.report.lines).toContainEqual({ code: 'currencyRounded', object: 'T', part: 'C', n: 3 }); // the two extremes and 123456789012345.6789
    expect((front.prepare('SELECT count(*) AS n FROM "T"').get() as { n: number }).n).toBe(5);
  });
});
