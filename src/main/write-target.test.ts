import { join, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { checkWriteTarget, fileIn, NAMED_FILE, revealable } from './ipc-validate';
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
    ['Excel\'s start-up folder', 'C:\\Users\\x\\AppData\\Roaming\\Microsoft\\Excel\\XLSTART\\a.csv', {}, 'bc:invalidArgument'],
    ['Word\'s start-up folder', 'C:\\Users\\x\\AppData\\Roaming\\Microsoft\\Word\\STARTUP\\sub\\a.csv', {}, 'bc:invalidArgument'],
    ['the add-in and template folders', 'C:\\Users\\x\\AppData\\Roaming\\Microsoft\\AddIns\\a.csv', {}, 'bc:invalidArgument'],
    ['Office\'s start-up folder of the machine', 'C:\\Program Files\\Microsoft Office\\root\\Office16\\XLSTART\\a.csv', {}, 'bc:invalidArgument'],
    ['everyone\'s approvals', 'C:\\ProgramData\\BaseCraft\\trust.json', { env: { ProgramData: 'C:\\ProgramData' } }, 'bc:invalidArgument'],
    ['the application\'s settings folder', 'c:\\users\\x\\appdata\\roaming\\basecraft\\trust.json', { protectedFolders: ['C:\\Users\\x\\AppData\\Roaming\\BaseCraft'] }, 'bc:invalidArgument'],
  ])('refuses %s', (_n, path, o, err) => { expect(run(path, o).err).toBe(err); });

  it('accepts a local path and, once the content is enabled, a network path (as the macro exports)', () => {
    expect(run('C:\\out\\a.txt').out).toBe('C:\\out\\a.txt');
    expect(run('\\\\host\\share\\a.txt').out).toBe('\\\\host\\share\\a.txt');
  });
});

