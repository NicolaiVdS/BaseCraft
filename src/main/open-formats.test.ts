import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasSqliteSignature, hasZipSignature, newBasePath, openSourceKind } from './open-formats';

describe('openSourceKind', () => {
  it.each([
    ['a.accdb', 'access'], ['a.MDE', 'access'], ['a.accda', 'access'], ['a.xlsx', 'excel'], ['a.xlsm', 'excel'], ['a.CSV', 'text'], ['a.asc', 'text'],
    ['a.sqlite3', 'sqlite'], ['a.db', 'sqlite'], ['a.basecraft', null], ['a.xls', null], ['noext', null],
  ])('%s -> %s', (p, k) => expect(openSourceKind(p)).toBe(k));
});

describe('signatures and names', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bc-open-formats-'));
  const file = (name: string, data: Buffer | string) => { const p = join(dir, name); writeFileSync(p, data); return p; };
  it('hasSqliteSignature: empty, short, text, real header, missing file', () => {
    expect(hasSqliteSignature(file('empty.db', ''))).toBe(false);
    expect(hasSqliteSignature(file('short.db', 'SQLite format'))).toBe(false);
    expect(hasSqliteSignature(file('text.db', 'not a database at all, just text'))).toBe(false);
    expect(hasSqliteSignature(file('real.db', Buffer.concat([Buffer.from('SQLite format 3\0', 'latin1'), Buffer.alloc(100)])))).toBe(true);
    expect(hasSqliteSignature(join(dir, 'missing.db'))).toBe(false);
  });
  it('hasZipSignature', () => {
    expect(hasZipSignature(file('a.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0])))).toBe(true);
    expect(hasZipSignature(file('b.xlsx', 'Nom;Ville'))).toBe(false);
    expect(hasZipSignature(file('c.xlsx', ''))).toBe(false);
  });
  it('newBasePath numbers a name already taken, never overwriting', () => {
    const src = file('Clients.csv', 'x');
    expect(newBasePath(src)).toBe(join(dir, 'Clients.basecraft'));
    file('Clients.basecraft', 'x');
    expect(newBasePath(src)).toBe(join(dir, 'Clients1.basecraft'));
    file('Clients1.basecraft', 'x');
    expect(newBasePath(src)).toBe(join(dir, 'Clients2.basecraft'));
  });
});
