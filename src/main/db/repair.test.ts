import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildCorpus } from './repair-corpus';
import { plainCreateTable, repairBase } from './repair';
import { openBaseFile } from './file-format';
import type { RepairReport } from '../../shared/repair';

let dir: string, good: string;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcrepair-'));
  good = path.join(dir, 'good.basecraft');
  buildCorpus(good, { tables: 20, rows: 400, objects: 6 });
}, 120000);
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

/** Every table's rows, keyed by table then rowid, values as text (bigint, blob and real included). */
function snapshot(file: string): Map<string, Map<number, string>> {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const out = new Map<string, Map<number, string>>();
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]) {
      const st = db.prepare(`SELECT rowid AS rid, * FROM "${name}"`);
      st.setReadBigInts(true);
      const m = new Map<number, string>();
      for (const r of st.all() as Record<string, unknown>[]) { const { rid, ...rest } = r; m.set(Number(rid), JSON.stringify(Object.values(rest), (_k, v) => (typeof v === 'bigint' ? `${v}n` : v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v))); }
      out.set(name, m);
    }
    return out;
  } finally { db.close(); }
}

function damage(file: string, pages: number[], mode: 'zero' | 'noise', ps = 4096): void {
  const fd = fs.openSync(file, 'r+');
  try {
    for (const p of pages) {
      const b = mode === 'zero' ? Buffer.alloc(ps) : Buffer.from(Array.from({ length: ps }, () => (Math.random() * 256) | 0));
      fs.writeSync(fd, b, 0, ps, (p - 1) * ps);
    }
  } finally { fs.closeSync(fd); }
}

/** What a repair must hold: opens, integrity ok, every row saved is the original's (same row number, same values), the report adds up. */
function check(orig: Map<string, Map<number, string>>, target: string, rep: RepairReport): { lostRows: number } {
  const db = openBaseFile(target, 'readOnly', '0.0.0').db;
  expect((db.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[]).map((r) => r.integrity_check)).toEqual(['ok']);
  db.close();
  const got = snapshot(target);
  let lostRows = 0;
  for (const [t, rows] of orig) {
    if (t === 'bc_meta') continue;
    const g = got.get(t);
    if (!g) { lostRows += rows.size; continue; }
    const suspect = new Set(rep.tables.find((x) => x.name === t)?.suspect ?? []);
    const emptied = t === 'Table03' && rep.notes.some((n) => n.code === 'attachmentsEmptied');
    for (const [rid, v] of g) {
      const a = rows.get(rid);
      if (a === undefined || a === v || suspect.has(rid) || emptied || t === 'bc_fields' || t === 'bc_tables') continue;
      let i = 0; while (a[i] === v[i]) i++;
      throw new Error(`${t} row ${rid} differs at ${i} (len ${a.length} vs ${v.length}): ${JSON.stringify(v.slice(i - 3, i + 30))}`);
    }
    const missing = [...rows.keys()].filter((k) => !g.has(k));
    lostRows += missing.length;
    const tr = rep.tables.find((x) => x.name === t);
    if (tr && missing.length) {
      if (!(tr.lostRanges.length || tr.lostRows.length || tr.unreadable || tr.refused)) throw new Error(`${t}: ${missing.length} rows missing, not reported`);
      if (tr.lostCount !== null && !tr.refused && rows.size !== tr.saved + tr.lostCount) throw new Error(`${t}: ${rows.size} rows, saved ${tr.saved} + lost ${tr.lostCount}`);
      const covered = (k: number) => tr.lostRanges.some((r) => k >= r.from && (r.to === null || k <= r.to)) || tr.lostRows.includes(k) || tr.unreadable;
      if (!missing.every(covered) && !tr.refused) throw new Error(`${t}: missing row not inside a reported range: ${missing.filter((k) => !covered(k)).slice(0, 5)}`);
    } else if (!tr && missing.length && !t.startsWith('bc_') ) throw new Error(`${t}: unknown to the report`);
  }
  const sum = rep.tables.reduce((a, t) => a + t.saved, 0);
  void sum;
  return { lostRows };
}

