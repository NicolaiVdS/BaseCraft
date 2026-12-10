// 40 macros run in Microsoft Access (hidden, DoCmd.RunMacro) and here: the TempVars at the end are the same, error numbers included.
// The macros are Access's own text format, converted by the import (so it is tested too); the expected values are what Access gave
// (tests/fixtures/macros/parity-40.json, measured 2026-12-08). A case Access ended with an error (StopAllMacros, a Fail mode) ends here too.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertAccessMacro, type AccessMacroRow } from '../../shared/access-macro';
import type { Value } from '../../shared/expr/ast';
import { toText, infoOf } from '../../shared/expr/library';
import type { MacroDef } from '../../shared/macro/model';
import { runMacro, type MacroHost } from './engine';

interface Case { id: number; note: string; macros: Record<string, AccessMacroRow[]>; runFailed: boolean; tempvars: Record<string, string | null> }
const { cases } = JSON.parse(readFileSync(join(__dirname, '../../../tests/fixtures/macros/parity-40.json'), 'utf8')) as { cases: Case[] };

/** A TempVar as Access's text of it (a Boolean is -1 or 0, a Null nothing). */
const shown = (v: Value): string => (v === null ? '' : v.t === 'bool' ? (v.v ? '-1' : '0') : toText(v, infoOf('en-US')));

// Differences that are on purpose, each said here:
//  12  RepeatCount « abc » is no number: the import keeps the action as a comment (nothing lost, nothing guessed); the engine's own reading of it is tested on the definition.
//  18  Access raises « the action was canceled » to the VBA caller of RunMacro when StopAllMacros ends the run (from the interface it is a plain stop).
//  24  an unknown function: BaseCraft refuses the macro when it is saved or run (badDefinition); Access fails only when the action runs (2766).
const NOT_COMPARABLE = new Set([24]);

describe('the macros Access and BaseCraft run the same way (parity-40)', () => {
  it.each(cases.filter((c) => !NOT_COMPARABLE.has(c.id)).map((c) => [c.id, c.note, c] as const))('%s: %s', async (_id, _note, c) => {
    const defs: Record<string, MacroDef> = {};
    for (const [name, rows] of Object.entries(c.macros)) {
      const r = convertAccessMacro(rows);
      if (c.id === 12) r.def.items = r.def.items.map((i) => (i.k === 'comment' && i.text.startsWith('RunMacro') ? { k: 'action' as const, action: 'RunMacro', args: { MacroName: 'Count', RepeatCount: 'abc' } } : i));
      else expect(r.notes, `${name} converts without a comment`).toEqual([]);
      defs[name] = r.def;
    }
    const tempVars = new Map<string, Value>();
    const host: MacroHost = {
      load: async (n) => defs[n] ?? Promise.reject(new Error('bc:notFound')),
      contentEnabled: () => true,
      perform: async (call) => { if (call.action === 'OpenForm') throw new Error(`bc:notFound||${call.args.FormName}`); },
      tempVars, locale: 'en-US', lang: 'en', now: () => new Date(Date.UTC(2026, 11, 8)),
    };
    const outcome = await runMacro('M', host);
    expect(outcome.ok, 'ended as Access ended').toBe(c.id === 18 ? true : !c.runFailed);
    const got = Object.fromEntries([...tempVars].map(([k, v]) => [k.toLowerCase(), shown(v)]));
    const want = Object.fromEntries(Object.entries(c.tempvars).map(([k, v]) => [k.toLowerCase(), v ?? '']));
    expect(got).toEqual(want);
  });
});
