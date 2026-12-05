// Research harness (docs/analyse-access/form-blobs.md), skipped unless BLOB_CORPUS names a folder of corpora:
//   <id>/base.accdb or <id>/base.mdb   an Access file
//   <id>/export/                       the folder resources/access-export.ps1 wrote for that file (on a PC with Access)
//   <id>/PRIVATE                       (optional, empty) a private file: only counts are ever written for it, never a name or a value
// For every form and report, the text made from the blob and the text Access wrote both go through the import's converter and the
// results are compared; standalone macros and modules are compared as texts. Writes <id>/compare.txt and prints the counts.
// BLOB_CORPUS_ONLY=<id>[,<id>] limits the run; BLOB_CORPUS_EXAMPLES=1 adds one example per difference (public corpora only);
// BLOB_CORPUS_OUT=<folder> writes <folder>/<id>.compare.txt instead (several runs at once do not overwrite each other).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import MDBReader from 'mdb-reader';
import { describe, expect, it } from 'vitest';
import { convertAccessDesign } from '../../shared/access-design';
import { parseAccessMacro } from '../../shared/access-macro';
import type { ExportManifest } from '../../shared/access-export';
import { readDesignBlobs } from './access-design-blobs';
import { readMacroBlobs } from './access-macro-blobs';
import { readVbaStorage } from './access-vba-storage';

const ROOT = process.env.BLOB_CORPUS ?? '';
const ONLY = (process.env.BLOB_CORPUS_ONLY ?? '').split(',').filter(Boolean);
const OUT = process.env.BLOB_CORPUS_OUT ?? '';
const NEAR = 9; // twips: Access snaps positions to the pixels of the PC that exports (one pixel at 175 % is 8.57 twips)

const readText = (file: string): string => readFileSync(file, 'utf8').replace(/^﻿/, '');
const eol = (s: string): string => s.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
const named = (v: unknown[]): v is { name: string }[] => v.length > 0 && v.every((e) => typeof e === 'object' && e !== null && typeof (e as { name?: unknown }).name === 'string');

/** Counts, by generalized path, the leaves that differ between what the blob gave (`a`) and what Access's text gave (`b`). */
function diff(a: unknown, b: unknown, path: string, out: Map<string, number>, examples: Map<string, string> | null): void {
  if (JSON.stringify(a) === JSON.stringify(b)) return;
  const both = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (named(a) && named(b)) { // controls, sections: paired by name, not by place
      const names = [...new Set([...a.map((e) => e.name), ...b.map((e) => e.name)])];
      for (const n of names) diff(a.find((e) => e.name === n), b.find((e) => e.name === n), `${path}.#`, out, examples);
      if (JSON.stringify(a.map((e) => e.name)) !== JSON.stringify(b.map((e) => e.name)) && a.length === b.length && names.length === a.length) out.set(`${path} (same members, another order)`, (out.get(`${path} (same members, another order)`) ?? 0) + 1);
      return;
    }
    for (let i = 0; i < Math.max(a.length, b.length); i++) diff(a[i], b[i], `${path}.#`, out, examples);
    return;
  }
  if (both(a) && both(b) && !Array.isArray(a) && !Array.isArray(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], `${path}.${k}`, out, examples);
    return;
  }
  const key = a === undefined ? `${path} (missing from blobs)` : b === undefined ? `${path} (missing from access)`
    : typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= NEAR ? `${path} (≤ ${NEAR} apart)` : path;
  out.set(key, (out.get(key) ?? 0) + 1);
  if (examples && !examples.has(key)) examples.set(key, `blobs ${JSON.stringify(a)?.slice(0, 70)} | access ${JSON.stringify(b)?.slice(0, 70)}`);
}

const tally = (items: string[]): Record<string, number> => { const m: Record<string, number> = {}; for (const i of items) m[i] = (m[i] ?? 0) + 1; return m; };

