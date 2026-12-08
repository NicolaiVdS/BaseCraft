import { join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { checkWriteTarget, fileIn, NAMED_FILE } from './ipc-validate';
import { isRunnable } from '../shared/attachments';

// Python's Attachment.save_to follows the macro exports' rules (checkWriteTarget); the refusal of programs sees the name Windows writes.
const base = { content: 'enabled' as const, protectedPaths: ['C:\\data\\Base.basecraft'], platform: 'win32' as const };
const any = /[^\\/]$/;
const run = (path: string, o: Partial<Parameters<typeof checkWriteTarget>[1]> = {}) => {
  try { return { out: checkWriteTarget(path, { ...base, ...o }, any) }; } catch (e) { return { err: (e as Error).message }; }
};

describe('checkWriteTarget with any file name', () => {
  it.each([
    ['content disabled', 'C:\\out\\a.txt', { content: 'disabled' as const }, 'bc:contentDisabled'],
    ['relative path', 'out\\a.txt', {}, 'bc:invalidArgument'],
    ['stream', 'C:\\out\\a.exe::$DATA', {}, 'bc:invalidArgument'],
    ['trailing dot', 'C:\\out\\a.exe.', {}, 'bc:invalidArgument'],
    ['trailing space', 'C:\\out\\a.exe ', {}, 'bc:invalidArgument'],
    ['device name', 'C:\\out\\nul.txt', {}, 'bc:invalidArgument'],
    ['device path', '\\\\?\\C:\\a.txt', {}, 'bc:invalidArgument'],
    ['device UNC path', '\\\\?\\UNC\\host\\share\\a.txt', {}, 'bc:invalidArgument'],
    ['a folder', 'C:\\out\\', {}, 'bc:invalidArgument'],
    ['the open base', 'C:\\DATA\\base.basecraft', {}, 'bc:invalidArgument'],
    ['the user Startup folder', 'C:\\Users\\x\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\a.txt', {}, 'bc:invalidArgument'],
    ['everyone\'s Startup folder, other case', 'C:\\ProgramData\\Microsoft\\Windows\\START MENU\\Programs\\StartUp\\sub\\a.txt', {}, 'bc:invalidArgument'],
    ['the application\'s settings folder', 'c:\\users\\x\\appdata\\roaming\\basecraft\\trust.json', { protectedFolders: ['C:\\Users\\x\\AppData\\Roaming\\BaseCraft'] }, 'bc:invalidArgument'],
  ])('refuses %s', (_n, path, o, err) => { expect(run(path, o).err).toBe(err); });

  it('accepts a local path and, once the content is enabled, a network path (as the macro exports)', () => {
    expect(run('C:\\out\\a.txt').out).toBe('C:\\out\\a.txt');
    expect(run('\\\\host\\share\\a.txt').out).toBe('\\\\host\\share\\a.txt');
  });
});

describe('a script writes only a file with an extension', () => {
  it('NAMED_FILE', () => {
    for (const n of ['C:\\out\\a.txt', 'C:\\out\\a.tar.gz']) expect(NAMED_FILE.test(n), n).toBe(true);
    for (const n of ['C:\\out\\Makefile', 'C:\\out\\a.', 'C:\\out\\sub.d\\a', 'C:\\out\\.gitignore']) expect(NAMED_FILE.test(n), n).toBe(false);
  });
});

describe('launcher types are runnable', () => {
  it.each(['a.docm', 'a.dotm', 'a.xlam', 'a.xltm', 'a.ppam', 'a.sct', 'a.wsc', 'a.mht', 'a.ocx', 'a.sys', 'a.drv', 'a.theme', 'a.rdp', 'a.pth'])('%s', (n) => { expect(isRunnable(n)).toBe(true); });
  it.each(['a.url', 'a.scf', 'a.chm', 'a.library-ms', 'a.website', 'a.searchConnector-ms', 'a.EXE'])('%s', (n) => { expect(isRunnable(n)).toBe(true); });
});

describe('fileIn', () => {
  const d = join(tmpdir(), 'bc-filein');
  it('keeps a plain name inside the folder, refuses what leaves it', () => {
    expect(fileIn(d, 'a.txt')).toBe(join(d, 'a.txt'));
    for (const n of ['../x.txt', '../../x.txt', `..${sep}x.txt`, 'a:b.txt', 'x.exe::$DATA', '', 'sub/x.txt']) expect(() => fileIn(d, n)).toThrow('bc:invalidArgument');
  });
});
