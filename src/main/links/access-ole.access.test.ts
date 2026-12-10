// Needs Microsoft Access's database engine (Windows) and BASECRAFT_ACCESS_TESTS=1: a real .accdb with an OLE Object field, made by the engine
// (DAO alone, no Access window). The cells are written by the test as study 1.5 describes them (the engine stores bytes it does not look at).
import { afterAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { localeInfo } from '../../shared/locale-format';
import { registerFunctions, SYSTEM_DDL } from '../db/file-format';
import { makeCompound } from '../import/compound-kit';
import { importAccess } from '../import/access-import';
import { oleBytes, specialColumns } from './access-columns';
import { accessDesign, openAccess } from './access';

const installed = process.platform === 'win32' && process.env.BASECRAFT_ACCESS_TESTS === '1' && spawnSync('reg', ['query', 'HKCR\\DAO.DBEngine.120'], { stdio: 'ignore' }).status === 0;
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'bcole-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const sha1 = (b: Buffer) => createHash('sha1').update(b).digest('hex').toUpperCase();

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const str = (s: string) => Buffer.concat([u32(s.length + 1), Buffer.from(`${s}\0`, 'latin1')]);
const header = (type: number) => { const b = Buffer.alloc(32); b.writeUInt16LE(0x1c15, 0); b.writeUInt16LE(32, 2); b.writeUInt32LE(type, 4); return b; };
const dib = (() => { const h = Buffer.alloc(40); h.writeUInt32LE(40, 0); h.writeInt32LE(1, 4); h.writeInt32LE(1, 8); h.writeUInt16LE(1, 12); h.writeUInt16LE(24, 14); return Buffer.concat([h, Buffer.from([0, 0, 255, 0])]); })();
const picture = Buffer.concat([header(3), u32(0x501), u32(3), str('DIB'), u32(1), u32(1), u32(dib.length), dib]);
const zip = Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.from('a document '.repeat(900))]);
const word = (() => { const n = makeCompound([{ name: 'Package', data: zip }]); return Buffer.concat([header(2), u32(0x501), u32(2), str('Word.Document.12'), str(''), str(''), u32(n.length), n]); })();
const random = (n: number) => { const b = Buffer.alloc(n); let x = 12345; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; b[i] = x >> 16; } b[0] = 1; return b; };
const cells = [picture, word, random(17 * 1024 * 1024), random(300), undefined];