function compareCorpus(dir: string): { summary: string[]; report: string[] } {
  const isPrivate = existsSync(join(dir, 'PRIVATE'));
  const examples = !isPrivate && process.env.BLOB_CORPUS_EXAMPLES ? new Map<string, string>() : null;
  const base = ['base.accdb', 'base.mdb'].map((f) => join(dir, f)).find(existsSync);
  if (!base) throw new Error('no base file');
  const manifest = JSON.parse(readText(join(dir, 'export', 'manifest.json'))) as ExportManifest;
  const r = new MDBReader(readFileSync(base));
  const summary: string[] = [], report: string[] = [];

  // forms and reports
  const blobs = readDesignBlobs(r);
  const out = new Map<string, number>();
  let total = 0, missing = 0, unread = 0, failed = 0, same = 0, near = 0, codeTotal = 0, codeSame = 0, macros = 0, macrosAccess = 0, layouts = 0, layoutsAccess = 0;
  const notes: string[] = [], notesAccess: string[] = [];
  for (const o of manifest.objects) {
    if (o.type !== 'form' && o.type !== 'report') continue;
    total++;
    const mine = blobs.find((d) => d.kind === o.type && d.name === o.name);
    if (!mine) { missing++; continue; }
    if (mine.text === null) { unread++; continue; }
    const theirs = readText(join(dir, 'export', o.file));
    let a, b;
    try { a = convertAccessDesign(mine.text, o.type); b = convertAccessDesign(theirs, o.type); } catch { failed++; continue; }
    const before = new Map(out);
    diff(a.doc, b.doc, '', out, examples);
    const changed = [...out].filter(([k, n]) => n !== (before.get(k) ?? 0)).map(([k]) => k);
    if (!changed.length) same++; else if (changed.every((k) => k.endsWith(' apart)'))) near++;
    if (b.code !== null) { codeTotal++; if (a.code !== null && eol(a.code) === eol(b.code)) codeSame++; }
    macros += (mine.text.match(/EmMacro = Begin/g) ?? []).length;
    macrosAccess += (theirs.match(/EmMacro = Begin/g) ?? []).length;
    notes.push(...a.notes.map((n) => n.code + ('reason' in n && n.reason ? `:${n.reason}` : '')));
    notesAccess.push(...b.notes.map((n) => n.code + ('reason' in n && n.reason ? `:${n.reason}` : '')));
    layouts += a.layouts.carried; layoutsAccess += b.layouts.carried;
    if (a.recordSource !== b.recordSource) out.set('recordSource', (out.get('recordSource') ?? 0) + 1);
    if (JSON.stringify(a.layouts) !== JSON.stringify(b.layouts)) out.set(`layouts carried/left`, (out.get('layouts carried/left') ?? 0) + 1);
    for (const k of new Set([...a.ignored.keys(), ...b.ignored.keys()])) {
      if ((a.ignored.get(k) ?? 0) !== (b.ignored.get(k) ?? 0)) out.set(`ignored ${k}`, (out.get(`ignored ${k}`) ?? 0) + 1);
    }
  }
  summary.push(`designs ${total}: same ${same}, same within ${NEAR} twips ${near}, different ${total - same - near - missing - unread - failed}, blob missing ${missing}, blob not read ${unread}, conversion failed ${failed}`);
  summary.push(`code-behind: ${codeSame} of ${codeTotal} identical; embedded macros written: ${macros} (Access: ${macrosAccess}); layouts carried: ${layouts} (Access: ${layoutsAccess})`);
  report.push('DIFFERENCES (definition leaves, by path)');
  for (const [k, n] of [...out].sort((x, y) => y[1] - x[1])) report.push(`  ${n}  ${k}${examples?.has(k) ? `   e.g. ${examples.get(k)}` : ''}`);
  const na = tally(notes), nb = tally(notesAccess);
  report.push('NOTES (code: blobs / access)');
  for (const k of [...new Set([...Object.keys(na), ...Object.keys(nb)])].sort()) if (na[k] !== nb[k]) report.push(`  ${k.replace(/:.*$/, isPrivate ? '' : '$&')}: ${na[k] ?? 0} / ${nb[k] ?? 0}`);

  // standalone macros
  const macroBlobs = readMacroBlobs(r);
  let mTotal = 0, mSame = 0;
  for (const o of manifest.objects) {
    if (o.type !== 'macro') continue;
    mTotal++;
    const mine = macroBlobs.find((m) => m.name === o.name);
    if (mine?.text && JSON.stringify(parseAccessMacro(mine.text)) === JSON.stringify(parseAccessMacro(readText(join(dir, 'export', o.file))))) mSame++;
  }
  // modules
  const vba = readVbaStorage(r);
  let vTotal = 0, vSame = 0;
  for (const o of manifest.objects) {
    if (o.type !== 'module') continue;
    vTotal++;
    const mine = vba.modules.find((m) => m.name === o.name);
    if (mine?.text && eol(mine.text) === eol(readText(join(dir, 'export', o.file)))) vSame++;
  }
  summary.push(`standalone macros: ${mSame} of ${mTotal} identical rows; modules: ${vSame} of ${vTotal} identical`);
  return { summary, report };
}

describe.skipIf(!ROOT)('blobs against the Access export (research corpora)', () => {
  const ids = ROOT ? readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(ROOT, e.name, 'export', 'manifest.json')) && (!ONLY.length || ONLY.includes(e.name))).map((e) => e.name) : [];
  it.each(ids)('%s', (id) => {
    const { summary, report } = compareCorpus(join(ROOT, id));
    writeFileSync(OUT ? join(OUT, `${id}.compare.txt`) : join(ROOT, id, 'compare.txt'), [...summary, '', ...report].join('\n') + '\n');
    console.log(`[${id}]\n  ${summary.join('\n  ')}`);
    expect(summary.length).toBeGreaterThan(0);
  }, 1_200_000);
});
