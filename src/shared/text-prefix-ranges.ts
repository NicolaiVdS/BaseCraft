// The byte ranges of a stored text that hold EVERY text the engine's `=` (compareText: engineKey equal) or `Like` (likeMatch) can accept for a given
// literal or pattern. An index of the column is in SQLite's byte order (UTF-8: code point order), the engine's comparison is not, so the ranges only
// give a SUPERSET: the index reads them, the engine's own condition still decides. Pure, no I/O. Proof (checked by text-prefix-ranges.test.ts, which
// compares every sort order of the program with the engine over generated texts near the literal):
//
// Let p be the first m characters of the literal, all plain ASCII (printable, none that the rule or a Like pattern treats specially), and s a stored text.
// - engineKey(s) is built character by character on ASCII: an ASCII character (not NUL) becomes its lower case (Turkish: I is ı, which only means
//   the two cases of I and i are both kept below), spaces count except at the end, and nothing but a non-ASCII character or a NUL can change the key
//   of an ASCII character before it (NFD never composes; the one context rule, Turkish I + U+0307, only turns I into i). Everything that merges a
//   different text into p (ß for ss, æ, œ, þ, ligatures, wide and compatibility forms, the Kelvin and Angstrom signs, İ, ignored characters...) is
//   a NON-ASCII character; the characters the engine ignores are non-ASCII or NUL. Sort orders only add or remove equalities between such characters
//   (Turkish: i / İ and I / ı; the Nordic and Icelandic ones, the letters of their own: only remove), never between ASCII ones.
// - So if the key of s is that of the literal, read s from the left, t = the number of its leading plain ASCII characters (not NUL):
//   t >= m: its first m characters have the same lower case as p: a case variant of p: the range of that variant.
//   t < m, and the next character is non-ASCII: the first t characters are a case variant of p's first t: that variant followed by anything from U+0080.
//   t < m, and the next one is NUL (the engine drops it; Like does not, a NUL matches no plain character): that variant followed by NUL: [variant, variant + \x01).
// - Trailing spaces of the literal are dropped first (the engine ignores them, a stored text without them is equal): a prefix range holds a stored
//   text that has them. Leading and inner spaces count and are plain.
// - Like: the value and the pattern are NFC-normalized first (the pattern here too), a literal token matches a character of the value whose lower case
//   is its own: an ASCII variant, or a non-ASCII character (the Kelvin sign for k). NFC only composes an ASCII character with a following mark (the
//   composed character matches no plain token) or maps a non-ASCII singleton to an ASCII one (Kelvin to K: it is a non-ASCII character of s, in the range above).
// - A stored BLOB sorts after every text: the range "from U+0080 on" at position 0 has no upper end, it holds them. (Which the engine reads as an error: nothing to keep.)
//
// Not given (null): an empty literal, one that starts with a character that is not plain, any `<>`, Not In, Not Like, ordering comparison (the engine's order is not byte order).

/** How many leading characters of a literal the ranges look at. 3: selective on words, 22 ranges for a literal of letters (4 for 1, 10 for 2, 46 for 4). */
export const PREFIX_CHARS = 3;

export type TextRange = readonly [lo: string, hi: string | null];

const SPECIAL_LIKE = '*?#[';
const plain = (c: string, like: boolean): boolean => c >= ' ' && c <= '~' && !(like && SPECIAL_LIKE.includes(c));
/** The string just after every text that starts with `v` (v is plain ASCII, not empty). */
const after = (v: string): string => v.slice(0, -1) + String.fromCharCode(v.charCodeAt(v.length - 1) + 1);

/**
 * The head of `text`: its leading plain characters, at most `m`, once the trailing spaces are dropped (a Like pattern: once NFC-normalized); '' when it has none.
 * The ranges depend on the head and on nothing else of the text, so two literals with the same head have the same ranges: the compiler builds them once
 * for a list of thousands of literals that share their beginning. Linear in the text: the trailing spaces go by a loop, not by / +$/, which tries every
 * space of a long run that is not at the end (32,000 spaces then a letter: a second; a megabyte: minutes).
 */
export function rangeHead(text: string, like: boolean, m: number = PREFIX_CHARS): string {
  const t = like ? text.normalize('NFC') : text;
  let end = t.length;
  if (!like) while (end > 0 && t.charCodeAt(end - 1) === 32) end--;
  let n = 0;
  while (n < m && n < end && plain(t[n]!, like)) n++;
  return t.slice(0, n);
}

/** The ranges for `text` looking at its first `m` characters, or null when there is no plain one. `like`: `text` is a Like pattern. */
export function textRanges(text: string, like: boolean, m: number = PREFIX_CHARS): TextRange[] | null {
  const head = rangeHead(text, like, m);
  return head ? headRanges(head, like) : null;
}

/** The ranges of a head (rangeHead: never empty), taken as it is: a space at its end is a space INSIDE the literal ('ab  cd' at 3 characters: 'ab '), and counts. */
export function headRanges(t: string, like: boolean): TextRange[] {
  const n = t.length;
  const out: TextRange[] = [];
  let variants = [''];
  for (let j = 0; j < n; j++) {
    for (const v of variants) {
      if (!like) out.push([v, v + '\x01']); // a NUL after j characters, which the engine drops
      out.push([v + '\u0080', j ? after(v) : null]); // a non-ASCII character after j characters
    }
    const c = t[j]!, lo = c.toLowerCase(), up = c.toUpperCase();
    variants = variants.flatMap((v) => (lo === up ? [v + c] : [v + lo, v + up]));
  }
  for (const v of variants) out.push([v, after(v)]);
  return out;
}
