import { describe, expect, it } from 'vitest';
import { decodeText, encodeText, fromWire, toWire } from './charset';

describe('charset', () => {
  it('reads UTF-8 when the bytes are, Windows-1252 otherwise, one character per byte', () => {
    expect(decodeText(Buffer.from('Zoé'))).toBe('Zoé');
    expect(decodeText(Buffer.from([0x42, 0x75, 0x6c, 0x74, 0xe9]))).toBe('Bulté');
    expect(decodeText(Buffer.from([0x0f, 0x0a, 0xe5, 0x07]))).toBe('\x0f\nå\x07');
  });
  it('writes a source\'s character set; a character Windows-1252 lacks becomes ?, as Access sends it', () => {
    expect([...encodeText('Bulté €', 'windows-1252')]).toEqual([0x42, 0x75, 0x6c, 0x74, 0xe9, 0x20, 0x80]);
    expect(encodeText('a中', 'windows-1252').toString('latin1')).toBe('a?');
    expect(encodeText('Zoé', 'utf-8')).toEqual(Buffer.from('Zoé'));
    expect(decodeText(encodeText('\x0f\nå\x07', 'windows-1252'))).toBe('\x0f\nå\x07');
  });
  it('the wire form is one character per byte, both ways', () => {
    const b = Buffer.from([0, 10, 0x1f, 0xe5, 0xff]);
    expect(toWire(b)).toBe('\u0000\n\u001fåÿ');
    expect(fromWire(toWire(b))).toEqual(b);
  });
});
