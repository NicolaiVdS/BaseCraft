// Needs Microsoft Access's database engine (Windows) and BASECRAFT_ACCESS_TESTS=1: a Hyperlink field comes in as Long Text holding Access's whole string, marked so that a later version can make links of it.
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
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'bchl-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe.skipIf(!installed)('Hyperlink of a real .accdb (BASECRAFT_ACCESS_TESTS=1)', () => {
  it('the Hyperlink fields keep their string and the mark accessHyperlink, and the report says it once for each', async () => {
    const file = join(tmp, 'types.accdb');
    const made = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, '../../../tests/helpers/make-types-accdb.ps1'), '-Path', file], { encoding: 'utf8', windowsHide: true });
    expect(made.stdout.trim(), made.stderr).toBe('ok');
    const front = new DatabaseSync(':memory:'); registerFunctions(front); for (const ddl of SYSTEM_DDL) front.exec(ddl);
    const res = await importAccess({ front, r: openAccess(file), jet3: false, source: 'types.accdb', tables: [{ remote: 'T', name: 'T' }, { remote: 'Notes', name: 'Notes' }], linked: [], info: localeInfo('fr-FR'), tick: async () => {}, stopped: () => false });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.report.lines.filter((l) => l.code === 'hyperlinkKept')).toEqual([{ code: 'hyperlinkKept', object: 'T', part: 'Hyper' }, { code: 'hyperlinkKept', object: 'Notes', part: 'H' }]);
    const props = (t: string, f: string) => JSON.parse((front.prepare('SELECT props FROM bc_fields WHERE table_name = ? AND field_name = ?').get(t, f) as { props: string }).props) as Record<string, unknown>;
    expect(props('T', 'Hyper')).toMatchObject({ type: 'longText', accessHyperlink: true });
    expect(props('Notes', 'H')).toMatchObject({ type: 'longText', accessHyperlink: true });
    expect(props('Notes', 'M').accessHyperlink).toBeUndefined();
    expect((front.prepare('SELECT Hyper FROM T ORDER BY rowid').get() as { Hyper: string }).Hyper).toMatch(/^Site#https:\/\/example\.org\/p\?a=1#sub\d#tip\d$/);
  });
});
