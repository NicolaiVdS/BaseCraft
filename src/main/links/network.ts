// Which computer a Windows path names, read from the text alone: asking a server whether a file exists already connects to it (with the user's
// Windows identity), so nothing here touches the file system.
import { win32 } from 'node:path';

/** The path in the form `\\server\share\...` when it names another computer, in any writing Windows accepts (`\\s\x`, `//s/x`, `\/s\x`, extra
 *  leading separators, `\\?\UNC\s\x`, `\\.\UNC\s\x`, `\??\UNC\s\x`); a device path that is not a drive (`\\?\GLOBALROOT\...`, `\\.\pipe\...`) is
 *  `\\?\...`: another computer as far as trust goes. null: a drive letter (a mapped one too), a relative path, the root of the current drive. */
export function uncPath(p: string): string | null {
  const s = p.replace(/\//g, '\\');
  const dev = /^(?:\\{2}[?.]\\|\\\?\?\\)/.exec(s);
  if (dev) {
    const rest = s.slice(dev[0].length);
    if (/^unc\\[^\\]/i.test(rest)) return `\\\\${rest.slice(4)}`;
    return /^[a-z]:(?:\\|$)/i.test(rest) ? null : `\\\\?\\${rest}`;
  }
  return /^\\{2,}[^\\]/.test(s) ? `\\\\${s.replace(/^\\+/, '')}` : null;
}

/** The computer `p` names (lower case, a trailing dot or space is no different), null when the path is local or relative. Windows paths only. */
export function serverOf(p: string, platform: NodeJS.Platform): string | null {
  const u = platform === 'win32' ? uncPath(p) : null;
  return u === null ? null : u.slice(2).split('\\')[0]!.toLowerCase().replace(/[. ]+$/, '');
}

/** `file` lies in `folder` (or, with `subfolders`, below it) by the text of both paths: no file-system call, so a network place is judged without a connection. */
export function lexicallyIn(file: string, folder: string, subfolders: boolean): boolean {
  const canon = (p: string) => {
    const u = uncPath(p) ?? p;
    return win32.normalize(u.replace(/\//g, '\\')).toLowerCase().replace(/\\+$/, '');
  };
  const dir = canon(win32.dirname(canon(file))), root = canon(folder);
  return root !== '' && win32.isAbsolute(folder) && (dir === root || (subfolders && dir.startsWith(`${root}\\`)));
}
