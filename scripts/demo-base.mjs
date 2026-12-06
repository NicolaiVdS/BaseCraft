// Builds the Summit Cycles demo base (a bike maker: sales, production, purchasing, HR), English, many objects:
//   node scripts/demo-base.mjs OUT.basecraft
// Needs the CLI (npm run build:cli). Replaces OUT when it exists. Dates follow the build day (DEMO_TODAY=YYYY-MM-DD to choose it).
// Tables and rows: scripts/demo-data.mjs; queries, forms, reports, macros, modules: scripts/demo-objects.mjs.
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { TABLES, RELATIONS, buildRows } from './demo-data.mjs';
import { QUERIES, DIRECT_QUERIES, MODULES, MACROS, NAV_GROUPS, forms, reports } from './demo-objects.mjs';

const out = process.argv[2];
if (!out?.endsWith('.basecraft')) { console.error('usage: node scripts/demo-base.mjs OUT.basecraft'); process.exit(2); }
const cli = path.join(import.meta.dirname, '..', 'out', 'cli', 'basecraft-cli.mjs');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-demo-'));
const t0 = Date.now();

// --- Logo: snowy peaks and an orange sun on a navy rounded square, drawn here (PNG, 4x4 supersampling) ---
function logoPng(size) {
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [navy, steel, ice, white, orange] = ['#1b2a41', '#4f6d8a', '#dbe4ee', '#ffffff', '#e4572e'].map(hex);
  const inTri = (x, y, [ax, ay], [bx, by], [cx, cy]) => {
    const d1 = (x - bx) * (ay - by) - (ax - bx) * (y - by), d2 = (x - cx) * (by - cy) - (bx - cx) * (y - cy), d3 = (x - ax) * (cy - ay) - (cx - ax) * (y - ay);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  };
  const color = (x, y) => {   // x, y in 0..1; null outside the rounded square
    const r = 0.2, qx = Math.max(Math.abs(x - 0.5) - (0.5 - r), 0), qy = Math.max(Math.abs(y - 0.5) - (0.5 - r), 0);
    if (qx * qx + qy * qy > r * r) return null;
    if (inTri(x, y, [0.3, 0.8], [0.6, 0.3], [0.95, 0.8])) return y < 0.42 + Math.abs(x - 0.6) * 0.25 ? white : ice;
    if (inTri(x, y, [0.05, 0.8], [0.33, 0.45], [0.6, 0.8])) return steel;
    if ((x - 0.3) ** 2 + (y - 0.3) ** 2 < 0.1 ** 2) return orange;
    if (y > 0.8 && y < 0.84 && x > 0.12 && x < 0.88) return orange;
    return navy;
  };
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      const acc = [0, 0, 0, 0];
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const c = color((px + (sx + 0.5) / 4) / size, (py + (sy + 0.5) / 4) / size);
        if (c) { acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2]; acc[3] += 1; }
      }
      const o = py * (size * 4 + 1) + 1 + px * 4;
      if (acc[3]) for (let k = 0; k < 3; k++) raw[o + k] = Math.round(acc[k] / acc[3]);
      raw[o + 3] = Math.round((acc[3] / 16) * 255);
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const logo = logoPng(256);
const logoFile = path.join(work, 'summit-logo.png');
fs.writeFileSync(logoFile, logo);

// --- Tables and rows ---
const ops = [];
for (const t of TABLES) ops.push({ op: 'table.create', ...t });
ops.push(...RELATIONS);
const rows = buildRows();
// Parents before children (enforced relations). The CLI writes each row through the application's rules (about 20 ms a row);
// the big tables, whose parents are all in SMALL, are then written straight into the file (see bulkLoad).
const SMALL = ['Departments', 'Employees', 'Shifts', 'Countries', 'Territories', 'SalesPeople', 'ShipMethods', 'SpecialOffers', 'OrderStatuses',
  'ProductCategories', 'ProductSubcategories', 'ProductModels', 'Locations', 'ScrapReasons', 'Vendors', 'Products', 'ProductReviews', 'ProductVendors'];
