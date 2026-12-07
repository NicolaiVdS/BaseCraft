// Needs Microsoft Access's database engine (Windows) and BASECRAFT_ACCESS_TESTS=1: a real .accdb with a calculated field of every result
// type, made by the engine, must give BaseCraft the values the engine reads (linked table, and the structure an import carries).
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { readFileStructure } from '../import/access-file-structure';
import { withStructure } from '../import/access-structure';
import { accessDesign, loadAccessCache, openAccess } from './access';

const installed = process.platform === 'win32' && process.env.BASECRAFT_ACCESS_TESTS === '1' && spawnSync('reg', ['query', 'HKCR\\DAO.DBEngine.120'], { stdio: 'ignore' }).status === 0;
const tmp = fs.mkdtempSync(join(os.tmpdir(), 'bccalc-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe.skipIf(!installed)('calculated fields of a real .accdb (BASECRAFT_ACCESS_TESTS=1)', () => {
  it.each([['plain', undefined], ['protected', 'secret1']])('%s file: the values and types the engine reads', (name, password) => {
    const file = join(tmp, `${name}.accdb`);
    const made = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, '../../../tests/helpers/make-calculated-accdb.ps1'), '-Path', file, ...(password ? ['-Password', password] : [])], { encoding: 'utf8', windowsHide: true });
    expect(made.stdout.trim(), made.stderr).toBe('ok');
    const engine = (JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')) as { rows: Record<string, string | boolean | null>[] }).rows;
    const r = openAccess(file, password);
    const { design, skipped } = accessDesign(r.getTable('T'));
    expect(skipped).toEqual([]);
    expect(Object.fromEntries(design.fields.filter((f) => /^C./.test(f.name)).map((f) => [f.name, f.props.numberSize ?? f.props.type]))).toEqual({
      CText: 'shortText', CMemo: 'longText', CByte: 'byte', CInt: 'integer', CLong: 'longInteger', CSingle: 'single', CDouble: 'double', CCur: 'currency', CDate: 'dateTime', CBool: 'yesNo', CGuid: 'shortText', CBig: 'decimal' });

    const rows = loadAccessCache(r, ['T']).db.prepare('SELECT * FROM "T" ORDER BY "Id"').all() as Record<string, string | number | null>[];
    expect(rows).toHaveLength(engine.length);
    for (const [i, row] of rows.entries()) for (const [k, want] of Object.entries(engine[i]!)) {
      const got = row[k]!, at = `row ${i + 1}, ${k}`;
      if (want === null) expect(got, at).toBeNull();
      else if (typeof want === 'boolean') expect(got, at).toBe(want ? 1 : 0);
      else if (/^(C|)Guid$|^G$/i.test(k)) expect(want, at).toContain(String(got).replace(/[{}]/g, ''));
      else if (typeof got === 'number') expect(got, at).toBeCloseTo(Number(want), 5);
      else expect(got, at).toBe(want);
    }

    const structure = readFileStructure(r, fs.readFileSync(file), password)!.find((t) => t.name === 'T')!;
    const imported = withStructure(design, structure);
    expect(imported.applied).toBe(true);
    const calculated = Object.fromEntries(imported.design.fields.map((f) => [f.name, f.props.calculated]));
    expect(calculated).toMatchObject({ CText: '[Txt] & "-" & [Id]', CDouble: '[N]/3', CDate: '[D]+1', CBool: '[Id]>1' });
    expect(calculated.Txt).toBeUndefined();
  });
});
