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
/** The helper's wire form: one character per byte (U+0000–U+00FF). */
export const toWire = (b: Buffer): string => b.toString('latin1');
export const fromWire = (s: string): Buffer => Buffer.from(s, 'latin1');