const BULK = ['PayHistory', 'ListPriceHistory', 'BillOfMaterials', 'Customers', 'ProductInventory', 'SalesOrders', 'SalesOrderDetails', 'WorkOrders', 'PurchaseOrders', 'PurchaseOrderDetails'];
const missing = Object.keys(rows).filter((t) => !SMALL.includes(t) && !BULK.includes(t));
if (missing.length) throw new Error(`no insert order for ${missing}`);
// --- Objects: what an object names must exist before it (no rows needed, so they come first: a design error stops the build early) ---
ops.push({ op: 'resource.add', file: logoFile, name: 'summit-logo' }, ...MODULES, ...MACROS, ...QUERIES, ...forms(), ...reports());
for (const table of SMALL) if (rows[table]?.length) ops.push({ op: 'rows.insert', table, rows: rows[table] });

// Rows stored as the write layer stores them: dates 'YYYY-MM-DD HH:MM:SS', Yes/No 0/1, an omitted AutoNumber numbered in order.
// ponytail: skips the field validation rules; the generator keeps to them, and foreign keys and CHECKs are still enforced here.
function bulkLoad(db) {
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('BEGIN');
  for (const table of BULK) {
    const fields = TABLES.find((t) => t.name === table).fields.filter((f) => f.type !== 'autoNumber');
    const st = db.prepare(`INSERT INTO "${table}" (${fields.map((f) => `"${f.name}"`).join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`);
    for (const r of rows[table]) st.run(...fields.map((f) => {
      const v = r[f.name] ?? null;
      return v === null ? null : f.type === 'yesNo' ? (v ? 1 : 0) : f.type === 'dateTime' ? (v.length === 10 ? `${v} 00:00:00` : `${v}:00`) : v;
    }));
  }
  db.exec('COMMIT');
}

// --- Build ---
fs.rmSync(out, { force: true });
const spec = path.join(work, 'spec.json');
fs.writeFileSync(spec, JSON.stringify(ops));
execFileSync(process.execPath, [cli, 'new', out], { stdio: 'inherit' });
execFileSync(process.execPath, [cli, 'script', spec, out], { stdio: 'inherit' });
const db = new DatabaseSync(out);
bulkLoad(db);

// Crosstab and action queries, stored as the application stores a saved query
const now = new Date().toISOString();
const addQuery = db.prepare("INSERT INTO bc_objects (kind, name, definition, description, created, modified) VALUES ('query', ?, ?, ?, ?, ?)");
for (const q of DIRECT_QUERIES) addQuery.run(q.name, JSON.stringify({ formatVersion: '1.0', sql: q.sql }), q.description, now, now);

// Startup options (File > Options > Current Database) and a Navigation Pane category with one group per area
const known = new Set(db.prepare('SELECT kind, name FROM bc_objects').all().map((o) => `${o.kind}:${o.name}`));
for (const t of TABLES) known.add(`table:${t.name}`);
const grouped = new Set(NAV_GROUPS.flatMap(([, items]) => items));
const unknown = [...grouped].filter((k) => !known.has(k)), ungrouped = [...known].filter((k) => !grouped.has(k));
if (unknown.length) throw new Error(`navigation groups name missing objects: ${unknown}`);
if (ungrouped.length) console.warn(`not in a navigation group: ${ungrouped}`);
const row = db.prepare("SELECT value FROM bc_meta WHERE key = 'options'").get();
const opts = row ? JSON.parse(row.value) : {};
opts.startup = { ...opts.startup, appTitle: 'Summit Cycles', appIcon: logo.toString('base64'), iconForForms: true, startupForm: 'frmMainMenu' };
opts.navigation = { ...opts.navigation, category: 'summit', categories: [{ id: 'summit', name: 'Summit Cycles',
  groups: NAV_GROUPS.map(([name, items], i) => ({ id: `g${i + 1}`, name, items })) }] };
db.prepare("INSERT INTO bc_meta (key, value) VALUES ('options', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(opts));
const count = Object.fromEntries(db.prepare('SELECT kind, count(*) AS n FROM bc_objects GROUP BY kind').all().map((r) => [r.kind, r.n]));
db.close();
fs.rmSync(work, { recursive: true, force: true });
console.log(`${out}: ${TABLES.length} tables, ${RELATIONS.length} relations, ${Object.values(rows).reduce((a, r) => a + r.length, 0)} rows, `
  + `${count.query} queries, ${count.form} forms, ${count.report} reports, ${count.macro} macros, ${count.module} modules (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
