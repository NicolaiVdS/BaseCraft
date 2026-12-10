// The last step of an atomic write. On Windows the rename is refused for a moment while another program reads the file (an antivirus, a backup, the
// server reading its accounts): tried again for about a quarter of a second, then the error is the caller's.
import { renameSync } from 'node:fs';

const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);

export function replaceFile(from: string, to: string, rename: typeof renameSync = renameSync): void {
  for (let left = 12; ; left--) {
    try { rename(from, to); return; } catch (e) {
      if (!left || !BUSY.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}
