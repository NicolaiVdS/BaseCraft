// The conditional formatting rules of an Access control, as SaveAsText writes them: two binary properties, read here byte for byte.
// The layouts were measured against Access itself (rules made through FormatConditions.Add, read back, compared with the bytes):
//
//   ConditionalFormat14 (Access 2010 and later, every rule):
//     u16 version (1), u32 count, then per rule
//       u32 type, u32 operator, 4 bytes (enabled, bold, italic, underline), i32 fore colour, i32 back colour,
//       u32 n, n UTF-16 units (expression 1), u32 n, n UTF-16 units (expression 2), 17 bytes (data bar settings)
//
//   ConditionalFormat (every version, the first three rules only):
//     u32 version (1), u32 size of the whole, u32 count, three 28-byte slots
//       u32 type, u32 operator, u32 offset of expression 1, u32 offset of expression 2, the same 4 bytes, i32 fore, i32 back
//     then, from byte 96, the expressions: UTF-16, each ended by a zero, at their offsets (counted in UTF-16 units)
//
// Pure. A blob that is not read to its last byte gives null: nothing is guessed.

/** One rule as Access holds it. `type`: 0 field value, 1 expression, 2 field has focus, 3 data bar (measured with hidden Access: expression 1 and 2
 *  are the shortest and the longest bar's values, `fore` is the bar's colour, the 17 trailing bytes are u32 1, u32 Show Bar Only (255 or 0), u8 0,
 *  u32 shortest limit, u32 longest limit; limits 0 automatic, 1 number, 2 percent). `operator` (field value): 0 between,
 *  1 not between, 2 =, 3 <>, 4 >, 5 <, 6 >=, 7 <=. Colours are Access colours (red in the low byte; negative: a system colour). */
export interface AccessCondition { type: number; operator: number; a: string; b: string; enabled: boolean; bold: boolean; italic: boolean; underline: boolean; fore: number; back: number; bar?: { showOnly: boolean; shortLimit: number; longLimit: number } }

const MAX_RULES = 50;   // Access's own limit
const TRAILER = 17;

const text = (b: Uint8Array, at: number, units: number): string => {
  let s = '';
  for (let i = 0; i < units; i++) s += String.fromCharCode(b[at + 2 * i]! | (b[at + 2 * i + 1]! << 8));
  return s;
};
/** The fields both layouts share: type and operator at `at`, the flags and the colours at `look`. Null for a type or an operator Access does not have here (the old ConditionalFormat holds no data bar). */
function rule(v: DataView, at: number, look: number, a: string, b: string): AccessCondition | null {
  const type = v.getUint32(at, true), operator = v.getUint32(at + 4, true);
  if (type > 3 || operator > 7) return null;
  const flag = (i: number) => v.getUint8(look + i) !== 0;
  return { type, operator, a, b, enabled: flag(0), bold: flag(1), italic: flag(2), underline: flag(3), fore: v.getInt32(look + 4, true), back: v.getInt32(look + 8, true) };
}

/** The rules of a `ConditionalFormat14` property; null when it is not one, or holds what this reader does not know (a data bar). */
export function readConditions14(b: Uint8Array): AccessCondition[] | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 6 || v.getUint16(0, true) !== 1) return null;
  const count = v.getUint32(2, true);
  if (count > MAX_RULES) return null;
  const out: AccessCondition[] = [];
  let at = 6;
  for (let i = 0; i < count; i++) {
    const head = at;
    if (head + 24 > b.length) return null;
    at = head + 20;
    const exprs: string[] = [];
    for (let k = 0; k < 2; k++) {
      if (at + 4 > b.length) return null;
      const n = v.getUint32(at, true);
      if (n > (b.length - at - 4) / 2) return null;
      exprs.push(text(b, at + 4, n));
      at += 4 + 2 * n;
    }
    const r = rule(v, head, head + 8, exprs[0]!, exprs[1]!);
    if (!r || at + TRAILER > b.length) return null;
    if (r.type === 3) r.bar = { showOnly: v.getUint32(at + 4, true) !== 0, shortLimit: v.getUint32(at + 9, true), longLimit: v.getUint32(at + 13, true) };
    out.push(r);
    at += TRAILER;
  }
  return at === b.length ? out : null;
}

/** The rules of a `ConditionalFormat` property (three at most); null when it is not one. */
export function readConditions(b: Uint8Array): AccessCondition[] | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 96 || v.getUint32(0, true) !== 1 || v.getUint32(4, true) !== b.length) return null;
  const count = v.getUint32(8, true);
  if (count > 3) return null;
  const units = (b.length - 96) >> 1;
  /** The expression at `offset`: up to its zero; null when the offset is outside the texts or the zero is missing. */
  const expr = (offset: number): string | null => {
    for (let n = 0; offset + n < units; n++) if (v.getUint16(96 + 2 * (offset + n), true) === 0) return text(b, 96 + 2 * offset, n);
    return null;
  };
  const out: AccessCondition[] = [];
  for (let i = 0; i < count; i++) {
    const at = 12 + 28 * i;
    const a = expr(v.getUint32(at + 8, true)), bb = expr(v.getUint32(at + 12, true));
    const r = a === null || bb === null ? null : rule(v, at, at + 16, a, bb);
    if (!r || r.type === 3) return null;   // a data bar is only in ConditionalFormat14
    out.push(r);
  }
  return out;
}
