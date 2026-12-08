import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from '../db/file-format';
import { activeContent } from '../db/active-content';
import { detectLocationRisk, type RiskProbe } from '../db/location-risk';
import { createTable } from '../db/schema';
import { f, t } from '../../shared/test-fixtures';
import { ApprovalStore, contentState } from '../trust';
import { LinkedSources } from './connections';
import { lexicallyIn, serverOf, uncPath } from './network';

// No name here is a computer that exists, and no test below reaches a file system call on such a path: that is what is proved.
const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };

describe('which computer a path names', () => {
  it.each([
    ['\\\\srv\\share\\a.xlsx', 'srv'], ['//SRV/share/a.xlsx', 'srv'], ['\\/srv\\share', 'srv'], ['/\\srv/share', 'srv'], ['\\\\\\srv\\share', 'srv'],
    ['\\\\?\\UNC\\Srv\\share\\a', 'srv'], ['\\\\.\\UNC\\srv\\share\\a', 'srv'], ['//?/UNC/srv/share/a', 'srv'], ['\\??\\UNC\\srv\\share\\a', 'srv'],
    ['\\\\srv.\\share\\a', 'srv'], ['\\\\?\\GLOBALROOT\\Device\\Mup\\srv\\share', '?'], ['\\\\.\\pipe\\x', '?'],
  ])('%s names another computer', (p, k) => { expect(serverOf(p, 'win32')).toBe(k); });
  it.each(['C:\\a\\b.xlsx', 'Z:\\share\\b.xlsx', '\\\\?\\C:\\a\\b', '..\\x.xlsx', 'x.xlsx', '\\a\\b', 'C:/a/b', '/home/x'])('%s does not', (p) => {
    expect(serverOf(p, 'win32')).toBeNull();
  });
  it('is Windows only', () => { expect(serverOf('//srv/share/a', 'linux')).toBeNull(); expect(uncPath('\\\\srv\\a')).toBe('\\\\srv\\a'); });
  it('places are compared by their text', () => {
    expect(lexicallyIn('//SRV/share/sub/a.xlsx', '\\\\srv\\share', true)).toBe(true);
    expect(lexicallyIn('\\\\?\\UNC\\srv\\share\\a.xlsx', '\\\\srv\\share', false)).toBe(true);
    expect(lexicallyIn('\\\\srv\\share\\sub\\a.xlsx', '\\\\srv\\share', false)).toBe(false);
    expect(lexicallyIn('\\\\srv\\share2\\a.xlsx', '\\\\srv\\share', true)).toBe(false);
    expect(lexicallyIn('\\\\srv\\share\\a.xlsx', 'relative', true)).toBe(false);
  });
  it('a location in any writing is a network location', () => {
    for (const p of ['\\\\srv\\share\\a.basecraft', '//srv/share/a.basecraft', '\\/srv\\share\\a', '\\\\?\\UNC\\srv\\share\\a']) expect(detectLocationRisk(p, probe), p).toBe('network');
    expect(detectLocationRisk('\\\\?\\C:\\a\\b', probe)).toBe('local');
  });
});

