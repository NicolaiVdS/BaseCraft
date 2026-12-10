// Access keys of the ribbon (« KeyTips », shell-02): Alt or F10 shows a letter on each tab, a tab's letter shows one on each of its
// commands, Escape goes back one level. The letters come from the labels of the language in use, so they are unique per tab in every
// language (and for customised tabs, whose labels the user chose); where Access has a letter for the English command it is kept
// (the standard ones: Home H, Create C, External Data X, Database Tools Y; Paste V, Cut X, Copy C). Judgement: Access's own letters
// per language could not be read from a running Access, so the others follow the labels.

/** The forms on screen: does one take this Alt+letter itself (a caption's « &Nom »)? The focused form comes before the ribbon's tabs. */
export const altKeyTakers = new Set<(e: KeyboardEvent) => boolean>();

export interface TipItem { id: string; label: string }

/** English Access letters kept when the command is shown and the language is English. */
export const ENGLISH_LETTERS: Record<string, string> = {
  home: 'H', create: 'C', externalData: 'X', databaseTools: 'Y', paste: 'V', cut: 'X', copy: 'C', view: 'W',
};

/** The File menu, by the test id of its commands (English Access: New N, Open O, Save As A, Close C, Options T). */
export const ENGLISH_BACKSTAGE_LETTERS: Record<string, string> = { 'bs-new': 'N', 'bs-open': 'O', 'bs-info': 'I', 'bs-save-as': 'A', 'bs-close': 'C', 'bs-options': 'T', 'bs-recent': 'R' };

const letters = (label: string): string[] => {
  const words = label.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  // the initials of the words first (« Compact and Repair »: C, A, R), then every other letter in reading order
  return [...new Set([...words.map((w) => w[0]!), ...words.join('').split('')])];
};

/**
 * One tip per item, none a prefix of another. Items whose first letter is alone get it; items that share a first letter all take that
 * letter followed by a second one (their next free letter, else a digit).
 * `prefer`: letters Access gives some ids (honoured when not taken by another preferred one).
 */
export function assignTips(items: readonly TipItem[], prefer: Record<string, string> = {}, reserved: readonly string[] = []): Map<string, string> {
  const out = new Map<string, string>();
  const first = new Map<string, string>();   // id -> first letter
  const taken = new Set<string>(reserved.map((r) => r.toUpperCase()));
  for (const it of items) {
    const p = prefer[it.id];
    if (p && !taken.has(p) && ![...first.values()].includes(p)) first.set(it.id, p);
  }
  for (const it of items) {
    if (first.has(it.id)) continue;
    const used = new Set([...first.values()]);
    const l = letters(it.label).find((c) => !used.has(c) && !taken.has(c) && /[A-Z]/.test(c)) ?? letters(it.label).find((c) => !used.has(c) && !taken.has(c));
    first.set(it.id, l ?? String(first.size % 10));
  }
  // an initial two items share cannot be a single tip: they all become two-key tips under it; a letter used by one item stays single
  // unless a collision was forced above (the fallback gave no free letter), then the digits keep the tips apart
  const by = new Map<string, string[]>();
  for (const it of items) by.set(first.get(it.id)!, [...(by.get(first.get(it.id)!) ?? []), it.id]);
  for (const [l, ids] of by) {
    if (ids.length === 1) { out.set(ids[0]!, l); continue; }
    const used = new Set<string>();
    ids.forEach((id, n) => {
      const label = items.find((x) => x.id === id)!.label;
      const second = letters(label).slice(1).find((c) => c !== l && !used.has(c) && /[A-Z]/.test(c)) ?? String(n + 1);
      used.add(second);
      out.set(id, l + second);
    });
  }
  return out;
}

/** The Quick Access Toolbar, as Office numbers it: 1 to 9, then 09 down to 01, then 0A, 0B… (no tip is the beginning of another). */
export const quickAccessTips = (n: number): string[] => Array.from({ length: n }, (_, i) => (i < 9 ? String(i + 1) : i < 18 ? `0${18 - i}` : `0${String.fromCharCode(65 + i - 18)}`));

/** Japanese, Korean and Chinese labels have no letter to press: the letters come from the English names, as Office does. */
export const tipLabel = (label: string, english: string): string => (/[A-Za-z]/.test(label) ? label : english);

/** What the typed keys select: the item whose tip they are, `'more'` when they begin one, null when they match none. */
export function matchTip(tips: ReadonlyMap<string, string>, typed: string): string | 'more' | null {
  const t = typed.toUpperCase();
  let more = false;
  for (const [id, tip] of tips) {
    if (tip === t) return id;
    if (tip.startsWith(t)) more = true;
  }
  return more ? 'more' : null;
}