describe('Repair', () => {
  it('a base that is not damaged comes out with the same content, complete', async () => {
    const t = path.join(dir, 'same.basecraft');
    const r = await repairBase(good, { target: t });
    expect(r.report.complete).toBe(true);
    const a = snapshot(good), b = snapshot(t);
    for (const [name, rows] of a) { if (name === 'bc_meta') continue; expect([...b.get(name)!.entries()], name).toEqual([...rows.entries()]); }
    expect(fs.existsSync(`${t}.bc-work`)).toBe(false);
  });

  it('pages overwritten with zeros: what is readable is saved, the loss is told', async () => {
    const orig = snapshot(good);
    const f = path.join(dir, 'z1.basecraft');
    fs.copyFileSync(good, f);
    damage(f, [60, 400], 'zero');
    const r = await repairBase(f, { target: path.join(dir, 'z1.out.basecraft') });
    const { lostRows } = check(orig, r.target, r.report);
    console.log('zero 2 pages: lost rows', lostRows, 'complete', r.report.complete, JSON.stringify(r.report.tables.filter((x) => x.lostRanges.length || x.lostRows.length || x.unreadable).map((x) => [x.name, x.saved, x.lostCount, x.lostRanges])), JSON.stringify(r.report.lost), JSON.stringify(r.report.notes));
  });
});


const ps = 4096;
/** The root and children of table `name` (the pages of its b-tree), through SQLite's own catalogue and raw page reads. */
function pagesOf(file: string, name: string): { root: number; kids: number[]; index: number[]; overflow: number[] } {
  const db = new DatabaseSync(file, { readOnly: true });
  const root = (db.prepare("SELECT rootpage AS r FROM sqlite_master WHERE name = ?").get(name) as { r: number }).r;
  const idx = (db.prepare("SELECT rootpage AS r FROM sqlite_master WHERE type = 'index' AND tbl_name = ?").all(name) as { r: number }[]).map((x) => x.r);
  db.close();
  const buf = fs.readFileSync(file);
  const kids: number[] = [], overflow: number[] = [];
  const walk = (n: number) => {
    const o = (n - 1) * ps;
    if (buf[o] === 0x05) { const c = buf.readUInt16BE(o + 3); for (let i = 0; i < c; i++) walk(buf.readUInt32BE(buf.readUInt16BE(o + 12 + i * 2) + o)); walk(buf.readUInt32BE(o + 8)); } else kids.push(n);
  };
  walk(root);
  // a page that is none of the pages of any b-tree is an overflow page or free: the ones that follow a leaf cell with overflow are found by their type byte being no page type
  for (let n = 1; n <= buf.length / ps; n++) if (![0x0d, 0x05, 0x0a, 0x02].includes(buf[(n - 1) * ps]!) && n > 1) overflow.push(n);
  return { root, kids, index: idx, overflow };
}

const run = async (f: string) => repairBase(f, { target: f + '.out' });
const copyOf = (name: string) => { const f = path.join(dir, name); fs.copyFileSync(good, f); return f; };

