// Écriture d'un fichier d'export : dans un temporaire voisin (`.<fichier>.<hasard>.bc-tmp`), renommé sur le fichier une fois complet ; en cas d'échec le
// temporaire est supprimé et un fichier existant reste intact.
import { randomBytes } from 'node:crypto';
import { closeSync, lstatSync, openSync, readSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { basename, dirname, join } from 'node:path';

export const writeFailed = (e: unknown): Error => {
  console.error(e);
  return new Error('bc:writeFailed');
};

/** A temporary file beside `path` whose name nobody gave to a file of their own: `.<name>.<random>.bc-tmp` (`<name>.bc-tmp` could be a file the user keeps). */
export const tempBeside = (path: string): string => join(dirname(path), `.${basename(path)}.${randomBytes(6).toString('hex')}.bc-tmp`);

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)([. ].*)?$/i;

/** What a name cannot hold on this system, before anything is written: on Windows a colon in the name (`a:b.csv`) opens a stream of a file
 *  `a` and leaves an empty file, the other characters fail late. null when the name is usable. */
export function exportTargetProblem(path: string): 'bc:invalidFileName' | null {
  if (process.platform !== 'win32') return null;
  const name = basename(path);
  if (RESERVED.test(name)) return 'bc:invalidFileName'; // CON, NUL, COM1... with or without an extension: Windows opens a device, not a file
  return /[<>:"|?*\u0000-\u001f]/.test(name) || /[. ]$/.test(name) ? 'bc:invalidFileName' : null;
}

/** The export's Cancel, when it has one: the progress callback of a cancellable export carries it (it throws bc:exportCancelled once the user cancelled). */
export const stoppedOf = (tick: unknown): (() => void) | undefined => (tick as { stopped?: () => void } | undefined)?.stopped;

const SQLITE_MAGIC = 'SQLite format 3\0';
/** A target that is not to be waited for: not a regular file (a folder, a link), or a SQLite database (a BaseCraft base, closed meanwhile, is not what an export replaces). */
function notToRetry(to: string): boolean {
  try {
    if (!lstatSync(to).isFile()) return true;
    const fd = openSync(to, 'r');
    try { const b = Buffer.alloc(16); readSync(fd, b, 0, 16, 0); return b.toString('latin1') === SQLITE_MAGIC; } finally { closeSync(fd); }
  } catch { return false; } // absent, or held so that it cannot be read: the wait is for that
}

/** A rename onto a file: on Windows two renames onto the same target at once, or a program reading it (an antivirus, a backup), are refused for a moment (EPERM, EBUSY, EACCES): tried again, 10 times over about a second,
 *  unless the export is cancelled meanwhile (`stopped` throws) or the target is not a file an export may take the place of (see notToRetry). */
export async function renameOver(from: string, to: string, stopped?: () => void): Promise<void> {
  for (let left = 10; ; left--) {
    try { return await rename(from, to); } catch (e) {
      if (!left || !['EPERM', 'EBUSY', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '') || notToRetry(to)) throw e;
      await sleep(100);
      stopped?.();
    }
  }
}

/** `write` fills the temporary file (it must have closed it). Its errors pass through; a rename error is bc:writeFailed (a Cancel during the wait stays bc:exportCancelled). */
export async function viaTemp<T>(path: string, write: (tmp: string) => Promise<T>, stopped?: () => void): Promise<T> {
  const problem = exportTargetProblem(path);
  if (problem) throw new Error(problem);
  const tmp = tempBeside(path);
  try {
    const result = await write(tmp);
    try { stopped?.(); await renameOver(tmp, path, stopped); } catch (e) { throw (e as Error).message === 'bc:exportCancelled' ? e : writeFailed(e); }
    return result;
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {}); // a directory in its place (not ours) stays: rm refuses it without recursive
    throw e;
  }
}
