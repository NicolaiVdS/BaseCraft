// A token-level scan of Python source (G6): calls with their arguments, and imports. No Python runtime (the server has none): strings, comments, triple quotes,
// prefixes and f-strings are read exactly, names are not resolved (an alias of `db` or a call built at run time is not seen). Pure module.

export interface PyArg { text: string; start: number; end: number; /** the value when the argument is only string literals joined by `+` or side by side; else null */ str: string | null }
export interface PyCall { /** dotted name of a simple chain (`db.execute`); a chain after a subscript or call starts with `.` (`.execute`) */ callee: string; line: number;
  start: number; end: number; args: PyArg[]; kwargs: Record<string, PyArg> }
export interface PyScan { calls: PyCall[]; imports: { module: string; line: number }[] }

interface Tok { t: 'name' | 'str' | 'op' | 'num'; v: string; start: number; end: number; line: number; /** str: decoded value, null when an f-string has a field */ value?: string | null }

const ESC: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', '0': '\0' };
const isStart = (c: string) => /[\p{L}_]/u.test(c);
const isPart = (c: string) => /[\p{L}\p{N}_]/u.test(c);

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0, line = 1;
  const n = src.length;
  while (i < n) {
    const c = src[i]!;
    if (c === '\n') { line++; i++; continue; }
    if (c === '#') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f') { i++; continue; }
    if (c === '\\' && src[i + 1] === '\n') { line++; i += 2; continue; }
    const prefix = /^[rRbBuUfF]{1,2}(?=['"])/.exec(src.slice(i, i + 3))?.[0] ?? '';
    if (prefix || c === '"' || c === "'") {
      const start = i, startLine = line;
      i += prefix.length;
      const q = src[i]!;
      const triple = src.startsWith(q.repeat(3), i);
      i += triple ? 3 : 1;
      const raw = /r/i.test(prefix), f = /f/i.test(prefix);
      let value = '', field = false;
      for (;;) {
        if (i >= n) break;
        const ch = src[i]!;
        if (triple ? src.startsWith(q.repeat(3), i) : ch === q) { i += triple ? 3 : 1; break; }
        if (!triple && ch === '\n') break; // an unterminated string ends at the line
        if (ch === '\n') line++;
        if (ch === '\\' && i + 1 < n) {
          const e = src[i + 1]!;
          if (raw) { value += ch + e; i += 2; if (e === '\n') line++; continue; }
          if (e === '\n') { line++; i += 2; continue; }
          value += ESC[e] ?? ch + e;
          i += 2; continue;
        }
        if (f && ch === '{') { if (src[i + 1] === '{') { value += '{'; i += 2; continue; } field = true; }
        if (f && ch === '}' && src[i + 1] === '}') { value += '}'; i += 2; continue; }
        value += ch; i++;
      }
      out.push({ t: 'str', v: src.slice(start, i), start, end: i, line: startLine, value: field ? null : value });
      continue;
    }
    if (isStart(c)) { const s = i; while (i < n && isPart(src[i]!)) i++; out.push({ t: 'name', v: src.slice(s, i), start: s, end: i, line }); continue; }
    if (/[0-9]/.test(c)) { const s = i; while (i < n && /[0-9a-zA-Z_.]/.test(src[i]!)) i++; out.push({ t: 'num', v: src.slice(s, i), start: s, end: i, line }); continue; }
    out.push({ t: 'op', v: c, start: i, end: i + 1, line }); i++;
  }
  return out;
}

const OPEN = '([{', CLOSE = ')]}';

/** The constant text of tokens that are only strings (side by side, or joined by `+`); null otherwise. */
function constant(toks: Tok[]): string | null {
  if (!toks.length) return null;
  let s = '', expectStr = true;
  for (const t of toks) {
    if (expectStr) { if (t.t !== 'str' || t.value === null || t.value === undefined) return null; s += t.value; expectStr = false; continue; }
    if (t.t === 'str') { if (t.value === null || t.value === undefined) return null; s += t.value; continue; }
    if (t.t === 'op' && t.v === '+') { expectStr = true; continue; }
    return null;
  }
  return expectStr ? null : s;
}

export function scanPython(src: string): PyScan {
  const toks = tokenize(src);
  const calls: PyCall[] = [], imports: PyScan['imports'] = [];
  const firstOfLine = (k: number) => k === 0 || toks[k - 1]!.line < toks[k]!.line || toks[k - 1]!.v === ':' || toks[k - 1]!.v === ';';
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k]!;
    if (t.t === 'name' && (t.v === 'import' || t.v === 'from') && firstOfLine(k)) {
      let j = k + 1;
      if (t.v === 'from') {
        let m = '';
        while (j < toks.length && toks[j]!.line === t.line && toks[j]!.v !== 'import') m += toks[j++]!.v;
        imports.push({ module: m, line: t.line });
        k = j; continue;
      }
      for (let want = true; j < toks.length && toks[j]!.line === t.line; j++) {
        const x = toks[j]!;
        if (x.v === ',') { want = true; continue; }
        if (x.v === 'as') { j++; continue; }
        if (want && x.t === 'name') { let m = x.v; while (toks[j + 1]?.v === '.' && toks[j + 2]?.t === 'name') { m += `.${toks[j + 2]!.v}`; j += 2; } imports.push({ module: m, line: t.line }); want = false; }
      }
      k = j - 1; continue;
    }
    const dotStart = t.t === 'op' && t.v === '.' && (toks[k - 1]?.v === ')' || toks[k - 1]?.v === ']');
    if (t.t !== 'name' && !dotStart) continue;
    if (t.t === 'name' && k > 0 && toks[k - 1]!.v === '.') continue; // inside a chain already taken
    if (t.t === 'name' && k > 0 && toks[k - 1]!.t === 'name' && (toks[k - 1]!.v === 'def' || toks[k - 1]!.v === 'class')) continue;
    // a chain: name(.name)* or .name(.name)* after a subscript or call
    let j = dotStart ? k : k + 1, callee = dotStart ? '' : t.v;
    while (toks[j]?.v === '.' && toks[j + 1]?.t === 'name') { callee += `.${toks[j + 1]!.v}`; j += 2; }
    if (toks[j]?.v !== '(' || callee === '' ) continue;
    // arguments up to the matching parenthesis
    let depth = 0, e = j;
    const parts: Tok[][] = [[]];
    for (; e < toks.length; e++) {
      const x = toks[e]!;
      if (x.t === 'op' && OPEN.includes(x.v)) { depth++; if (depth === 1) continue; }
      else if (x.t === 'op' && CLOSE.includes(x.v)) { depth--; if (depth === 0) break; }
      else if (depth === 1 && x.t === 'op' && x.v === ',') { parts.push([]); continue; }
      parts[parts.length - 1]!.push(x);
    }
    const end = toks[e]?.end ?? src.length;
    const arg = (p: Tok[]): PyArg => ({ text: src.slice(p[0]!.start, p[p.length - 1]!.end), start: p[0]!.start, end: p[p.length - 1]!.end, str: constant(p) });
    const args: PyArg[] = [], kwargs: Record<string, PyArg> = {};
    for (const p of parts) {
      if (!p.length) continue;
      if (p[0]!.t === 'name' && p[1]?.v === '=' && p[2]?.v !== '=' && p.length > 2) kwargs[p[0]!.v] = arg(p.slice(2));
      else args.push(arg(p));
    }
    calls.push({ callee, line: toks[k]!.line, start: t.start, end, args, kwargs });
  }
  return { calls: calls.sort((a, b) => a.start - b.start), imports };
}