describe.skipIf(!installed)('OLE objects of a real .accdb (BASECRAFT_ACCESS_TESTS=1)', () => {
  const file = join(tmp, 'ole.accdb');
  let engine: { id: number; size: number | null; sha1: string | null }[];
  it('the engine makes the file', () => {
    cells.forEach((c, i) => c && fs.writeFileSync(join(tmp, `cell${i + 1}.bin`), c));
    const made = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, '../../../tests/helpers/make-ole-accdb.ps1'), '-Path', file, '-Dir', tmp, '-Count', String(cells.length)], { encoding: 'utf8', windowsHide: true, timeout: 120_000 });
    expect(made.stdout.trim(), made.stderr).toBe('ok');
    engine = (JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')) as { rows: typeof engine }).rows;
    expect(engine.map((r) => r.sha1)).toEqual(cells.map((c) => (c ? sha1(c) : null)));
  }, 150_000);

  it('gives the bytes the engine reads, a cell of 17 MiB too', () => {
    const t = openAccess(file).getTable('T');
    expect(specialColumns(t).ole.has('pic')).toBe(true);
    const rows = t.getData({ columns: ['Id', 'Pic'] });
    rows.forEach((row, i) => {
      if (!cells[i]) { expect(row.Pic).toBeNull(); return; }
      const got = oleBytes(t, row.Pic as Buffer) as Buffer;
      expect(got.length).toBe(engine[i]!.size);
      expect(sha1(got)).toBe(engine[i]!.sha1);
    });
    expect(accessDesign(t).skipped).toEqual(['Pic']);
    expect(accessDesign(t, false, { files: true }).design.fields.map((f) => f.props.type)).toEqual(['autoNumber', 'attachment']);
  });

  it('is imported: a picture as .png, a Word document as .docx, what is not understood whole as .ole', async () => {
    const front = new DatabaseSync(':memory:');
    registerFunctions(front); for (const ddl of SYSTEM_DDL) front.exec(ddl);
    const res = await importAccess({ front, r: openAccess(file), jet3: false, source: 'ole.accdb', tables: [{ remote: 'T', name: 'T' }], linked: [], info: localeInfo('en-US'),
      tick: async () => {}, stopped: () => false });
    expect(res.ok).toBe(true);
    const lines = res.ok ? res.report.lines : [];
    expect(lines).toContainEqual({ code: 'fieldToAttachment', object: 'T', part: 'Pic', n: 4 });
    expect(lines).toContainEqual({ code: 'oleKept', object: 'T', part: 'Pic', n: 2 });
    expect(lines.some((l) => l.code === 'fieldSkipped')).toBe(false);
    const sets = front.prepare('SELECT Id, Pic FROM T ORDER BY Id').all() as { Id: number; Pic: number | null }[];
    expect(sets.map((s) => s.Pic !== null)).toEqual([true, true, true, true, false]);
    const file1 = (set: number) => front.prepare('SELECT name, data FROM bc_attachments WHERE set_id = ?').get(set) as { name: string; data: Uint8Array };
    expect(file1(sets[0]!.Pic!).name).toBe('Pic 1.png');
    expect(file1(sets[1]!.Pic!).name).toBe('Pic 2.docx');
    expect(Buffer.from(file1(sets[1]!.Pic!).data)).toEqual(zip);
    expect(file1(sets[2]!.Pic!).name).toBe('Pic 3.ole');
    expect(sha1(Buffer.from(file1(sets[2]!.Pic!).data))).toBe(engine[2]!.sha1);
    expect(file1(sets[3]!.Pic!).name).toBe('Pic 4.ole');
  }, 60_000);

  it('a Package made by Windows itself (ole32) gives its file, its bytes and its name', async () => {
    const dir = join(tmp, 'pkg'), cellDir = join(tmp, 'pkgcell'), name = 'été €.xyz', bytes = Buffer.from('hello, package\n');
    fs.mkdirSync(dir); fs.mkdirSync(cellDir);
    fs.writeFileSync(join(dir, name), bytes);
    const ps = (args: string[]) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ...args], { encoding: 'utf8', windowsHide: true, timeout: 120_000 });
    const made = ps([join(__dirname, '../../../tests/helpers/make-package-ole.ps1'), '-Dir', dir, '-Index', '0']);
    expect(made.stdout, made.stderr).toContain('conv=0');
    fs.writeFileSync(join(cellDir, 'cell1.bin'), Buffer.concat([header(2), fs.readFileSync(join(dir, 'c0.ole1'))]));
    const pk = join(tmp, 'pkg.accdb');
    expect(ps([join(__dirname, '../../../tests/helpers/make-ole-accdb.ps1'), '-Path', pk, '-Dir', cellDir, '-Count', '1']).stdout.trim()).toBe('ok');
    const front = new DatabaseSync(':memory:');
    registerFunctions(front); for (const ddl of SYSTEM_DDL) front.exec(ddl);
    const res = await importAccess({ front, r: openAccess(pk), jet3: false, source: 'pkg.accdb', tables: [{ remote: 'T', name: 'T' }], linked: [], info: localeInfo('en-US'), tick: async () => {}, stopped: () => false });
    expect(res.ok).toBe(true);
    const set = (front.prepare('SELECT Pic FROM T').get() as { Pic: number }).Pic;
    const got = front.prepare('SELECT name, data FROM bc_attachments WHERE set_id = ?').get(set) as { name: string; data: Uint8Array };
    expect(got.name).toBe(name);
    expect(Buffer.from(got.data)).toEqual(bytes);
  }, 120_000);
});
