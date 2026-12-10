// Needs Microsoft Access's database engine (Windows) and BASECRAFT_ACCESS_TESTS=1: rows older than a column of their table hold Null there, whatever
// columns are asked for and however often they are read (scripts/mdb-reader.mjs corrects mdb-reader, which gave other bytes: -805303809 for an empty cell).
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { openAccess } from './access';

const installed = process.platform === 'win32' && process.env.BASECRAFT_ACCESS_TESTS === '1' && spawnSync('reg', ['query', 'HKCR\\DAO.DBEngine.120'], { stdio: 'ignore' }).status === 0;
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'bclate-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const text = (v: unknown) => (v === null ? null : String(v).toLowerCase().replace(/[{}]/g, '')); // a Replication ID is spelled {UPPER CASE} as Access shows it

describe.skipIf(!installed)('columns added after rows were written (BASECRAFT_ACCESS_TESTS=1)', () => {
  it.each([['.accdb', 128], ['.mdb', 64]])('%s: the values the engine reads', (ext, version) => {
    const file = join(tmp, `late${ext}`);
    const made = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, '../../../tests/helpers/make-late-columns.ps1'), '-Path', file, '-Version', String(version)], { encoding: 'utf8', windowsHide: true });
    expect(made.stdout.trim(), made.stderr).toBe('ok');
    const engine = JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')) as Record<string, Record<string, string | null>[]>;
    expect(Object.keys(engine)).toHaveLength(6);
    const r = openAccess(file);
    for (const [name, want] of Object.entries(engine)) {
      const t = r.getTable(name), all = t.getColumnNames();
      for (const columns of [all, all, all.filter((c) => c !== 'c3'), ['c0', 'n', 'm', 'y', 'x', 'g'], ['c0', 'g']]) { // `all` twice: a second read
        const rows = t.getData({ columns }).sort((a, b) => Number(a.c0) - Number(b.c0));
        expect(rows.map((x) => columns.map((c) => text(x[c]))), `${name} ${columns}`).toEqual(want.map((x) => columns.map((c) => text(x[c]!))));
      }
    }
  });
});