describe('the login places of macOS and Linux are refused too', () => {
  const nix = (path: string, platform: NodeJS.Platform) => { try { return checkWriteTarget(path, { content: 'enabled', protectedPaths: [], platform }, any); } catch (e) { return (e as Error).message; } };
  it.each([
    ['darwin', '/Users/u/Library/LaunchAgents/com.x.plist'],
    ['darwin', '/Library/LaunchDaemons/com.x.plist'],
    ['darwin', '/Users/u/LIBRARY/launchagents/a.txt'],
    ['linux', '/home/u/.config/autostart/x.desktop'],
    ['linux', '/home/u/.config/environment.d/x.conf'],
    ['linux', '/home/u/.config/systemd/user/x.service'],
    ['linux', '/home/u/.ssh/authorized_keys'],
    ['linux', '/home/u/.bashrc'],
    ['linux', '/home/u/.zshenv'],
    ['linux', '/home/u/.profile'],
    ['linux', '/home/u/.config/fish/conf.d/x.fish'],
    ['linux', '/home/u/.local/bin/x'],
    ['linux', '/home/u/.xprofile'],
    ['linux', '/home/u/.gitconfig'],
    ['linux', '/home/u/.bash_aliases'],
  ] as const)('refuses %s %s', (platform, path) => { expect(nix(path, platform)).toBe('bc:invalidArgument'); });
  it('accepts an ordinary place of the same folders', () => {
    expect(nix('/home/u/.config/other/a.txt', 'linux')).toBe('/home/u/.config/other/a.txt');
    expect(nix('/Users/u/Library/Documents/a.txt', 'darwin')).toBe('/Users/u/Library/Documents/a.txt');
    expect(nix('/home/u/.bashrc.d.txt', 'linux')).toBe('/home/u/.bashrc.d.txt');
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

describe('checkWriteTarget compares real paths', () => {
  const shortOf = (p: string) => spawnSync('cmd', ['/d', '/s', '/c', `"for %I in ("${p}") do @echo %~sI"`], { encoding: 'utf8', windowsVerbatimArguments: true }).stdout.trim();
  const fs = require('node:fs') as typeof import('node:fs');
  const real = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'bcwt-')));
  const settings = join(real, 'Application Settings Folder'), startup = join(real, 'Microsoft', 'Excel', 'XLSTART');
  fs.mkdirSync(settings); fs.mkdirSync(startup, { recursive: true });
  it('refuses the short 8.3 spelling of the settings folder, a junction to it, and a new file below them', () => {
    const o = { protectedFolders: [settings] };
    expect(run(join(settings, 'trust.json'), o).err).toBe('bc:invalidArgument');
    if (process.platform !== 'win32') return;
    const short = shortOf(settings);
    expect(short.toLowerCase()).not.toBe(settings.toLowerCase());   // the volume gives short names
    expect(run(join(short, 'trust.json'), o).err).toBe('bc:invalidArgument');
    expect(run(join(short, 'new', 'trust.json'), o).err).toBe('bc:invalidArgument');
    fs.symlinkSync(settings, join(real, 'jct'), 'junction');
    expect(run(join(real, 'jct', 'trust.json'), o).err).toBe('bc:invalidArgument');
    expect(run(join(real, 'ok.txt'), o).out).toBe(join(real, 'ok.txt'));
  });
  it('refuses a folder that leads to a start-up folder of Office through a junction or a short name', () => {
    if (process.platform !== 'win32') return;
    fs.symlinkSync(startup, join(real, 'jx'), 'junction');
    expect(run(join(real, 'jx', 'a.csv')).err).toBe('bc:invalidArgument');
    const short = shortOf(startup);
    expect(run(join(short, 'a.csv')).err).toBe('bc:invalidArgument');
  });
  it('refuses the open base through its short name', () => {
    if (process.platform !== 'win32') return;
    const file = join(settings, 'Open Base File.basecraft');
    fs.writeFileSync(file, 'x');
    const short = shortOf(file);
    expect(run(short, { protectedPaths: [file] }).err).toBe('bc:invalidArgument');
  });
});

describe('revealable', () => {
  it('a real exported file only: not the text an export to a server registers', () => {
    const file = join(tmpdir(), `bcrev-${process.pid}.csv`);
    require('node:fs').writeFileSync(file, 'x');
    const exported = new Set([file, 'postgresql:public.clients', 'C:\gone\a.csv']);
    expect(revealable(file, exported)).toBe(true);
    expect(revealable('postgresql:public.clients', exported)).toBe(false);
    expect(revealable('C:\gone\a.csv', exported)).toBe(false);   // exported, deleted since
    expect(revealable(join(tmpdir(), 'other.csv'), exported)).toBe(false);   // never exported
    expect(revealable(5, exported)).toBe(false);
    require('node:fs').rmSync(file);
  });
});

describe.runIf(process.platform === 'win32')('checkWriteTarget with a name of this computer or a network path', () => {   // UNC shares and drive letters: Windows only
  const fs = require('node:fs') as typeof import('node:fs');
  const real = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'bcwu-')));
  const settings = join(real, 'AppData', 'BaseCraft'), startup = join(real, 'Start Menu', 'Programs', 'Startup'), docs = join(real, 'docs');
  for (const d of [settings, startup, docs]) fs.mkdirSync(d, { recursive: true });
  const openBase = join(docs, 'open.basecraft');
  fs.writeFileSync(openBase, 'x');
  const drive = real[0]!, below = (p: string) => p.slice(3);
  // a fake computer: no connection and no registry
  const machine = { names: ['mypc', 'mypc.corp.local'], addresses: ['192.168.1.5', 'fe80::1234'], share: (n: string) => ({ docs, shared: real } as Record<string, string>)[n] };
  const o = { protectedFolders: [settings], protectedPaths: [openBase], machine };
  const own = ['127.0.0.1', '127.1', '127.255.0.9', 'localhost', 'LOCALHOST.', 'mypc', 'MyPC', 'mypc.corp.local', '192.168.1.5', '0-0-0-0-0-0-0-1.ipv6-literal.net',
    'fe80--1234.ipv6-literal.net', '2130706433', '0x7f000001', '0177.0.0.1', '0.0.0.0'];

  it.each(own)('the administrative share of this computer named %s reaches no protected folder', (server) => {
    const c = (p: string) => `\\\\${server}\\${drive}$\\${below(p)}`;
    for (const p of [join(settings, 'a.txt'), join(settings, 'n', 'a.txt'), join(startup, 'a.txt'), openBase]) expect(run(c(p), o).err, c(p)).toBe('bc:writeShare');
    expect(run(c(join(docs, 'ok.txt')).replace(`${drive}$`, `${drive.toLowerCase()}$`), o).err).toBe('bc:writeShare');
  });
  it.each(own)('an ordinary share of this computer named %s is judged as its folder', (server) => {
    expect(run(`\\\\${server}\\Docs\\ok.txt`, o).out).toBe(join(docs, 'ok.txt'));
    expect(run(`\\\\${server}\\shared\\AppData\\BaseCraft\\trust.json`, o).err).toBe('bc:invalidArgument');
    expect(run(`\\\\${server}\\shared\\Start Menu\\Programs\\Startup\\a.txt`, o).err).toBe('bc:invalidArgument');
    expect(run(`\\\\${server}\\docs\\open.basecraft`, o).err).toBe('bc:invalidArgument');
    expect(run(`\\\\${server}\\nosuchshare\\a.txt`, o).err).toBe('bc:writeShare');   // cannot be placed: use the local path
  });
  it('the other spellings of the same names', () => {
    const t = below(join(settings, 'a.txt'));
    for (const p of [`//127.0.0.1/${drive}$/${t.replace(/\\/g, '/')}`, `\\\\localhost.\\${drive}$\\${t}`, `\\\\localhost\\${drive}$ \\${t}`])
      expect(run(p, o).err, p).toBe('bc:writeShare');
  });
  it('a device-path spelling is refused outright', () => {
    expect(run(`\\\\?\\UNC\\127.0.0.1\\${drive}$\\${below(join(settings, 'a.txt'))}`, o).err).toBe('bc:invalidArgument');
  });
  it('an administrative share of another computer is refused too (a DNS name can point back here)', () => {
    for (const p of ['\\\\server\\C$\\out\\a.csv', '\\\\server\\ADMIN$\\a.csv', '\\\\server.corp.example\\d$\\a.csv']) expect(run(p, o).err, p).toBe('bc:writeShare');
  });
  it('a real network share of another computer still works (content enabled), and nothing connects to it', () => {
    for (const p of ['\\\\server\\share\\out.csv', '\\\\fileserver.corp.example\\exports\\2026\\out.csv', '\\\\10.0.0.7\\share\\out.csv', '\\\\mypc2\\share\\out.csv'])
      expect(run(p, o).out, p).toBe(p);
    expect(run('\\\\server\\share\\out.csv', { ...o, content: 'disabled' }).err).toBe('bc:contentDisabled');
  });
});