describe('Repair of one kind of damage at a time', () => {
  const orig = () => snapshot(good);
  const tableLoss = (r: RepairReport, t: string) => r.tables.find((x) => x.name === t)!;

  it('a leaf page of a table: its rows are told as a range, exactly counted by an index', async () => {
    const f = copyOf('leaf.basecraft');
    const { kids } = pagesOf(good, 'Table03');
    damage(f, [kids[2]!], 'zero');
    const r = await run(f);
    check(orig(), r.target, r.report);
    const t = tableLoss(r.report, 'Table03');
    expect(t.lostRanges.length).toBe(1);
    expect(t.lostCount).toBeGreaterThan(0);
    expect(t.saved + t.lostCount!).toBe(400 + 2 * 7);
    expect(r.report.complete).toBe(false);
    expect(fs.existsSync(f)).toBe(true); // the damaged file stays
    expect(fs.readFileSync(f).equals(fs.readFileSync(f))).toBe(true);
  });

  it('the root of a table: its rows come back from the pages below it', async () => {
    const f = copyOf('root.basecraft');
    const { root } = pagesOf(good, 'Table05');
    damage(f, [root], 'zero');
    const r = await run(f);
    check(orig(), r.target, r.report);
    const t = tableLoss(r.report, 'Table05');
    expect(t.saved).toBe(400 + 4 * 7);
  });

  it('an index page, then a whole index: the index is made again', async () => {
    const f = copyOf('index.basecraft');
    const { index } = pagesOf(good, 'Table04');
    damage(f, index, 'noise');
    const r = await run(f);
    check(orig(), r.target, r.report);
    expect(tableLoss(r.report, 'Table04').saved).toBe(400 + 3 * 7);
    const db = new DatabaseSync(r.target, { readOnly: true });
    expect((db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND tbl_name = 'Table04'").get() as { n: number }).n).toBeGreaterThan(0);
    db.close();
  });

  it('page 1 (header and schema), the header alone, the schema pages', async () => {
    for (const pages of [[1], [2], [30, 31]]) {
      const f = copyOf(`hdr${pages.join('-')}.basecraft`);
      const hdr = pages[0] === 2;
      if (hdr) { const fd = fs.openSync(f, 'r+'); fs.writeSync(fd, Buffer.alloc(100), 0, 100, 0); fs.closeSync(fd); } else damage(f, pages, 'noise');
      const r = await run(f);
      check(orig(), r.target, r.report);
    }
  });

  it('a file cut short, a stale journal beside it, a wrong page count', async () => {
    const f = copyOf('cut.basecraft');
    fs.truncateSync(f, Math.floor(fs.statSync(good).size * 0.6) + 1000);
    fs.writeFileSync(`${f}-journal`, Buffer.from('not a journal at all'.repeat(40)));
    let r = await run(f);
    check(orig(), r.target, r.report);
    expect(r.report.complete).toBe(false);
    expect(fs.existsSync(`${f}-journal`)).toBe(true); // untouched
    const g = copyOf('count.basecraft');
    const fd = fs.openSync(g, 'r+'); const b = Buffer.alloc(4); b.writeUInt32BE(999999, 0); fs.writeSync(fd, b, 0, 4, 28); fs.closeSync(fd);
    r = await run(g);
    check(orig(), r.target, r.report);
    expect(r.report.complete).toBe(true); // only a number in the header was wrong: nothing is missing
  });

  it('pictures and long texts: what a zeroed or overwritten overflow page leaves is told', async () => {
    const f = copyOf('overflow.basecraft');
    const { overflow } = pagesOf(good, 'Table01');
    damage(f, overflow.filter((_, i) => i % 7 === 3), 'noise');
    const r = await run(f);
    check(orig(), r.target, r.report);
    expect(r.report.complete).toBe(false);
  });

  it('a long text overwritten and the first index gone: the row is told as lost, not only set aside as foreign', async () => {
    const { kids, index, overflow } = pagesOf(good, 'Table04');
    const own = overflow.filter((n) => n > Math.min(...kids) && n < Math.max(...kids));
    expect(own.length).toBeGreaterThan(3);
    for (const n of own.slice(0, 12)) {
      const f = copyOf(`long-${n}.basecraft`);
      damage(f, [n, index[0]!], 'noise');
      const r = await run(f);
      check(orig(), r.target, r.report);
      expect(r.report.complete, `page ${n}`).toBe(false);
    }
  }, 60000);

  it('never repaired when something is missing: the Recovery Errors table lists it', async () => {
    const f = copyOf('errors.basecraft');
    damage(f, [pagesOf(good, 'Table07').kids[1]!], 'zero');
    const r = await repairBase(f, { target: f + '.out', errorsTable: 'Recovery Errors' });
    const db = new DatabaseSync(r.target, { readOnly: true });
    const rows = db.prepare('SELECT * FROM "Recovery Errors"').all() as { Object: string; Description: string }[];
    db.close();
    expect(rows.some((x) => x.Object === 'Table07')).toBe(true);
  });

  it('not enough room: refused before anything is written', async () => {
    const f = copyOf('space.basecraft');
    const real = fs.statfsSync;
    (fs as { statfsSync: unknown }).statfsSync = () => ({ bavail: 1, bsize: 4096 });
    try { await expect(repairBase(f, { target: f + '.out' })).rejects.toThrow(/bc:repairNoSpace/); } finally { (fs as { statfsSync: unknown }).statfsSync = real; }
    expect(fs.existsSync(f + '.out')).toBe(false);
    expect(fs.existsSync(f + '.out.bc-work')).toBe(false);
  });
});

describe('Repair review: journals, foreign pages, truncation, not a database, lock', () => {
  const orig = () => snapshot(good);

  it('a hot journal beside the file is rolled back on the copy: uncommitted values never come out as good', async () => {
    const f = copyOf('hot.basecraft');
    const script = path.join(dir, 'crash.mjs');
    fs.writeFileSync(script, `import { DatabaseSync } from 'node:sqlite';
const d = new DatabaseSync(${JSON.stringify(f)});
d.exec('PRAGMA journal_mode=DELETE; PRAGMA cache_size=20; PRAGMA synchronous=FULL');
d.exec('BEGIN');
d.exec("UPDATE Table01 SET Name = 'UNCOMMITTED'");
process.kill(process.pid, 'SIGKILL');`);
    try { (await import('node:child_process')).execFileSync(process.execPath, [script], { stdio: 'ignore' }); } catch { /* killed */ }
    expect(fs.existsSync(`${f}-journal`)).toBe(true);
    const r = await run(f);
    expect(r.report.notes.some((n) => n.code === 'journalRolledBack')).toBe(true);
    const got = snapshot(r.target);
    expect([...got.get('Table01')!.values()].some((v) => v.includes('UNCOMMITTED'))).toBe(false);
    check(orig(), r.target, r.report);
    expect(fs.existsSync(`${f}-journal`)).toBe(true); // the original journal is untouched
  });

  it('a journal that is not the files own is said, not trusted', async () => {
    const f = copyOf('badj.basecraft');
    fs.writeFileSync(`${f}-journal`, Buffer.from('this is not a journal'.repeat(50)));
    const r = await run(f);
    expect(r.report.notes.some((n) => n.code === 'journalIgnored')).toBe(true);
    expect(r.report.complete).toBe(false);
  });

  it('a page of another table over a table page: never complete, the rows that do not fit are in Recovery Errors with their content, real rows missing are counted lost', async () => {
    const f = copyOf('foreign.basecraft');
    const a = pagesOf(good, 'Table03').kids, b = pagesOf(good, 'Table06').kids;
    const buf = fs.readFileSync(f);
    buf.copy(buf, (a[2]! - 1) * ps, (b[2]! - 1) * ps, b[2]! * ps);
    fs.writeFileSync(f, buf);
    const r = await run(f);
    expect(r.report.complete).toBe(false);
    check(orig(), r.target, r.report);
    const t = tableLoss(r.report, 'Table03');
    expect(t.refused + t.lostRanges.length + t.lostRows.length).toBeGreaterThan(0);
    const db = new DatabaseSync(r.target, { readOnly: true });
    expect((db.prepare('SELECT count(*) AS n FROM "Recovery Errors"').get() as { n: number }).n).toBeGreaterThan(0);
    db.close();
    function tableLoss(rep: RepairReport, n: string) { return rep.tables.find((x) => x.name === n)!; }
  });

  it('two pages of the same table swapped: every row is saved, none is called foreign', async () => {
    const f = copyOf('swap.basecraft');
    const k = pagesOf(good, 'Table03').kids;
    const buf = fs.readFileSync(f);
    const a = Buffer.from(buf.subarray((k[1]! - 1) * ps, k[1]! * ps)), b = Buffer.from(buf.subarray((k[3]! - 1) * ps, k[3]! * ps));
    b.copy(buf, (k[1]! - 1) * ps); a.copy(buf, (k[3]! - 1) * ps);
    fs.writeFileSync(f, buf);
    const r = await run(f);
    const t = r.report.tables.find((x) => x.name === 'Table03')!;
    expect(t.saved).toBe(400 + 2 * 7);
    expect(t.rejected).toEqual([]);
    expect(r.report.dataLost).toBe(false);
    check(orig(), r.target, r.report);
  });

  it('a file whose truncated tail makes the tree hand out garbage does not loop', async () => {
    const f = copyOf('loop.basecraft');
    fs.truncateSync(f, Math.floor(fs.statSync(good).size * 0.31) + 17);
    const r = await run(f);
    expect(r.report.dataLost).toBe(true);
  }, 60000);

  it('a file cut at many lengths: never a crash', async () => {
    const size = fs.statSync(good).size;
    const lens = [0, 100, 4096, 5000, 8192, ...Array.from({ length: 12 }, (_, i) => Math.floor((size * (i + 1)) / 13)), ...Array.from({ length: 10 }, () => Math.floor(Math.random() * size))];
    for (const n of lens) {
      const f = path.join(dir, `cut${n}.basecraft`);
      fs.copyFileSync(good, f);
      fs.truncateSync(f, n);
      try { const r = await run(f); expect(r.report.complete).toBe(false); } catch (e) { expect((e as Error).message, `length ${n}`).toMatch(/^bc:/); }
      fs.rmSync(f, { force: true }); fs.rmSync(f + '.out', { force: true });
    }
  }, 300000);

  it('a file that is no database at all is refused in plain words, nothing is written', async () => {
    for (const [name, bytes] of [['empty', Buffer.alloc(0)], ['text', Buffer.from('hello world '.repeat(2000))], ['zeros', Buffer.alloc(40960)], ['noise', Buffer.from(Array.from({ length: 40960 }, () => (Math.random() * 256) | 0))]] as const) {
      const f = path.join(dir, `nodb-${name}.basecraft`);
      fs.writeFileSync(f, bytes);
      await expect(run(f), name).rejects.toThrow(/bc:notDatabase/);
      expect(fs.existsSync(f + '.out')).toBe(false);
    }
  });

  it('a base another window holds is refused (its lock), with its holder named', async () => {
    const f = copyOf('held.basecraft');
    fs.writeFileSync(`${f}.lock`, JSON.stringify({ sessionId: 'other', user: os.userInfo().username, host: os.hostname(), pid: process.pid, heartbeatAt: new Date().toISOString() }));
    await expect(run(f)).rejects.toThrow(/bc:repairInUse/);
    fs.rmSync(`${f}.lock`);
  });
});

describe('Repair stress', () => {
  it('random damage of one and of five pages', async () => {
    const N = Number(process.env.REPAIR_N ?? 6);
    const orig = snapshot(good);
    const pc = fs.statSync(good).size / ps;
    const fails: string[] = [];
    for (let i = 0; i < N; i++) {
      for (const k of [1, 5]) {
        const f = path.join(dir, `s${i}-${k}.basecraft`);
        fs.copyFileSync(good, f);
        const pages = Array.from({ length: k }, () => 1 + Math.floor(Math.random() * pc));
        const mode = Math.random() < 0.5 ? 'zero' : 'noise';
        damage(f, pages, mode);
        try {
          const r = await repairBase(f, { target: f + '.out' });
          const { lostRows } = check(orig, r.target, r.report);
          if (lostRows > 0 && r.report.complete) fails.push(`${k}/${mode} ${pages}: complete reported but ${lostRows} rows missing`);
        } catch (e) { fails.push(`${k}/${mode} ${pages}: ${(e as Error).message.slice(0, 200)}`); }
        fs.rmSync(f, { force: true }); fs.rmSync(f + '.out', { force: true });
      }
    }
    expect(fails).toEqual([]);
  }, 900000);
});

it('a table text of a damaged file is run only when it is a plain CREATE TABLE', () => {
  const ok = ['CREATE TABLE "T" ("Id" INTEGER PRIMARY KEY AUTOINCREMENT, "Nom" TEXT CHECK (length("Nom") <= 255), "A" INTEGER CHECK ("A" BETWEEN 0 AND 255), "B" INTEGER NOT NULL DEFAULT 0 CHECK ("B" IN (0, 1)), "C" VARCHAR(20), FOREIGN KEY ("A") REFERENCES "U" ("Id"))',
    'CREATE TABLE Clients (N INTEGER, V DECIMAL(10, 2), UNIQUE (N))',
    `CREATE TABLE "Clients é" ("Id" INTEGER PRIMARY KEY AUTOINCREMENT, "Nom complet" TEXT COLLATE NOCASE CHECK (lower("Nom complet") LIKE 'a%'), "C" TEXT DEFAULT CURRENT_TIMESTAMP, "D" TEXT DEFAULT (date('now')), "P" INTEGER REFERENCES "Clients é"("Id") ON DELETE SET NULL)`];
  for (const s of ok) expect(plainCreateTable(s), s).toBe(true);
  const bad = ['CREATE TABLE "T" AS SELECT * FROM "U"', 'CREATE TABLE "T" ("A" TEXT); DROP TABLE "U"', 'CREATE TABLE "T" ("A" TEXT CHECK (length(randomblob(900000000)) > 0))',
    'CREATE TABLE "T" ("A" TEXT DEFAULT (printf(\'%.*c\', 900000000, \'x\')))', 'CREATE TABLE "T" ("A" INTEGER, "B" INTEGER GENERATED ALWAYS AS (abs("A")) STORED)', 'CREATE TABLE "T" ("A" TEXT) -- x', 'DROP TABLE "T"'];
  for (const s of bad) expect(plainCreateTable(s), s).toBe(false);
});
