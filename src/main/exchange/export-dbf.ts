// Export to a dBASE III file (.dbf, with a .dbt for the long texts), a small writer of our own.
// Limits, said to the user: field names are 10 characters (A-Z, 0-9, _; made unique with a number), at most 255 fields, a text
// field holds 254 characters (longer short texts are cut and counted), Windows-1252 only (what it cannot write becomes `?`, counted),
// a date has no time, a number is written with a point whatever the region, Null is an empty field. What a format limit changes is counted
// and told: names changed, times of day dropped, numbers rounded or left empty (Access itself cuts a double to 5 decimals without a word).
import { existsSync } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { basename } from 'node:path';
import type { ExportResult } from '../../shared/exchange';
import { encodeText } from '../../shared/export-format';
import type { SourceField, SourcePage } from '../../shared/record-source';
import { stoppedOf, viaTemp, writeFailed } from './atomic-file';
import { EXPORT_PAGE } from './export-text';

export interface DbfExport {
  fields: SourceField[];
  page(offset: number, limit: number): Promise<SourcePage>;
  path: string;
  /** Where the memo file goes; defaults to the .dbf's own name with .dbt. */
  memoPath?: string;
  tick?(done: number, total: number): Promise<void>;
  now?: Date;
}

export const DBF_MAX_FIELDS = 255;
const TEXT_WIDTH = 254;
const MEMO_BLOCK = 512;

/** 10 characters, A-Z 0-9 _, a letter first (Access puts an X before a digit); a name taken already ends with 1, 2... (the end of the name is cut to make room). */
export function dbfNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((n) => {
    let base = n.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9_]/g, '_').replace(/^[^A-Z]+/, (m) => `X${m.replace(/^_+/, '')}`).slice(0, 10) || 'FIELD';
    let name = base, i = 1;
    while (used.has(name)) { const suffix = String(i++); name = base.slice(0, 10 - suffix.length) + suffix; }
    used.add(name);
    return name;
  });
}

type Kind = { type: 'C' | 'N' | 'D' | 'L' | 'M'; width: number; dec: number };
function kindOf(f: SourceField): Kind {
  switch (f.type) {
    case 'yesNo': return { type: 'L', width: 1, dec: 0 };
    case 'dateTime': return { type: 'D', width: 8, dec: 0 };
    case 'longText': return { type: 'M', width: 10, dec: 0 };
    case 'autoNumber': return { type: 'N', width: 11, dec: 0 };
    case 'currency': return { type: 'N', width: 20, dec: 4 };
    case 'number': {
      const size = (f.props as { numberSize?: string }).numberSize;
      if (size === 'byte' || size === 'integer' || size === 'long') return { type: 'N', width: 11, dec: 0 };
      if (size === 'bigint') return { type: 'N', width: 20, dec: 0 };
      return { type: 'N', width: 20, dec: 15 }; // the shortest text that reads back the same number, as many decimals as the 20 characters allow
    }
    default: return { type: 'C', width: TEXT_WIDTH, dec: 0 };
  }
}

const ascii = (s: string, width: number, right = false): Buffer => {
  const b = Buffer.alloc(width, 0x20);
  const src = Buffer.from(s, 'latin1').subarray(0, width);
  src.copy(b, right ? width - src.length : 0);
  return b;
};

/** The text of a number in a numeric field of `k.width` characters: the shortest text that reads back as the same number; else fewer decimals
 *  (`exact` false); null when even the integer part does not fit. A decimal kept as text (more digits than a double holds) is written as it is when it fits. */
export function dbfNumber(v: string | number, k: { width: number; dec: number }): { text: string; exact: boolean } | null {
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && v.length <= k.width) return { text: v, exact: true };
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const fixed = (d: number) => n.toFixed(d);
  if (k.dec === 0) { const t = fixed(0); return t.length <= k.width ? { text: t, exact: Number(t) === n } : null; }
  if (k.dec <= 4) { const t = fixed(k.dec); return t.length <= k.width ? { text: t, exact: Number(t) === n } : null; } // currency: four decimals, as Access holds them
  const shortest = String(n);
  if (!/e/i.test(shortest) && shortest.length <= k.width) return { text: shortest, exact: true };
  for (let d = Math.min(k.dec, 15); d >= 0; d--) { const t = fixed(d); if (t.length <= k.width && !/e/i.test(t)) return { text: t, exact: Number(t) === n }; }
  return null;
}

