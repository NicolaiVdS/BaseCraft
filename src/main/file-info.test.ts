import { describe, expect, it } from 'vitest';
import { baseFileInfo, networkPathOf } from './file-info';

describe('networkPathOf', () => {
  it('names the share of a mapped drive, through the resolver', () => {
    const real = (p: string) => p.replace(/^Z:/i, '\\\\srv\\data');
    expect(networkPathOf('Z:\\bases\\a.basecraft', 'win32', real)).toBe('\\\\srv\\data\\bases\\a.basecraft');
  });
  it('keeps a UNC path as it is, and drops the device prefix', () => {
    expect(networkPathOf('\\\\srv\\data\\a.basecraft', 'win32', (p) => p)).toBe('\\\\srv\\data\\a.basecraft');
    expect(networkPathOf('\\\\?\\UNC\\srv\\data\\a.basecraft', 'win32', (p) => p)).toBe('\\\\srv\\data\\a.basecraft');
  });
  it('is null for a local drive, a drive that does not resolve, and other systems', () => {
    expect(networkPathOf('C:\\a\\b.basecraft', 'win32', (p) => p)).toBeNull();
    expect(networkPathOf('Z:\\a.basecraft', 'win32', () => { throw new Error('gone'); })).toBeNull();
    expect(networkPathOf('/mnt/x/a.basecraft', 'linux', () => '//srv/x')).toBeNull();
  });
});

describe('baseFileInfo', () => {
  it('gathers name, folder, facts and the trust of the folder', () => {
    const info = baseFileInfo('C:\\d\\a.basecraft', {
      platform: 'win32', realpath: (p) => p, stat: () => ({ size: 4096, birthtimeMs: 1000, mtimeMs: 2000 }), writable: () => false, trusted: () => true,
    });
    expect(info).toEqual({ path: 'C:\\d\\a.basecraft', name: 'a', dir: 'C:\\d', networkPath: null, size: 4096, created: 1000, modified: 2000, fileReadOnly: true, trusted: true });
  });
  it('still answers when the file cannot be read (the facts are null)', () => {
    const info = baseFileInfo('/x/b.basecraftr', { platform: 'linux', realpath: (p) => p, stat: () => { throw new Error('x'); }, writable: () => true, trusted: () => false });
    expect(info).toMatchObject({ name: 'b', dir: '/x', size: null, created: null, modified: null });
  });
});
