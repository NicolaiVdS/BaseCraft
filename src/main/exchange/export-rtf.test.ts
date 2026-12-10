import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { localeInfo } from '../../shared/locale-format';
import type { SourceField } from '../../shared/record-source';
import { rtfText, writeRtfExport } from './export-rtf';

/** A small RTF reader: the table's rows and cells as text (control words dropped, \uN? and escapes decoded). */
function readRtf(s: string): string[][] {
  const decode = (c: string) => c.replace(/\\([\\{}])|\\u(-?\d+)\?|\\(line|tab) ?|\\[a-z]+-?\d* ?/g,
    (_m, lit: string | undefined, u: string | undefined, w: string | undefined) => lit ?? (u ? String.fromCharCode(Number(u) & 0xffff) : w === 'line' ? '\n' : w === 'tab' ? '\t' : ''));
  return s.split('\\row').slice(0, -1).map((r) => r.slice(r.lastIndexOf('\\cellx')).replace(/^\\cellx\d+\s*/, '')
    .split('\\cell').slice(0, -1).map((c) => decode(c.replace(/^\s+/, ''))));
}
const fields = (...n: string[]): SourceField[] => n.map((name) => ({ name, type: 'shortText', props: {} } as SourceField));
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcrtf-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const texts = { info: localeInfo('fr-FR'), yes: 'Vrai', no: 'Faux' };

describe('RTF export', () => {
  it('escapes what RTF reserves and writes non-ASCII as \\u', () => {
    expect(rtfText('a\\b{c}')).toBe('a\\\\b\\{c\\}');
    expect(rtfText('é€😀')).toBe('\\u233?\\u8364?\\u-10179?\\u-8704?');
    expect(rtfText('l1\r\nl2')).toBe('l1\\line l2');
  });

  it('writes the header row and the records as a table, read again by a reader', async () => {
    const rows = [['Dupont', 'Lyon'], ['Éric {x}', 'a\\b'], [null, 'l1\nl2']];
    const r = await writeRtfExport({ name: 'Clients', fields: fields('Nom', 'Ville'), path: path.join(dir, 'o.rtf'), texts,
      page: async (o, l) => ({ rows: rows.slice(o, o + l), total: rows.length }) as never });
    expect(r).toMatchObject({ ok: true, rows: 3 });
    const raw = fs.readFileSync(path.join(dir, 'o.rtf'), 'latin1');
    expect(raw.startsWith('{\\rtf1')).toBe(true);
    expect(raw).toContain('\\trhdr');
    expect(readRtf(raw)).toEqual([['Nom', 'Ville'], ['Dupont', 'Lyon'], ['Éric {x}', 'a\\b'], ['', 'l1\nl2']]);
    expect(fs.readdirSync(dir)).toEqual(['o.rtf']);
  });

  it('leaves no file and keeps the old one when a page fails', async () => {
    fs.writeFileSync(path.join(dir, 'o.rtf'), 'old');
    await expect(writeRtfExport({ name: 'T', fields: fields('A'), path: path.join(dir, 'o.rtf'), texts, page: async () => { throw new Error('boom'); } })).rejects.toThrow('boom');
    expect(fs.readFileSync(path.join(dir, 'o.rtf'), 'utf8')).toBe('old');
    expect(fs.readdirSync(dir)).toEqual(['o.rtf']);
  });
});
