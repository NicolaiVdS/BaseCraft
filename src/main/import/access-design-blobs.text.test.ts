// Research harness (docs/analyse-access/form-blobs.md), skipped unless BLOB_TEXT_CORPUS names a folder of corpora laid out as
// for access-design-blobs.corpus.test.ts, whose `export/` texts were written by SaveAsText IN THE DATABASE ITSELF
// (docs/analyse-access/tools/form-blobs/loading-direct.ps1), not through the export script's scratch database.
// The strictest check of the reader: for every form and report, the text made from the blob against Access's own text, line by
// line: same objects in the same order, and in each object the same properties, in the same order, with the same values.
// Writes <id>.text.txt (in BLOB_CORPUS_OUT, else beside the corpus): counts by kind of difference and by property name; values
// are never written, examples only with BLOB_CORPUS_EXAMPLES=1 on a corpus without a PRIVATE file.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import MDBReader from 'mdb-reader';
import { describe, expect, it } from 'vitest';
import type { ExportManifest } from '../../shared/access-export';
import { readDesignBlobs } from './access-design-blobs';

const ROOT = process.env.BLOB_TEXT_CORPUS ?? '';
const ONLY = (process.env.BLOB_CORPUS_ONLY ?? '').split(',').filter(Boolean);
const OUT = process.env.BLOB_CORPUS_OUT ?? '';

interface Entry { name: string; value: string }
interface Node { type: string; props: Entry[]; kids: Node[] }

/** The decoded text of a quoted value that starts on `first` and may go on over the next lines (each one quoted). */
function quoted(first: string, lines: string[], at: { i: number }): string {
  const one = (s: string): string => {
    let out = '';
    for (let i = 1; i < s.length; i++) {
      const c = s[i]!;
      if (c === '"') break;
      if (c === '\\') {
        const oct = /^[0-7]{3}/.exec(s.slice(i + 1, i + 4));
        if (oct) { out += String.fromCharCode(parseInt(oct[0], 8)); i += 3; continue; }
        if (s[i + 1] === '"' || s[i + 1] === '\\') { out += s[++i]; continue; }
      }
      out += c;
    }
    return out;
  };
  let s = one(first);
  while (at.i < lines.length && lines[at.i]!.startsWith('"')) s += one(lines[at.i++]!);
  return s;
}

/** One value, in a form that does not depend on how the text is cut into lines. `at.i`: the line after the property's first. */
function value(rest: string, lines: string[], at: { i: number }): string {
  if (rest.startsWith('"')) return `str:${quoted(rest, lines, at)}`;
  if (rest !== 'Begin') return `raw:${rest}`;
  const inner: string[] = [];
  for (let depth = 1; at.i < lines.length; at.i++) {
    const l = lines[at.i]!;
    if (l === 'End' && --depth === 0) { at.i++; break; }
    if (l === 'Begin' || /^[^=\s]+\s*=\s*Begin$/.test(l)) depth++;
    inner.push(l);
  }
  if (inner.every((l) => /^0x[0-9a-fA-F]* ?,?$/.test(l))) return `hex:${inner.map((l) => l.replace(/^0x| ?,$/g, '')).join('').toLowerCase()}`;
  // a block of lines (an embedded macro): each property line normalized the same way
  const out: string[] = [];
  const sub = { i: 0 };
  while (sub.i < inner.length) {
    const l = inner[sub.i++]!;
    const m = /^([^=\s]+)\s*=\s*(.*)$/s.exec(l);
    out.push(m && m[2] !== 'Begin' ? `${m[1]}=${value(m[2]!, inner, sub)}` : l);
  }
  return `block:${out.join('\n')}`;
}

/** The objects of a SaveAsText text, with their properties in order. */
function parse(text: string): { root: Node | null; code: string } {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim());
  const stack: Node[] = [];
  let root: Node | null = null;
  const at = { i: 0 };
  while (at.i < lines.length) {
    const l = lines[at.i++]!;
    if (l === '') continue;
    if (root && !stack.length && (l === 'CodeBehindForm' || l === 'CodeBehindReport')) return { root, code: lines.slice(at.i).join('\n').replace(/\n+$/, '') };
    if (l === 'End') { stack.pop(); continue; }
    if (l === 'Begin') { const top = stack[stack.length - 1]; if (top) stack.push(top); continue; } // the wrapper of an object's children
    const b = /^Begin\s+(\S.*)$/.exec(l);
    if (b) {
      const node: Node = { type: b[1]!, props: [], kids: [] };
      const top = stack[stack.length - 1];
      if (top) top.kids.push(node); else if (!root) root = node;
      stack.push(node);
      continue;
    }
    const p = /^([^=\s]+)\s*=\s*(.*)$/s.exec(l);
    if (!p) continue;
    const v = value(p[2]!, lines, at);
    const top = stack[stack.length - 1];
    if (top) top.props.push({ name: p[1]!, value: v });
  }
  return { root, code: '' };
}

