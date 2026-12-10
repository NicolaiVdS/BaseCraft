// File › Info: what the page says about the open base's file. The path is the open base's own (the main process knows it);
// the page never gives one.
import { posix, win32 } from 'node:path';
import type { BaseFileInfo } from '../shared/api';
import { uncPath } from './links/network';

/** `\\server\share\...` for a file on another computer, or on a drive mapped to one (the resolver turns the drive into its share). Windows only. */
export function networkPathOf(file: string, platform: NodeJS.Platform, realpath: (p: string) => string): string | null {
  if (platform !== 'win32') return null;
  const own = (p: string): string | null => { const u = uncPath(p); return u !== null && !u.startsWith('\\\\?\\') ? win32.normalize(u) : null; };
  const direct = own(file);
  if (direct !== null || !/^[a-z]:/i.test(file)) return direct;
  try { return own(realpath(file)); } catch { return null; }
}

export function baseFileInfo(file: string, d: {
  platform: NodeJS.Platform; realpath: (p: string) => string; stat: (p: string) => { size: number; birthtimeMs: number; mtimeMs: number };
  writable: (p: string) => boolean; trusted: (p: string) => boolean;
}): BaseFileInfo {
  const p = d.platform === 'win32' ? win32 : posix;
  let st: ReturnType<typeof d.stat> | null = null;
  try { st = d.stat(file); } catch { /* gone or unreadable: the facts stay empty */ }
  return {
    path: file, name: p.basename(file, p.extname(file)), dir: p.dirname(file), networkPath: networkPathOf(file, d.platform, d.realpath),
    size: st?.size ?? null, created: st?.birthtimeMs ?? null, modified: st?.mtimeMs ?? null,
    fileReadOnly: !d.writable(file), trusted: d.trusted(file),
  };
}