export async function writeDbfExport(x: DbfExport): Promise<ExportResult> {
  const fields = x.fields.slice(0, DBF_MAX_FIELDS);
  const kinds = fields.map(kindOf);
  const names = dbfNames(fields.map((f) => f.name));
  const memo = kinds.some((k) => k.type === 'M');
  const recLen = 1 + kinds.reduce((n, k) => n + k.width, 0);
  const headLen = 32 + 32 * fields.length + 1;
  if (recLen > 65535 || headLen > 65535) throw new Error('bc:invalidArgument');
  const memoPath = x.memoPath ?? x.path.replace(/\.dbf$/i, '') + '.dbt';
  // the dialog asked about the .dbf only: a .dbt beside a .dbf that is not there yet is a file of the user's, never replaced (when the .dbf is there, the memo file is its pair)
  if (memo && existsSync(memoPath) && !existsSync(x.path)) throw new Error(`bc:dbtExists||${basename(memoPath)}`);
  let unmappable = 0, truncated = 0, times = 0, rounded = 0;
  const renamed = fields.filter((f, i) => f.name.toUpperCase() !== names[i]).length;
  const text = (s: string): Buffer => { const e = encodeText(s, 'windows-1252'); unmappable += e.unmappable; return Buffer.from(e.bytes); };

  const header = (count: number, d: Date): Buffer => {
    const h = Buffer.alloc(headLen);
    h[0] = memo ? 0x83 : 0x03;
    h[1] = d.getFullYear() - 1900; h[2] = d.getMonth() + 1; h[3] = d.getDate();
    h.writeUInt32LE(count, 4); h.writeUInt16LE(headLen, 8); h.writeUInt16LE(recLen, 10);
    h[29] = 0x03; // language driver: Windows ANSI
    fields.forEach((_, i) => {
      const o = 32 + 32 * i;
      h.write(names[i]!, o, 'ascii');
      h[o + 11] = kinds[i]!.type.charCodeAt(0); h[o + 16] = kinds[i]!.width; h[o + 17] = kinds[i]!.dec;
    });
    h[headLen - 1] = 0x0d;
    return h;
  };

  const run = async (tmp: string, tmpMemo: string | null): Promise<ExportResult> => {
    let dbf: FileHandle | undefined, dbt: FileHandle | undefined;
    let block = 1; // the next free block of the memo file
    const put = async (h: FileHandle, b: Buffer, pos?: number) => { try { await h.write(b, 0, b.length, pos ?? null); } catch (e) { throw writeFailed(e); } };
    try {
      try { dbf = await open(tmp, 'w'); if (tmpMemo) dbt = await open(tmpMemo, 'w'); } catch (e) { throw writeFailed(e); }
      const now = x.now ?? new Date();
      await put(dbf, header(0, now));
      if (dbt) await put(dbt, Buffer.alloc(MEMO_BLOCK));
      let rows = 0, total = 0;
      for (;;) {
        const page = await x.page(rows, EXPORT_PAGE);
        if (rows === 0) total = page.total;
        const recs: Buffer[] = [];
        const memos: Buffer[] = [];
        for (const row of page.rows) {
          const parts: Buffer[] = [Buffer.from(' ')];
          fields.forEach((f, i) => {
            const k = kinds[i]!, v = row[i] ?? null;
            if (v === null) { parts.push(Buffer.alloc(k.width, 0x20)); if (k.type === 'L') parts[parts.length - 1] = Buffer.from('?'); return; }
            switch (k.type) {
              case 'L': parts.push(Buffer.from(v === 0 || v === '0' ? 'F' : 'T')); break;
              case 'D': {
                const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?/.exec(String(v));
                if (m && (Number(m[4] ?? 0) || Number(m[5] ?? 0) || Number(m[6] ?? 0))) times++; // the time of day has no place in a dBASE date
                parts.push(m ? Buffer.from(m[1]! + m[2]! + m[3]!) : Buffer.alloc(8, 0x20));
                break;
              }
              case 'N': {
                const t = dbfNumber(v as string | number, k);
                if (!t || !t.exact) rounded++;
                parts.push(t ? ascii(t.text, k.width, true) : Buffer.alloc(k.width, 0x20));
                break;
              }
              case 'M': {
                const body = text(String(v));
                if (!body.length) { parts.push(Buffer.alloc(10, 0x20)); break; }
                const blocks = Math.ceil((body.length + 2) / MEMO_BLOCK);
                const m = Buffer.alloc(blocks * MEMO_BLOCK);
                body.copy(m); m[body.length] = 0x1a; m[body.length + 1] = 0x1a;
                memos.push(m);
                parts.push(ascii(String(block), 10, true));
                block += blocks;
                break;
              }
              default: {
                const b = text(String(v));
                if (b.length > k.width) truncated++;
                parts.push(ascii(b.toString('latin1'), k.width));
              }
            }
          });
          recs.push(Buffer.concat(parts));
        }
        if (recs.length) await put(dbf, Buffer.concat(recs));
        if (memos.length && dbt) await put(dbt, Buffer.concat(memos));
        rows += page.rows.length;
        if (page.rows.length) await x.tick?.(rows, Math.max(total, rows));
        if (page.rows.length < EXPORT_PAGE) break;
      }
      await put(dbf, Buffer.from([0x1a]));
      await put(dbf, header(rows, now).subarray(0, 8), 0); // the record count, now known
      if (dbt) { const b = Buffer.alloc(4); b.writeUInt32LE(block); await put(dbt, b, 0); }
      try { await dbf.close(); dbf = undefined; if (dbt) { await dbt.close(); dbt = undefined; } } catch (e) { throw writeFailed(e); }
      return { ok: true, rows, warnings: { unmappable, truncated, ambiguous: 0, ...(renamed ? { renamed } : {}), ...(times ? { timesDropped: times } : {}), ...(rounded ? { rounded } : {}) } };
    } catch (e) {
      await dbf?.close().catch(() => {});
      await dbt?.close().catch(() => {});
      throw e;
    }
  };
  const stopped = stoppedOf(x.tick);
  return memo ? viaTemp(x.path, (tmp) => viaTemp(memoPath, (tmpMemo) => run(tmp, tmpMemo), stopped), stopped) : viaTemp(x.path, (tmp) => run(tmp, null), stopped);
}
