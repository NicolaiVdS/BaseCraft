// The write's clock cuts a statement that the write runs on another connection (a linked BaseCraft file's).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBaseFile, openBaseFile } from './file-format';
import { endDeadline, startDeadline } from './deadline';
import { MacroRunaway, RUNAWAY } from '../../shared/macro/data-macro';

describe('the write clock', () => {
  it('cuts a slow statement on a second connection, and leaves it alone once the write ended', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-clock-'));
    const [a, b] = ['a', 'b'].map((n) => { const p = path.join(dir, `${n}.basecraft`); createBaseFile(p, '0.0.0'); return openBaseFile(p, 'write', '0.0.0').db; });
    b!.exec('CREATE TABLE J (Id INTEGER PRIMARY KEY)'); b!.exec('BEGIN');
    const ins = b!.prepare('INSERT INTO J DEFAULT VALUES'); for (let i = 0; i < 3000; i++) ins.run(); b!.exec('COMMIT');
    const slow = () => b!.prepare('SELECT count(*) FROM J x, J y WHERE bc_tick(x.Id) AND x.Id + y.Id < 0').get();
    const was = RUNAWAY.ms; RUNAWAY.ms = 50;
    try {
      expect(startDeadline(a!)).toBe(true);
      expect(slow).toThrow(MacroRunaway);
      endDeadline(a!);
      RUNAWAY.ms = was;
      expect(() => b!.prepare('SELECT count(*) FROM J x WHERE bc_tick(x.Id)').get()).not.toThrow();
    } finally { RUNAWAY.ms = was; endDeadline(a!); a!.close(); b!.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('overlapping writes', () => {
  it('one write ending leaves the clock of the other: a statement on a third connection is still cut by it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-clock2-'));
    const [a, b, c] = ['a', 'b', 'c'].map((n) => { const p = path.join(dir, `${n}.basecraft`); createBaseFile(p, '0.0.0'); return openBaseFile(p, 'write', '0.0.0').db; });
    c!.exec('CREATE TABLE J (Id INTEGER PRIMARY KEY)'); c!.exec('BEGIN');
    const ins = c!.prepare('INSERT INTO J DEFAULT VALUES'); for (let i = 0; i < 3000; i++) ins.run(); c!.exec('COMMIT');
    const slow = () => c!.prepare('SELECT count(*) FROM J x, J y WHERE bc_tick(x.Id) AND x.Id + y.Id < 0').get();
    const was = RUNAWAY.ms;
    try {
      RUNAWAY.ms = 60_000;
      expect(startDeadline(a!)).toBe(true);   // write A, long
      RUNAWAY.ms = 50;
      expect(startDeadline(b!)).toBe(true);   // write B, short
      endDeadline(b!);                        // B ends first: A's clock must stay
      RUNAWAY.ms = 1;
      expect(() => c!.prepare('SELECT count(*) FROM J x WHERE bc_tick(x.Id)').get()).not.toThrow();   // A is not spent
      endDeadline(a!);
      // a write whose clock is spent still cuts, whichever other write ended
      RUNAWAY.ms = 50;
      expect(startDeadline(a!)).toBe(true);
      expect(startDeadline(b!)).toBe(true);
      endDeadline(a!);
      expect(slow).toThrow(MacroRunaway);     // B's clock, which A's end did not clear
    } finally { RUNAWAY.ms = was; endDeadline(a!); endDeadline(b!); for (const d of [a!, b!, c!]) d.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
