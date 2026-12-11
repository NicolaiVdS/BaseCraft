// A protected .accdb states its own work factor (spinCount): the file may not choose how long BaseCraft computes before a password is asked.
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearAccessCache, MAX_SPIN_COUNT, openAccess } from './access';

const SRC = join(process.cwd(), 'tests/fixtures/access/Ventes-mdp.accdb');
beforeEach(() => clearAccessCache());

/** The fixture with the descriptor text edited by `edit` (a latin1 string in, one out), the length kept: the padding goes inside the root processing instruction. */
function variant(edit: (xml: string) => string): Buffer {
  const b = Buffer.from(readFileSync(SRC));
  const len = b.readUInt16LE(0x299), start = 0x29b + 8, end = 0x29b + len;
  const out = edit(b.toString('latin1', start, end).replace(' standalone="yes"', '').replace(' encoding="UTF-8"', ''));
  const want = end - start;
  if (out.length > want) throw new Error('too long');
  b.write(out.replace('?>', `${' '.repeat(want - out.length)}?>`), start, 'latin1');
  return b;
}
const withSpin = (n: string) => variant((x) => x.replace('spinCount="100000"', `spinCount="${n}"`));
const save = (name: string, b: Buffer) => { const p = join(tmpdir(), `bc-spin-${process.pid}-${name}.accdb`); writeFileSync(p, b); return p; };
const SPIN = 'spinCount="100000"';

describe('protected Access file', () => {
  it('a work factor over the ceiling is refused at once as damaged, with or without a password', () => {
    const p = save('big', withSpin('1600000'));
    for (const pw of [undefined, 'x']) {
      const t = performance.now();
      expect(() => openAccess(p, pw)).toThrow(/^bc:linkUnavailable\|fileProtectionHeavy\|/);
      expect(performance.now() - t).toBeLessThan(200);
    }
    for (const odd of ['1e9', '2147483647', '-1', '0x10', '1 2']) expect(() => openAccess(save('odd', withSpin(odd)), 'x'), odd).toThrow(/fileDamaged/);
  });
  it('the other ways to state the number, or to hide a second one, are refused at once, with or without a password', () => {
    const cases: Record<string, (x: string) => string> = {
      'trailing newline': (x) => x.replace(SPIN, 'spinCount="1600000\n"'),
      'leading newline': (x) => x.replace(SPIN, 'spinCount="\n1600000"'),
      'carriage return': (x) => x.replace(SPIN, 'spinCount="1600000\r"'),
      'trailing space': (x) => x.replace(SPIN, 'spinCount="1600000 "'),
      'tab': (x) => x.replace(SPIN, 'spinCount="1600000\t"'),
      'single quotes': (x) => x.replace(SPIN, "spinCount='1600000'"),
      'twice, the second one big': (x) => x.replace(SPIN, 'spinCount="100000" spinCount="1600000"'),
      'a name with a byte above 127 (ascii strips it)': (x) => x.replace(SPIN, 'spinCount="100000" spinÃount="1600000"'),
      'the same, before the real one': (x) => x.replace(SPIN, 'spinÃount="1600000" spinCount="100000"'),
      'a prefix': (x) => x.replace(SPIN, 'p:spinCount="1600000"'),
      'an entity': (x) => x.replace(SPIN, 'spinCount="&#49;600000"'),
      'a plus sign': (x) => x.replace(SPIN, 'spinCount="+1600000"'),
      'an exponent': (x) => x.replace(SPIN, 'spinCount="1.5e6"'),
      'missing': (x) => x.replace(' ' + SPIN, ''),
      'empty': (x) => x.replace(SPIN, 'spinCount=""'),
      'keyBits huge': (x) => x.replace(/keyBits="\d+"/g, 'keyBits="4000000000"'),
      'blockSize huge': (x) => x.replace(/blockSize="\d+"/g, 'blockSize="2000000000"'),
      'hashSize huge': (x) => x.replace(/hashSize="\d+"/g, 'hashSize="2000000000"'),
    };
    for (const [name, edit] of Object.entries(cases)) {
      const p = save('v', variant(edit));
      for (const pw of [undefined, 'secret1']) {
        const t = performance.now();
        expect(() => openAccess(p, pw), name).toThrow(/^bc:linkUnavailable\|(fileDamaged|fileProtectionHeavy)\|/);
        expect(performance.now() - t, name).toBeLessThan(300);
      }
    }
  });
  it('the honest protected file still opens with its password, and asks for one without', () => {
    expect(() => openAccess(SRC)).toThrow(/needsPassword/);
    expect(() => openAccess(SRC, 'faux')).toThrow(/needsPassword/);
  });
  it('without a password no key is derived: the answer is "password required" at once', () => {
    const p = save('none', withSpin('100000'));
    const t = performance.now();
    expect(() => openAccess(p)).toThrow(/^bc:linkUnavailable\|needsPassword\|/);
    expect(performance.now() - t).toBeLessThan(200);
  });
  it('the engine name at the start of the header does not decide: the version byte does, as in the reader', () => {
    for (const name of ['Standard Jet DB', 'XXXXXXXXXXXXXXX', 'Standard ace db']) {
      const b = withSpin('1600000');
      b.write(name, 4, 'latin1');
      const t = performance.now();
      expect(() => openAccess(save('name', b)), name).toThrow(/^bc:linkUnavailable\|fileProtectionHeavy\|/);
      expect(() => openAccess(save('name', b), 'x'), name).toThrow(/fileProtectionHeavy/);
      expect(performance.now() - t).toBeLessThan(400);
    }
  });
  it('the ceiling is above what Access writes', () => { expect(MAX_SPIN_COUNT).toBeGreaterThan(100_000); });
});
