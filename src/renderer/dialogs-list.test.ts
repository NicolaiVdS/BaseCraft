// A new dialog must be in the layout spec's list (tests/e2e/dialogs-list.ts: the steps that open it, or the reason it needs none).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GROUPS, OTHER_FILES } from '../../tests/e2e/dialogs-list';

const root = join(__dirname);
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !/\.test\./.test(n) ? [p] : [];
});
const dialogs = files(root).filter((p) => /modal-buttons|\.custom[<(]/.test(readFileSync(p, 'utf8'))).map((p) => relative(root, p).split(sep).join('/'));

describe('dialogs of the layout spec', () => {
  const listed = new Set([...GROUPS.flatMap((g) => g.steps.flatMap((s) => s.files)), ...Object.keys(OTHER_FILES)]);
  it('every file that opens a dialog is in tests/e2e/dialogs-list.ts', () => {
    expect(dialogs.filter((f) => !listed.has(f))).toEqual([]);
  });
  it('every listed file exists and still opens a dialog', () => {
    expect([...listed].filter((f) => !dialogs.includes(f))).toEqual([]);
  });
  it('a step has an id of its own', () => {
    const ids = GROUPS.flatMap((g) => g.steps.map((s) => s.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
