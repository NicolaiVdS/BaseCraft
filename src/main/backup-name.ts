import { basename } from 'node:path';
import { FILE_EXTENSION } from './db/file-format';
import { RUNTIME_EXTENSION } from '../shared/product';

const pad = (n: number): string => String(n).padStart(2, '0');

/** Back Up Database's proposed file name, as Access's: `<name>_YYYY-MM-DD.basecraft` (the local date). */
export function backupName(basePath: string, now: Date): string {
  const stem = basename(basePath).replace(new RegExp(`(${[FILE_EXTENSION, RUNTIME_EXTENSION].map((e) => e.replace('.', '\\.')).join('|')})$`, 'i'), '');
  return `${stem}_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}${FILE_EXTENSION}`;
}
