import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SourceField } from '../../shared/record-source';
import { dbfNames, dbfNumber, writeDbfExport } from './export-dbf';

/** A small dBASE III reader: field list and records, memo text read from the .dbt. */
function readDbf(dbf: Buffer, dbt?: Buffer) {
  const count = dbf.readUInt32LE(4), headLen = dbf.readUInt16LE(8), recLen = dbf.readUInt16LE(10);
  const cols: { name: string; type: string; width: number; dec: number }[] = [];
  for (let o = 32; dbf[o] !== 0x0d; o += 32) {
    cols.push({ name: dbf.toString('ascii', o, o + 11).replace(/\0.*$/, ''), type: String.fromCharCode(dbf[o + 11]!), width: dbf[o + 16]!, dec: dbf[o + 17]! });
  }
  const rows: (string | number | boolean | null)[][] = [];
  for (let r = 0; r < count; r++) {
    let p = headLen + r * recLen + 1;
    expect(dbf[headLen + r * recLen]).toBe(0x20);
    rows.push(cols.map((c) => {
      const raw = dbf.toString('latin1', p, p + c.width); p += c.width;
      const t = raw.trim();
      if (c.type === 'N') return t === '' ? null : Number(t);
      if (c.type === 'L') return t === '?' || t === '' ? null : t === 'T';
      if (c.type === 'M') {
        if (!t) return null;
        const at = Number(t) * 512, end = dbt!.indexOf(0x1a, at);
        return dbt!.toString('latin1', at, end);
      }
      return c.type === 'D' ? (t || null) : raw.replace(/ +$/, '');
    }));
  }
  expect(dbf[headLen + count * recLen]).toBe(0x1a);
  return { cols, rows, version: dbf[0] };
}
const f = (name: string, type: string, props: object = {}): SourceField => ({ name, type, props } as SourceField);
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcdbf-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('dBASE export', () => {
  it('makes names of 10 characters, unique', () => {
    expect(dbfNames(['Nom du client', 'Nom du cliente', 'Année', '1er', 'Nom du client'])).toEqual(['NOM_DU_CLI', 'NOM_DU_CL1', 'ANNEE', 'X1ER', 'NOM_DU_CL2']);
  });

  it('writes types, records and memo, read again by a reader', async () => {
    const fields = [f('Nom', 'shortText'), f('Montant', 'currency'), f('Le', 'dateTime'), f('Actif', 'yesNo'), f('Note', 'longText'), f('N', 'number', { numberSize: 'long' })];
    const rows = [['Éric', 12.5, '2026-10-01 08:00:00', 1, 'long\ntexte', 7], [null, null, null, null, null, null]];
    const r = await writeDbfExport({ fields, path: path.join(dir, 'o.dbf'), now: new Date(2026, 11, 8),
      page: async (o, l) => ({ rows: rows.slice(o, o + l), total: rows.length }) as never });
    expect(r).toMatchObject({ ok: true, rows: 2 });
    const out = readDbf(fs.readFileSync(path.join(dir, 'o.dbf')), fs.readFileSync(path.join(dir, 'o.dbt')));
    expect(out.version).toBe(0x83);
    expect(out.cols.map((c) => c.type).join('')).toBe('CNDLMN');
    expect(out.rows[0]).toEqual(['Éric', 12.5, '20261001', true, 'long\ntexte', 7]);
    expect(out.rows[1]).toEqual(['', null, null, null, null, null]);
    expect(fs.readdirSync(dir).sort()).toEqual(['o.dbf', 'o.dbt']);
  });

  it('refuses to replace a .dbt of the user beside a new .dbf, and replaces the pair of a .dbf that was there', async () => {
    const fields = [f('Note', 'longText')], page = async (o: number) => ({ rows: o ? [] : [['x']], total: 1 }) as never;
    fs.writeFileSync(path.join(dir, 'Clients.dbt'), 'THE USER FILE');
    await expect(writeDbfExport({ fields, path: path.join(dir, 'Clients.dbf'), page })).rejects.toThrow('bc:dbtExists||Clients.dbt');
    expect(fs.readFileSync(path.join(dir, 'Clients.dbt'), 'utf8')).toBe('THE USER FILE');
    expect(fs.readdirSync(dir)).toEqual(['Clients.dbt']);   // nothing written
    fs.writeFileSync(path.join(dir, 'Clients.dbf'), 'old');   // the user confirmed replacing the .dbf: its memo file goes with it
    expect(await writeDbfExport({ fields, path: path.join(dir, 'Clients.dbf'), page })).toMatchObject({ ok: true });
  });

  it('writes no .dbt without a long text, and keeps the old file when a page fails', async () => {
    await writeDbfExport({ fields: [f('A', 'shortText')], path: path.join(dir, 'o.dbf'), page: async (o) => ({ rows: o ? [] : [['x']], total: 1 }) as never });
    expect(fs.readdirSync(dir)).toEqual(['o.dbf']);
    fs.writeFileSync(path.join(dir, 'p.dbf'), 'old');
    await expect(writeDbfExport({ fields: [f('A', 'shortText')], path: path.join(dir, 'p.dbf'), page: async () => { throw new Error('boom'); } })).rejects.toThrow('boom');
    expect(fs.readFileSync(path.join(dir, 'p.dbf'), 'utf8')).toBe('old');
    expect(fs.readdirSync(dir).sort()).toEqual(['o.dbf', 'p.dbf']);
  });
});