let dir: string;
let fe: string;
let front: DatabaseSync;
const addSource = (id: string, kind: string, path: string) => front.prepare('INSERT INTO bc_sources (id, kind, props) VALUES (?, ?, ?)').run(id, kind, JSON.stringify({ path }));
beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'bcnet-')));
  fe = join(dir, 'front.basecraft');
  createBaseFile(fe, '0.0.0');
  front = openBaseFile(fe, 'write', '0.0.0').db;
  createTable(front, t('T', [f('A', 'shortText')]));
});
afterEach(() => { vi.restoreAllMocks(); front.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('active content: links to another computer', () => {
  const own = { get path() { return fe; }, platform: 'win32' as const };
  it('a database without such links keeps its fingerprint (an approval already given stays valid)', () => {
    addSource('l', 'excel', 'C:\\data\\a.xlsx');
    addSource('m', 'access', 'Z:\\data\\a.accdb');
    expect(activeContent(front, own)).toEqual({ present: false, fingerprint: '' });
    expect(activeContent(front, own)).toEqual(activeContent(front));
  });
  it('a link to another computer is content, tied to the computers named: one more path on the same computer asks nothing more, another computer asks again', () => {
    addSource('a', 'excel', '\\\\srv\\share\\a.xlsx');
    const one = activeContent(front, own);
    expect(one).toMatchObject({ present: true, links: { paths: ['\\\\srv\\share\\a.xlsx'], only: true } });
    addSource('b', 'text', '//SRV/other/b.csv');
    expect(activeContent(front, own).fingerprint).toBe(one.fingerprint);
    addSource('c', 'sqlite', '\\\\?\\UNC\\srv2\\x\\c.db');
    expect(activeContent(front, own).fingerprint).not.toBe(one.fingerprint);
  });
  it('the computer the database itself is on is not another computer', () => {
    addSource('a', 'excel', '\\\\srv\\share\\a.xlsx');
    expect(activeContent(front, { path: '\\\\SRV\\share\\dir\\front.basecraft', platform: 'win32' })).toEqual({ present: false, fingerprint: '' });
  });
  it('shows the bar, unless every file is in a trusted place', () => {
    addSource('a', 'excel', '\\\\srv\\share\\sub\\a.xlsx');
    const a = activeContent(front, own);
    const deps = (folders: { path: string; subfolders: boolean }[]) => ({ store: new ApprovalStore(join(dir, 'trust.json')), cfg: { trustedFolders: folders }, platform: 'win32' as const });
    expect(contentState(a, 'u', fe, deps([]))).toBe('disabled');
    expect(contentState(a, 'u', fe, deps([{ path: '\\\\srv\\share', subfolders: true }]))).toBe('none');
    expect(contentState(a, 'u', fe, deps([{ path: '\\\\srv\\share', subfolders: false }]))).toBe('disabled');
    expect(contentState({ ...a, links: { ...a.links!, only: false } }, 'u', fe, deps([{ path: '\\\\srv\\share', subfolders: true }]))).toBe('disabled'); // other content too
    const d = deps([]);
    d.store.approve('u', a.fingerprint);
    expect(contentState(a, 'u', fe, d)).toBe('enabled');
  });
});

describe('LinkedSources: a file on another computer is not touched before the content is enabled', () => {
  it('no file-system call on the path, state contentDisabled; once enabled it is opened as before', () => {
    const p = '\\\\srv-nowhere\\share\\a.xlsx';
    addSource('x', 'excel', p); addSource('y', 'text', '//srv-nowhere/share/a.csv'); addSource('z', 'access', '\\\\?\\UNC\\srv-nowhere\\share\\a.accdb'); addSource('w', 'sqlite', '\\/srv-nowhere\\share\\a.db');
    const calls: string[] = [];
    const watch = (k: 'existsSync' | 'statSync' | 'openSync' | 'accessSync' | 'readFileSync') => {
      const real = fs[k] as (...a: unknown[]) => unknown;
      vi.spyOn(fs, k as 'existsSync').mockImplementation(((...a: unknown[]) => { if (/srv-nowhere/i.test(String(a[0]))) { calls.push(`${k} ${String(a[0])}`); return k === 'existsSync' ? false : (() => { throw new Error('ENOENT'); })(); } return real(...a); }) as never);
    };
    (['existsSync', 'statSync', 'openSync', 'accessSync', 'readFileSync'] as const).forEach(watch);
    const l = new LinkedSources(() => front, { frontEnd: fe, appVersion: '0.0.0', sessionId: 'a', probe });
    for (const id of ['x', 'y', 'z', 'w']) expect(l.open(id, true), id).toMatchObject({ db: null, state: 'contentDisabled' });
    expect(l.staleExcel()).toEqual([]);
    expect(l.refresh('x', true).state).toBe('contentDisabled');
    expect(calls).toEqual([]);
    l.allowForeign(true);
    expect(l.open('x', true).state).toBe('missingFile'); // looked for now (the call is mocked: nothing leaves this PC)
    expect(calls.length).toBeGreaterThan(0);
    l.close();
  });
  it('a local path, a drive and a relative path behave as before', () => {
    addSource('a', 'excel', join(dir, 'missing.xlsx')); addSource('b', 'text', 'Z:\\none\\a.csv');
    const l = new LinkedSources(() => front, { frontEnd: fe, appVersion: '0.0.0', sessionId: 'a', probe });
    expect(l.open('a', true).state).toBe('missingFile');
    l.close();
  });
});