describe.runIf(process.platform === 'win32')('checkWriteTarget: mapped drives, aliases of this computer, accented share names (no real drive is touched)', () => {
  const fs = require('node:fs') as typeof import('node:fs');
  const real = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'bcwm-')));
  const pro = join(real, 'Pro'), prot = join(pro, 'prot'), openBase = join(pro, 'open.basecraft'), accent = join(real, 'Données');
  for (const d of [prot, accent]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(openBase, 'x');
  const machine = { names: ['station'], addresses: [], share: (n: string) => ({ pro, 'pro è': accent } as Record<string, string>)[n] };
  // a fake realpath: W:\ is a mapped drive to \\STATION\Pro (a share of this computer), X:\ to \\other\share, Z:\ to the administrative share C$
  const realpath = (q: string): string => (/^w:/i.test(q) ? `\\\\STATION\\Pro${q.slice(2)}` : /^x:/i.test(q) ? `\\\\other\\share${q.slice(2)}` : /^z:/i.test(q) ? `\\\\STATION\\C$${q.slice(2)}` : q);
  const o = { protectedFolders: [prot], protectedPaths: [openBase], machine, realpath };

  it('a drive mapped to a share of this computer is judged as that share\'s folder', () => {
    expect(run('W:\\prot\\a.txt', o).err).toBe('bc:invalidArgument');
    expect(run('W:\\prot\\new\\sub\\a.txt', o).err).toBe('bc:invalidArgument');
    expect(run('W:\\open.basecraft', o).err).toBe('bc:invalidArgument');
    expect(run('W:\\ok.txt', o).out).toBe('W:\\ok.txt');
  });
  it('a drive mapped to an administrative share is refused, one mapped to another computer still works', () => {
    expect(run('Z:\\a.txt', o).err).toBe('bc:writeShare');
    expect(run('X:\\out.csv', o).out).toBe('X:\\out.csv');
  });
  it('the open base is protected whatever drive it is reached through', () => {
    expect(run(openBase, { ...o, protectedPaths: ['W:\\open.basecraft'] }).err).toBe('bc:invalidArgument');
  });
  it.each(['station.lan', 'station.home', 'station.workgroup', 'STATION.local', 'station.corp.example', 'Station.'])('%s is this computer: its administrative share is refused and an ordinary one is judged as its folder', (server) => {
    expect(run(`\\\\${server}\\C$\\a.txt`, o).err).toBe('bc:writeShare');
    expect(run(`\\\\${server}\\Pro\\prot\\a.txt`, o).err).toBe('bc:invalidArgument');
    expect(run(`\\\\${server}\\Pro\\ok.txt`, o).out).toBe(join(pro, 'ok.txt'));
  });
  it('a computer whose name only starts like this one is another computer', () => {
    for (const p of ['\\\\station2\\share\\out.csv', '\\\\mystation.lan\\share\\out.csv', '\\\\stations.lan\\share\\out.csv']) expect(run(p, o).out, p).toBe(p);
  });
  it('a share with an accented name is found (the table is read in UTF-8, whatever the console code page)', async () => {
    const { sharesFrom } = await import('./this-computer');
    const table = sharesFrom(() => Buffer.from(JSON.stringify({ 'Pro è': accent, Pro: pro, Empty: '' }), 'utf8').toString('base64') + '\r\n');
    expect([...table.keys()].sort()).toEqual(['pro', 'pro è']);
    expect(table.get('pro è')).toBe(accent);
    expect(sharesFrom(() => 'not base64 json').size).toBe(0);
    expect(sharesFrom(() => { throw new Error('no powershell'); }).size).toBe(0);
    expect(run('\\\\station\\Pro È\\a.txt', { ...o, machine: { ...machine, share: (n: string) => table.get(n) } }).out).toBe(join(accent, 'a.txt'));
  });
});