describe('dBASE export: what the format cannot hold is counted', () => {
  const run = async (fields: SourceField[], rows: unknown[][]) => {
    const r = await writeDbfExport({ fields, path: path.join(dir, 'o.dbf'), now: new Date(2026, 11, 8), page: async (o, l) => ({ rows: rows.slice(o, o + l), total: rows.length }) as never });
    return { r, ...readDbf(fs.readFileSync(path.join(dir, 'o.dbf')), fs.existsSync(path.join(dir, 'o.dbt')) ? fs.readFileSync(path.join(dir, 'o.dbt')) : undefined) };
  };
  it('a double keeps every digit that reads back the same (1/7), a value too long loses decimals and is counted', async () => {
    const o = await run([f('X', 'number', { numberSize: 'double' })], [[1 / 7], [0.1], [123456789012345.67], [12345678901234567890], [1e25], [null]]);
    expect(o.rows.map((r) => r[0])).toEqual([1 / 7, 0.1, 123456789012345.67, 12345678901234567000, null, null]);
    expect(o.r).toMatchObject({ ok: true, warnings: { rounded: 1 } }); // 1e25 does not fit in 20 characters: left empty and counted
  });
  it('times of day dropped, fields renamed: counted', async () => {
    const o = await run([f('Quand', 'dateTime'), f('Nom du client', 'shortText'), f('Nom du client 2', 'shortText'), f('Court', 'shortText')], [['2026-10-01 08:00:00', 'a', 'b', 'c'], ['2026-10-02 00:00:00', 'a', 'b', 'c'], ['2026-10-03', 'a', 'b', 'c']]);
    expect(o.rows.map((r) => r[0])).toEqual(['20261001', '20261002', '20261003']);
    expect(o.r).toMatchObject({ warnings: { timesDropped: 1, renamed: 2 } }); // the two long names are cut or made unique; QUAND and COURT are only in capitals
  });
  it('a text over 254 characters is cut and counted, a long text goes to the memo file whole', async () => {
    const o = await run([f('T', 'shortText'), f('M', 'longText')], [['x'.repeat(300), 'y'.repeat(1000)]]);
    expect((o.rows[0]![0] as string).length).toBe(254);
    expect(o.rows[0]![1]).toBe('y'.repeat(1000));
    expect(o.r).toMatchObject({ warnings: { truncated: 1 } });
  });
  it('dbfNumber', () => {
    expect(dbfNumber(1 / 7, { width: 20, dec: 15 })).toEqual({ text: '0.14285714285714285', exact: true });
    expect(dbfNumber(12.5, { width: 20, dec: 4 })).toEqual({ text: '12.5000', exact: true });
    expect(dbfNumber(0.123456, { width: 20, dec: 4 })).toEqual({ text: '0.1235', exact: false });
    expect(dbfNumber('0.123456789012345678', { width: 20, dec: 15 })).toEqual({ text: '0.123456789012345678', exact: true });
    expect(dbfNumber(1e25, { width: 20, dec: 15 })).toBeNull();
    expect(dbfNumber(Number.NaN, { width: 20, dec: 15 })).toBeNull();
  });
});
