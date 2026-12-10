// Builds a test base with one wide table (1,000,000 rows x 200 fields: about 2 GB, 3 minutes):
//   node scripts/big-table.mjs OUT.basecraft [ROWS=1000000] [FIELDS=200]
// Table BigTable: FIELDS fields (the first FIELDS of the 200: a smaller table has the same names and types) of every stored
// type but Attachment, mixed along the row; values random but repeatable
// (fixed seed), about 3 % Null. Three fields are indexed (Text01, Long01, Date01), the others are not.
// Needs the CLI (npm run build:cli; BASECRAFT_CLI names another build's). Refuses an OUT that exists. Never commit the base.
// The table is made by the CLI, the rows are written straight into the file, as scripts/demo-base.mjs does for its big tables.
// ponytail: skips the write layer (field rules, data macros); the table has none, and the CHECKs of the file still apply.
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const out = process.argv[2], ROWS = Number(process.argv[3] ?? 1_000_000), FIELDS = Number(process.argv[4] ?? 200);
if (!out?.endsWith('.basecraft') || !Number.isInteger(ROWS) || ROWS < 1 || !Number.isInteger(FIELDS) || FIELDS < 2 || FIELDS > 200) { console.error('usage: node scripts/big-table.mjs OUT.basecraft [ROWS] [FIELDS, 2 to 200]'); process.exit(2); }
if (fs.existsSync(out)) { console.error(`${out} exists: remove it first`); process.exit(2); }
const cli = process.env.BASECRAFT_CLI ?? path.join(import.meta.dirname, '..', 'out', 'cli', 'basecraft-cli.mjs');
os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);   // the PC stays usable while it runs
const t0 = Date.now();

