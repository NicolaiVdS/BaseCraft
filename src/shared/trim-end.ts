// Removes the characters of `chars` from the end of a text in ONE pass from the end. `s.replace(/ +$/, '')` is quadratic on a long run of that
// character that is not at the end ("    …x": every start of the run is tried), and a stored or pasted text can hold a million of them.
export function trimEndOf(s: string, chars: string): string {
  let n = s.length;
  while (n > 0 && chars.includes(s[n - 1]!)) n--;
  return n === s.length ? s : s.slice(0, n);
}
/** The same at the start. */
export function trimStartOf(s: string, chars: string): string {
  let i = 0;
  while (i < s.length && chars.includes(s[i]!)) i++;
  return i === 0 ? s : s.slice(i);
}
