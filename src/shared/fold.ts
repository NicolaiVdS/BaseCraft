/** A text compared for search, sort and lookup: accents and case ignored. toLowerCase() is the default Unicode case mapping
 *  (the same as toLocaleLowerCase('und') without the slow ICU path), and never the machine's language: a Turkish Windows folds
 *  `I` to `i`, as every other. The one copy (bc_fold, the table sort, name lists, search boxes). */
export const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
