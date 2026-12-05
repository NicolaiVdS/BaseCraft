// The structure read from the Access file alone (access-file-structure.ts) against the one Microsoft Access gave (the `structure.json` of
// resources/access-export.ps1), for the committed fixtures that have an export folder, and for the corpora named by STRUCTURE_CORPUS:
//   <id>/base.accdb or <id>/base.mdb   an Access file
//   <id>/export/structure.json         what the export script wrote for it (on a PC with Access)
// Each difference is one line; the two are equal when there is none. Skipped files (absent, as the untracked fixtures) are not run.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import MDBReader from 'mdb-reader';
import { describe, expect, it } from 'vitest';
import type { ExportTable } from '../../shared/access-export';
import { readFileStructure } from './access-file-structure';

const FIXTURES = join(__dirname, '../../../tests/fixtures/access');
const json = (file: string): ExportTable[] => (JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')) as { tables: ExportTable[] }).tables;
const rec = (o: unknown): string => JSON.stringify(o);

/** The lines where `got` (read from the file) is not what `want` (Access) gives. type, size and attributes are not read: BaseCraft takes them from the column. */
export function differences(got: ExportTable[], want: ExportTable[]): string[] {
  const out: string[] = [];
  const find = <T extends { name: string }>(l: T[], n: string): T | undefined => l.find((x) => x.name.toLowerCase() === n.toLowerCase());
  for (const w of want) {
    const g = find(got, w.name);
    if (!g) { out.push(`${w.name}: table not read`); continue; }
    for (const k of ['validationRule', 'validationText', 'description'] as const) if (g[k] !== w[k]) out.push(`${w.name}.${k}: ${rec(g[k])} != ${rec(w[k])}`);
    for (const wf of w.fields) {
      const gf = find(g.fields, wf.name);
      if (!gf) { out.push(`${w.name}.${wf.name}: field not read`); continue; }
      for (const k of ['required', 'allowZeroLength', 'defaultValue', 'validationRule', 'validationText'] as const) if (gf[k] !== wf[k]) out.push(`${w.name}.${wf.name}.${k}: ${rec(gf[k])} != ${rec(wf[k])}`);
      // Known: DAO makes up the properties of an attachment or multi-value field (type 101-109) from a hidden table; BaseCraft skips such fields.
      if (wf.type < 101) for (const p of new Set([...Object.keys(gf.props), ...Object.keys(wf.props)])) if (gf.props[p] !== wf.props[p]) out.push(`${w.name}.${wf.name}.props.${p}: ${rec(gf.props[p])} != ${rec(wf.props[p])}`);
    }
    // Known: the hidden VersionHistory_* column of an append-only memo is not in DAO's list.
    for (const gf of g.fields) if (!find(w.fields, gf.name) && !/^VersionHistory_/.test(gf.name)) out.push(`${w.name}.${gf.name}: field not in Access`);
    for (const wi of w.indexes) {
      const gi = find(g.indexes, wi.name);
      if (!gi) out.push(`${w.name} index ${wi.name}: not read`);
      else if (rec({ ...gi, name: 0 }) !== rec({ ...wi, name: 0 })) out.push(`${w.name} index ${wi.name}: ${rec(gi)} != ${rec(wi)}`);
    }
    for (const gi of g.indexes) if (!find(w.indexes, gi.name)) out.push(`${w.name} index ${gi.name}: not in Access`);
  }
  return out;
}

// The password of the fixtures kept under a password (tests/fixtures/access/expected.ts has it), tried for any id that says `mdp`.
const PASSWORD = 'Recette-C2!';

function compare(base: string, structure: string, id: string): string[] {
  const buf = readFileSync(base);
  const got = readFileStructure(new MDBReader(buf, /mdp/.test(id) ? { password: PASSWORD } : undefined), buf, /mdp/.test(id) ? PASSWORD : undefined);
  if (!got) return ['structure not read'];
  return differences(got, json(structure));
}

const cases: { id: string; base: string; structure: string }[] = [];
for (const f of existsSync(FIXTURES) ? readdirSync(FIXTURES) : []) {
  const m = /^(.*)\.export$/.exec(f);
  const base = m && ['.accdb', '.mdb'].map((e) => join(FIXTURES, m[1] + e)).find(existsSync);
  if (m && base) cases.push({ id: m[1]!, base, structure: join(FIXTURES, f, 'structure.json') });
}
// Committed oracles: the structure.json Access gave (script run hidden) for the tracked fixtures, so that CI compares them with no Access.
const ORACLES = join(FIXTURES, 'structure-oracles');
for (const f of existsSync(ORACLES) ? readdirSync(ORACLES) : []) {
  const name = f.replace(/\.structure\.json$/, '');
  cases.push({ id: name.replace(/\W/g, '-').toLowerCase(), base: join(FIXTURES, name), structure: join(ORACLES, f) });
}
const ROOT = process.env.STRUCTURE_CORPUS ?? '';
for (const id of ROOT && existsSync(ROOT) ? readdirSync(ROOT) : []) {
  const base = ['base.accdb', 'base.mdb'].map((e) => join(ROOT, id, e)).find(existsSync);
  if (base && existsSync(join(ROOT, id, 'export', 'structure.json'))) cases.push({ id, base, structure: join(ROOT, id, 'export', 'structure.json') });
}

describe('structure read from the file against Access', () => {
  it.skipIf(cases.length === 0)('has no difference', () => {
    const all = cases.flatMap((c) => compare(c.base, c.structure, c.id).map((d) => `${c.id}: ${d}`));
    expect(all).toEqual([]);
  });
});
