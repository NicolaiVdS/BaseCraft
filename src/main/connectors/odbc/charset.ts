// The ODBC helper moves bytes, never characters: a source's texts are decoded here (UTF-8 when the bytes are, else Windows-1252,
// as the isql reader does) and written in the source's own character set (the dialect's, or the source's `charset` prop).
import { odbcText } from '../../import/odbc';

export type Charset = 'utf-8' | 'windows-1252';
export const decodeText = odbcText;

const ansi = new TextDecoder('windows-1252');
const BYTE = new Map<string, number>(Array.from({ length: 256 }, (_, i) => [ansi.decode(Uint8Array.of(i)), i] as const));
/** `s` in `cs`; a character Windows-1252 lacks is `?` (as Access's ANSI driver sends it). */
export function encodeText(s: string, cs: Charset): Buffer {
  if (cs === 'utf-8') return Buffer.from(s, 'utf8');
  return Buffer.from([...s].map((c) => BYTE.get(c) ?? 0x3f));
}
/** Every character of `s` can be written in `cs` (Windows-1252 has 251 of them). */
export const encodable = (s: string, cs: Charset): boolean => cs === 'utf-8' || [...s].every((c) => BYTE.has(c));
/** `s` in capitals as a server's UCASE writes them: letter by letter, a letter whose capital is not one character of `cs` kept
 *  (ß, µ, ÿ…), so the length never changes. */
export const upper = (s: string, cs: Charset): string => [...s].map((c) => { const u = c.toUpperCase(); return u.length === 1 && encodable(u, cs) ? u : c; }).join('');
/** The helper's wire form: one character per byte (U+0000–U+00FF). */
export const toWire = (b: Buffer): string => b.toString('latin1');
export const fromWire = (s: string): Buffer => Buffer.from(s, 'latin1');
