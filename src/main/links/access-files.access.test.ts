// Needs Microsoft Access's database engine (Windows) and BASECRAFT_ACCESS_TESTS=1: a real .accdb with Attachment fields, made by the engine
// (DAO alone, no Access window), must give BaseCraft the bytes the engine saves (SHA-1), and an import must carry them.
import { afterAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { localeInfo } from '../../shared/locale-format';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { importAccess } from '../import/access-import';
import { attachmentsOf } from './access-columns';
import { accessDesign, openAccess } from './access';

const installed = process.platform === 'win32' && process.env.BASECRAFT_ACCESS_TESTS === '1' && spawnSync('reg', ['query', 'HKCR\\DAO.DBEngine.120'], { stdio: 'ignore' }).status === 0;
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'bcfiles-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const sha1 = (b: Buffer) => createHash('sha1').update(b).digest('hex').toUpperCase();

describe.skipIf(!installed)('attachments of a real .accdb (BASECRAFT_ACCESS_TESTS=1)', () => {
  const file = join(tmp, 'files.accdb');
  let engine: { id: number; files: { name: string; size: number; sha1: string }[] }[];
  it('the engine makes the file', () => {
    const made = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, '../../../tests/helpers/make-files-accdb.ps1'), '-Path', file], { encoding: 'utf8', windowsHide: true, timeout: 120_000 });
    expect(made.stdout.trim(), made.stderr).toBe('ok');
    engine = (JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')) as { rows: typeof engine }).rows;
    expect(engine.map((r) => r.files.length)).toEqual([2, 1, 1, 1, 0]);
  }, 150_000);

  it('gives the bytes the engine saves, a file over 25 MB as too large, an empty one as empty', () => {
    const t = openAccess(file).getTable('T');
    const { design } = accessDesign(t, false, { files: true });
    expect(design.fields.map((f) => f.props.type)).toEqual(['autoNumber', 'attachment']);
    const rows = t.getData({ columns: ['Id', 'Att'] });
    const files = attachmentsOf(t, 'Att');
    for (const row of rows) {
      const want = engine.find((e) => e.id === row.Id)!.files;
      const got = (typeof row.Att === 'number' ? files.get(row.Att) ?? [] : []).map((f) => ({ name: f.name, data: f.read() }));
      expect(got.map((g) => g.name).sort()).toEqual(want.map((w) => w.name).sort());
      for (const w of want) {
        const g = got.find((x) => x.name === w.name)!;
        if (w.size > 25 * 1024 * 1024) expect(g.data).toBe('tooLarge');
        else { expect(Buffer.isBuffer(g.data)).toBe(true); expect((g.data as Buffer).length).toBe(w.size); expect(sha1(g.data as Buffer)).toBe(w.sha1); }
      }
    }
  });

  it('reads 600 rows of 100 KB in under 3 s', () => {
    const t = openAccess(file).getTable('Many');
    const t0 = Date.now();
    const files = attachmentsOf(t, 'Att');
    let n = 0;
    for (const row of t.getData({ columns: ['Att'] })) for (const f of files.get(row.Att as number) ?? []) { expect((f.read() as Buffer).length).toBe(100 * 1024); n++; }
    expect(n).toBe(600);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('is imported: every file of the cells, the large one named in the report', async () => {
    const front = new DatabaseSync(':memory:');
    registerFunctions(front); for (const ddl of SYSTEM_DDL) front.exec(ddl);
    const res = await importAccess({ front, r: openAccess(file), jet3: false, source: 'files.accdb', tables: [{ remote: 'T', name: 'T' }], linked: [], info: localeInfo('en-US'),
      tick: async () => {}, stopped: () => false });
    expect(res.ok).toBe(true);
    const lines = res.ok ? res.report.lines : [];
    expect(lines).toContainEqual({ code: 'filesImported', object: 'T', part: 'Att', n: 4 });
    expect(lines).toContainEqual({ code: 'fileTooLarge', object: 'T', part: 'Att: huge.bin', n: 26 });
    expect(lines.some((l) => l.code === 'fieldSkipped')).toBe(false);
    const sets = front.prepare('SELECT Id, Att FROM T ORDER BY Id').all() as { Id: number; Att: number | null }[];
    expect(sets.map((s) => s.Att !== null)).toEqual([true, true, false, true, false]); // row 3 held only the file over the limit
    const names = (set: number) => (front.prepare('SELECT name FROM bc_attachments WHERE set_id = ? ORDER BY id').all(set) as { name: string }[]).map((r) => r.name).sort();
    expect(names(sets[0]!.Att!)).toEqual(['con.txt', 'same.txt'].map((n) => (n === 'con.txt' ? '_con.txt' : n)));
    const big = front.prepare('SELECT data FROM bc_attachments WHERE set_id = ?').get(sets[1]!.Att!) as { data: Uint8Array };
    expect(sha1(Buffer.from(big.data))).toBe(engine[1]!.files[0]!.sha1);
  }, 60_000);
});