let seed = 20261208;
const rand = () => { seed = (seed + 0x6D2B79F5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const rnd = (n) => Math.floor(rand() * n);
const pick = (a) => a[rnd(a.length)];

const FIRST = 'Anna Ben Chloe David Emma Felix Grace Hugo Iris Jack Karen Leo Mia Noah Olivia Paul Quinn Rose Sam Tina Uma Victor Wendy Xavier Yara Zoe'.split(' ');
const LAST = 'Adams Baker Clark Davis Evans Foster Garcia Harris Irwin Jones King Lopez Miller Nolan Owens Parker Quinn Reed Smith Turner Usher Vance Walker Young Zimmer'.split(' ');
const CATS = 'Bikes Components Clothing Accessories Frames Wheels Brakes Chains Pedals Saddles Helmets Gloves Lights Locks Pumps Racks Tires Tubes Tools Bottles'.split(' ');
const CITIES = 'Paris London Berlin Madrid Rome Vienna Dublin Lisbon Oslo Prague Warsaw Athens Zurich Geneva Lyon Milan Porto Bristol Hamburg Munich Seville Turin Bergen Krakow Graz'.split(' ');
const WORDS = 'the quick brown fox jumps over a lazy dog while order shipped late customer asked for refund stock low reorder soon price changed check invoice again call back tomorrow new address noted quality good parts missing'.split(' ');
const P2 = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
const DAYS = Array.from({ length: 9862 }, (_, i) => new Date(Date.UTC(2000, 0, 1) + i * 86400000).toISOString().slice(0, 10));   // 2000-01-01 .. 2026-12-31
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

// kind: [how many, name prefix, field props, value generator for the n-th field of the kind (stored form)]
const KINDS = {
  text: [40, 'Text', (n) => ({ type: 'shortText', size: [50, 100, 255][n % 3] }), (n) => [
    () => `${pick(FIRST)} ${pick(LAST)}`, () => pick(CATS), () => `${LETTERS[rnd(26)]}${LETTERS[rnd(26)]}-${String(rnd(1e6)).padStart(6, '0')}`, () => pick(CITIES)][n % 4]],
  memo: [5, 'Memo', () => ({ type: 'longText' }), () => () => { let s = pick(WORDS); for (let k = 5 + rnd(9); k > 0; k--) s += ` ${pick(WORDS)}`; return s; }],
  byte: [10, 'Byte', () => ({ type: 'number', numberSize: 'byte' }), () => () => rnd(256)],
  int: [15, 'Int', () => ({ type: 'number', numberSize: 'integer' }), (n) => (n % 2 ? () => rnd(65536) - 32768 : () => rnd(1000))],
  long: [25, 'Long', () => ({ type: 'number', numberSize: 'longInteger' }), (n) => [() => rnd(1e6), () => rnd(100), () => rnd(4294967296) - 2147483648][n % 3]],
  single: [10, 'Single', () => ({ type: 'number', numberSize: 'single' }), () => () => rnd(1e7) / 100],
  double: [20, 'Double', () => ({ type: 'number', numberSize: 'double' }), (n) => (n % 2 ? () => (rand() - 0.5) * 2e6 : () => rnd(1e8) / 1e4)],
  decimal: [5, 'Decimal', () => ({ type: 'number', numberSize: 'decimal', precision: 18, scale: 4 }), () => () => `${rnd(1e6)}.${String(rnd(1e4)).padStart(4, '0')}`],
  money: [20, 'Money', () => ({ type: 'currency' }), () => () => rnd(1e7) / 100],
  date: [25, 'Date', (n) => (n % 2 ? { type: 'dateTime' } : { type: 'dateTime', format: 'shortDate' }),
    (n) => (n % 2 ? () => `${pick(DAYS)} ${P2[rnd(24)]}:${P2[rnd(60)]}:${P2[rnd(60)]}` : () => `${pick(DAYS)} 00:00:00`)],
  flag: [20, 'Flag', () => ({ type: 'yesNo' }), (n) => { const p = [0.5, 0.1, 0.9][n % 3]; return () => (rand() < p ? 1 : 0); }],
  link: [4, 'Link', () => ({ type: 'hyperlink' }), () => () => `https://example.com/${pick(CATS).toLowerCase()}/${rnd(1e6)}`],
};
const INDEXED = ['Text01', 'Long01', 'Date01'];

// The kinds dealt in turn until each has given its count, so the types alternate along the row
const fields = [{ name: 'ID', type: 'autoNumber', primaryKey: true }], gens = [];
const given = Object.fromEntries(Object.keys(KINDS).map((k) => [k, 0]));
for (let more = true; more && fields.length < FIELDS;) {
  more = false;
  for (const [k, [count, prefix, props, gen]] of Object.entries(KINDS)) {
    const n = given[k];
    if (n >= count || fields.length >= FIELDS) continue;
    given[k]++; more = true;
    const name = `${prefix}${String(n + 1).padStart(2, '0')}`, g = gen(n);
    fields.push({ name, ...props(n), ...(INDEXED.includes(name) ? { indexed: 'yesDuplicates' } : {}) });
    gens.push(k === 'flag' ? g : () => (rand() < 0.03 ? null : g()));   // Yes/No is never Null
  }
}
assert.equal(fields.length, FIELDS);

const spec = path.join(os.tmpdir(), `big-table-spec-${process.pid}.json`);
fs.writeFileSync(spec, JSON.stringify([{ op: 'table.create', name: 'BigTable', description: `${ROWS} rows, ${FIELDS} fields of every type (test base)`, fields }]));
execFileSync(process.execPath, [cli, 'new', out], { stdio: 'inherit' });
execFileSync(process.execPath, [cli, 'script', spec, out], { stdio: 'inherit' });
fs.rmSync(spec);

const db = new DatabaseSync(out);
assert.equal(db.prepare('PRAGMA table_info("BigTable")').all().length, FIELDS);
db.exec('PRAGMA synchronous = OFF');        // this connection only; a crash means: run the script again
db.exec('PRAGMA cache_size = -262144');
const cols = fields.slice(1);
const st = db.prepare(`INSERT INTO "BigTable" (${cols.map((f) => `"${f.name}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
const vals = new Array(gens.length);
db.exec('BEGIN');
for (let i = 1; i <= ROWS; i++) {
  for (let c = 0; c < gens.length; c++) vals[c] = gens[c]();
  st.run(...vals);
  if (i % 20_000 === 0) { db.exec('COMMIT'); db.exec('BEGIN'); }
  if (i % 100_000 === 0) console.log(`${i} rows, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
db.exec('COMMIT');
assert.equal(db.prepare('SELECT count(*) AS n FROM "BigTable"').get().n, ROWS);
assert.equal(db.prepare('SELECT max("ID") AS n FROM "BigTable"').get().n, ROWS);
db.close();
console.log(`${out}: ${ROWS} rows x ${fields.length} fields, ${(fs.statSync(out).size / 1e9).toFixed(2)} GB, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
