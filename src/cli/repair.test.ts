import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { buildCorpus } from '../main/db/repair-corpus';
import { run } from './main';
import { tmp } from './test-tmp';

const io = () => { const out: string[] = [], err: string[] = []; return { out, err, io: { out: (s: string) => out.push(s), err: (s: string) => err.push(s) } }; };

describe('repair', () => {
  it('a base that is not damaged: exit 0, a new file beside it, the original untouched', async () => {
    const p = tmp();
    buildCorpus(p, { tables: 3, rows: 50, objects: 2 });
    const before = fs.readFileSync(p);
    const a = io();
    expect(await run(['repair', p, '--json'], a.io)).toBe(0);
    const r = JSON.parse(a.out.join(''));
    expect(r.ok).toBe(true);
    expect(r.complete).toBe(true);
    expect(fs.existsSync(r.target)).toBe(true);
    expect(fs.readFileSync(p).equals(before)).toBe(true);
  });

  it('a damaged base: exit 3, what is lost is told in the language of the run, the new base opens', async () => {
    const p = tmp();
    buildCorpus(p, { tables: 3, rows: 400, objects: 2 });
    const fd = fs.openSync(p, 'r+');
    const db = new DatabaseSync(p, { readOnly: true });
    const root = (db.prepare("SELECT rootpage AS r FROM sqlite_master WHERE name = 'Table02'").get() as { r: number }).r;
    db.close();
    const buf = fs.readFileSync(p);
    const leaf = buf.readUInt32BE(buf.readUInt16BE((root - 1) * 4096 + 12) + (root - 1) * 4096); // the first child of the table's root
    fs.writeSync(fd, Buffer.alloc(4096), 0, 4096, (leaf - 1) * 4096);
    fs.closeSync(fd);
    const out = `${p}.new.basecraft`;
    const a = io();
    expect(await run(['repair', p, '--out', out, '--lang', 'fr'], a.io)).toBe(3);
    expect(a.err.join('')).toMatch(/Table02/);
    expect(a.out.join('')).toContain('pas pu être réparée complètement');
    const g = new DatabaseSync(out, { readOnly: true });
    expect((g.prepare('SELECT count(*) AS n FROM Table02').get() as { n: number }).n).toBeLessThan(407);
    expect(g.prepare('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }]);
    g.close();
  });

  it('a wrong extension, a missing file: usage errors', async () => {
    expect(await run(['repair', 'x.txt'], io().io)).toBe(2);
    expect(await run(['repair', 'nothing.basecraft'], io().io)).toBe(2);
  });
});
