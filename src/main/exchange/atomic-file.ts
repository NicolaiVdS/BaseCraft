// Écriture d'un fichier d'export : dans un temporaire voisin (`.<fichier>.<hasard>.bc-tmp`), renommé sur le fichier une fois complet ; en cas d'échec le
// temporaire est supprimé et un fichier existant reste intact.
import { randomBytes } from 'node:crypto';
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

/** A rename onto a file: on Windows two renames onto the same target at once, or a program reading it (an antivirus, a backup), are refused for a moment (EPERM, EBUSY, EACCES): tried again, 10 times over about a second. */
export async function renameOver(from: string, to: string): Promise<void> {
  for (let left = 10; ; left--) {
    try { return await rename(from, to); } catch (e) {
      if (!left || !['EPERM', 'EBUSY', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      await sleep(100);
    }
  }
}

/** `write` fills the temporary file (it must have closed it). Its errors pass through; a rename error is bc:writeFailed. */
export async function viaTemp<T>(path: string, write: (tmp: string) => Promise<T>): Promise<T> {
  const problem = exportTargetProblem(path);
  if (problem) throw new Error(problem);
  const tmp = tempBeside(path);
  try {
    const result = await write(tmp);
    try { await renameOver(tmp, path); } catch (e) { throw writeFailed(e); }
    return result;
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {}); // a directory in its place (not ours) stays: rm refuses it without recursive
    throw e;
  }
}
