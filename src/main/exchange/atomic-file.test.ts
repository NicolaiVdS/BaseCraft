import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportTargetProblem, viaTemp } from './atomic-file';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcaf-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it('the temporary file is in the same folder and never has the name `<file>.bc-tmp` a user could have given a file of their own', async () => {
  const target = path.join(dir, 'o.csv');
  const theirs = `${target}.bc-tmp`;
  fs.writeFileSync(theirs, 'mine');
  let seen = '';
  await viaTemp(target, async (tmp) => { seen = tmp; fs.writeFileSync(tmp, 'new'); });
  expect(path.dirname(seen)).toBe(dir);
  expect(seen).not.toBe(theirs);
  expect(fs.readFileSync(target, 'utf8')).toBe('new');
  expect(fs.readFileSync(theirs, 'utf8')).toBe('mine');
  // a failure removes ours, never theirs
  await expect(viaTemp(target, async (tmp) => { fs.writeFileSync(tmp, 'half'); throw new Error('boom'); })).rejects.toThrow('boom');
  expect(fs.readdirSync(dir).sort()).toEqual(['o.csv', 'o.csv.bc-tmp']);
  expect(fs.readFileSync(theirs, 'utf8')).toBe('mine');
});

it('two exports to the same file at once do not share a temporary file', async () => {
  const target = path.join(dir, 'o.csv');
  const names: string[] = [];
  await Promise.all([1, 2].map((n) => viaTemp(target, async (tmp) => { names.push(tmp); fs.writeFileSync(tmp, String(n)); })));
  expect(new Set(names).size).toBe(2);
});

it('a rename that fails is bc:writeFailed and the temporary file goes', async () => {
  const target = path.join(dir, 'd');
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, 'x'), '1'); // a non-empty folder cannot be replaced by a file
  await expect(viaTemp(target, async (tmp) => { fs.writeFileSync(tmp, 'z'); })).rejects.toThrow('bc:writeFailed');
  expect(fs.readdirSync(dir)).toEqual(['d']);
});

it.runIf(process.platform === 'win32')('a name with a colon (or another character a file name cannot hold) is refused with a message, not turned into an empty file', () => {
  expect(exportTargetProblem(path.join(dir, 'a:b.csv'))).toBe('bc:invalidFileName');
  expect(exportTargetProblem(path.join(dir, 'a?b.csv'))).toBe('bc:invalidFileName');
  expect(exportTargetProblem(path.join(dir, 'a.csv'))).toBeNull();
  expect(exportTargetProblem('C:\\Users\\x\\a.csv')).toBeNull(); // the drive letter is not part of the name
});

it.runIf(process.platform === 'win32')('Windows reserved names (CON, NUL, COM1...), with or without an extension, are refused like the other invalid names', () => {
  for (const n of ['CON', 'nul.csv', 'Prn.txt', 'AUX', 'com1.xlsx', 'LPT9', 'con.tar.gz', 'CON .csv']) expect(exportTargetProblem(path.join(dir, n)), n).toBe('bc:invalidFileName');
  for (const n of ['console.csv', 'com10.csv', 'nully.csv', 'aux1.csv', 'com.csv']) expect(exportTargetProblem(path.join(dir, n)), n).toBeNull();
});
