import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileAudit } from './audit';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(join(os.tmpdir(), 'bcaudit-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const names = () => fs.readdirSync(dir).sort();

describe('the audit log file', () => {
  it('is rotated at its size and keeps a few files only, the newest lines in the current one', () => {
    const file = join(dir, 'audit.log');
    const a = fileAudit(file, { maxBytes: 2000, files: 3 });
    for (let i = 0; i < 400; i++) a.log({ ev: 'login.ok', user: 'ana', n: i });
    a.close();
    expect(names()).toEqual(['audit.log', 'audit.log.1', 'audit.log.2']);
    let total = 0;
    for (const n of names()) { const size = fs.statSync(join(dir, n)).size; total += size; expect(size).toBeLessThanOrEqual(2000); }
    expect(total).toBeLessThanOrEqual(6000);
    const last = (n: string) => JSON.parse(fs.readFileSync(join(dir, n), 'utf8').trim().split('\n').pop()!).n as number;
    expect(last('audit.log')).toBe(399);
    expect(last('audit.log.1')).toBeLessThan(last('audit.log'));
    expect(last('audit.log.2')).toBeLessThan(last('audit.log.1'));
  });
  it('continues the file it finds, and keeps one file only when told to', () => {
    const file = join(dir, 'a.log');
    fileAudit(file, { maxBytes: 1000 }).log({ ev: 'x' });
    const again = fileAudit(file, { maxBytes: 300, files: 1 });
    for (let i = 0; i < 30; i++) again.log({ ev: 'login.ok', n: i });
    again.close();
    expect(names()).toEqual(['a.log']);
    expect(fs.statSync(file).size).toBeLessThanOrEqual(300);
  });
  it('writes to the file at the path when it was moved or deleted', async () => {
    const file = join(dir, 'm.log');
    const a = fileAudit(file);
    a.log({ ev: 'one' });
    fs.renameSync(file, `${file}.old`);
    a.log({ ev: 'two' }); a.log({ ev: 'twice' }); // the very next lines already go to the file at the path
    expect(fs.readFileSync(`${file}.old`, 'utf8')).toContain('"one"');
    expect(fs.readFileSync(file, 'utf8')).toContain('"two"');
    fs.rmSync(file);
    a.log({ ev: 'three' }); a.close();
    expect(fs.readFileSync(file, 'utf8')).toContain('"three"');
  });
  it('a file that cannot be written does not stop the caller', () => {
    const a = fileAudit(join(dir, 'missing', 'a.log'));
    expect(() => a.log({ ev: 'x' })).not.toThrow();
  });
});