describe.skipIf(!ROOT)('blob text against SaveAsText in place, line by line (research corpora)', () => {
  const ids = ROOT ? readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(ROOT, e.name, 'export', 'manifest.json')) && (!ONLY.length || ONLY.includes(e.name))).map((e) => e.name) : [];
  it.each(ids)('%s', (id) => {
    const dir = join(ROOT, id);
    const isPrivate = existsSync(join(dir, 'PRIVATE'));
    const show = !isPrivate && !!process.env.BLOB_CORPUS_EXAMPLES;
    const base = ['base.accdb', 'base.mdb'].map((f) => join(dir, f)).find(existsSync)!;
    const manifest = JSON.parse(readFileSync(join(dir, 'export', 'manifest.json'), 'utf8').replace(/^﻿/, '')) as ExportManifest;
    const blobs = readDesignBlobs(new MDBReader(readFileSync(base)));
    const counts = new Map<string, number>(), examples = new Map<string, string>();
    const bump = (k: string, ex?: string): void => { counts.set(k, (counts.get(k) ?? 0) + 1); if (show && ex !== undefined && !examples.has(k)) examples.set(k, ex.slice(0, 160)); };
    let designs = 0, sameDesigns = 0, objects = 0, sameObjects = 0, lines = 0, sameLines = 0, unread = 0, codeSame = 0, codeTotal = 0;
    for (const o of manifest.objects) {
      if (o.type !== 'form' && o.type !== 'report') continue;
      designs++;
      const mine = blobs.find((d) => d.kind === o.type && d.name === o.name)?.text ?? null;
      if (mine === null) { unread++; continue; }
      const a = parse(mine), b = parse(readFileSync(join(dir, 'export', o.file), 'utf8'));
      let clean = true;
      const walk = (x: Node, y: Node, path: string): void => {
        objects++;
        let same = x.type === y.type;
        if (!same) bump(`object type: ${x.type} / ${y.type}`);
        // properties: the same list, in the same order
        const n = Math.max(x.props.length, y.props.length);
        const identical = x.props.length === y.props.length && x.props.every((p, i) => p.name === y.props[i]!.name && p.value === y.props[i]!.value);
        lines += y.props.length;
        if (identical) sameLines += y.props.length;
        else {
          same = false;
          const left = [...y.props];
          for (const p of x.props) {
            const i = left.findIndex((q) => q.name === p.name);
            if (i < 0) { bump(`blob only: ${p.name}`, `${path}: ${p.value}`); continue; }
            if (left[i]!.value === p.value) sameLines++; else bump(`value: ${p.name}`, `${path}: blob ${p.value.slice(0, 60)} | access ${left[i]!.value.slice(0, 60)}`);
            left.splice(i, 1);
          }
          for (const q of left) bump(`access only: ${q.name}`, `${path}: ${q.value}`);
          if (x.props.length === y.props.length && n > 0 && x.props.map((p) => p.name).sort().join() === y.props.map((p) => p.name).sort().join() && x.props.some((p, i) => p.name !== y.props[i]!.name)) bump('same properties, another order', path);
        }
        if (x.kids.length !== y.kids.length) { same = false; bump(`children: ${x.kids.length} / ${y.kids.length} in ${y.type}`, path); }
        if (same) sameObjects++; else clean = false;
        for (let i = 0; i < Math.min(x.kids.length, y.kids.length); i++) walk(x.kids[i]!, y.kids[i]!, `${path}>${y.kids[i]!.type}`);
      };
      if (!a.root || !b.root) { bump('no root'); continue; }
      walk(a.root, b.root, show ? o.name : '');
      if (b.code !== '') { codeTotal++; if (a.code === b.code) codeSame++; else clean = false; } else if (a.code !== '') { clean = false; bump('code-behind the access text does not have'); }
      if (clean) sameDesigns++;
    }
    const report = [
      `designs ${designs}: identical text ${sameDesigns}, blob not read ${unread}`,
      `objects ${objects}: identical ${sameObjects}; property lines of Access ${lines}: identical ${sameLines}; code-behind ${codeSame} of ${codeTotal}`,
      '', 'DIFFERENCES',
      ...[...counts].sort((x, y) => y[1] - x[1]).map(([k, n]) => `  ${n}  ${k}${examples.has(k) ? `   e.g. ${examples.get(k)}` : ''}`),
    ];
    writeFileSync(OUT ? join(OUT, `${id}.text.txt`) : join(dir, 'text.txt'), report.join('\n') + '\n');
    expect(designs).toBeGreaterThan(0);
  }, 1_200_000);
});
