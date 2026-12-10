// The separate web server reads one kind of linked file: a BaseCraft data file (a split database) that lies in the folder of the served base or below it. The real path decides (`..` and links
// that lead out are refused), and the file's header is checked when it is opened (connections.ts: a link of this kind to a file that is not a BaseCraft one is cannotOpen).
import fs from 'node:fs';
import path from 'node:path';
import { serverOf } from '../links/network';
import { resolveSourcePath, type SourceRow } from '../links/store';

export function webDataFile(row: SourceRow, frontEnd: string): boolean {
  if (row.kind !== 'basecraft') return false;
  try {
    const p = resolveSourcePath(row, frontEnd);
    if (serverOf(p, process.platform) !== null) return false;   // another computer: not even looked at (that connects to it)
    const real = fs.realpathSync.native(p), home = fs.realpathSync.native(path.dirname(frontEnd));
    const rel = path.relative(home, real);
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  } catch { return false; }
}
