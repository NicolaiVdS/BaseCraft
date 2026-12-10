// docs/command-line.md: its example runs, its reference is the one `help` and `describe` are made from, its codes are the ones the program gives.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { CANON } from '../shared/coerce';
import { EXAMPLES } from './commands';
import { referenceMarkdown } from './help';
import { run } from './main';
import { applyScript } from './script';
import { tmp } from './test-tmp';

const root = path.join(__dirname, '..', '..');
const docPath = path.join(root, 'docs', 'command-line.md');
const doc = fs.readFileSync(docPath, 'utf8').replace(/\r\n/g, '\n');
const between = (text: string, a: string, b: string): string => text.slice(text.indexOf(a) + a.length, text.indexOf(b));
const io = () => { const out: string[] = [], err: string[] = []; return { out, err, io: { out: (s: string) => out.push(s), err: (s: string) => err.push(s) } }; };

describe('docs/command-line.md', () => {
  it('the complete small example runs and builds what the guide says', async () => {
    const script = JSON.parse(between(doc, '<!-- example:start -->\n```json\n', '```\n<!-- example:end -->'));
    const p = tmp();
    const spec = p.replace('x.basecraft', 'shop.json');
    fs.writeFileSync(spec, JSON.stringify(script));
    const a = io();
    expect(await run(['new', p], a.io)).toBe(0);
    expect(await run(['script', spec, p, '--json'], a.io)).toBe(0);
    expect(JSON.parse(a.out.join(''))).toEqual({ ok: true, applied: script.length, activeContent: true });
    const db = new DatabaseSync(p, { readOnly: true });
    try {
      const names = (kind: string) => (db.prepare('SELECT name FROM bc_objects WHERE kind = ? ORDER BY name').all(kind) as { name: string }[]).map((r) => r.name);
      expect(names('query')).toEqual(['BigOrders']);
      expect(names('form')).toEqual(['Customers']);
      expect(names('report')).toEqual(['BigOrders']);
      expect(names('macro')).toEqual(['Welcome']);
      expect(names('module')).toEqual(['Helpers']);
      expect(db.prepare('SELECT Name, Country FROM Customers ORDER BY ID').all()).toEqual([{ Name: 'Ada', Country: 'France' }, { Name: 'Bruno', Country: 'Belgium' }]);
      expect(db.prepare('SELECT Total FROM Orders ORDER BY ID').all()).toEqual([{ Total: 120 }, { Total: 99.5 }]);
    } finally { db.close(); }
  });

  it('the reference is the description the program is made of (UPDATE_CLI_DOCS=1 rewrites it)', () => {
    const wanted = `\n${referenceMarkdown()}\n`;
    if (process.env.UPDATE_CLI_DOCS === '1') {
      const crlf = fs.readFileSync(docPath, 'utf8').includes('\r\n');
      const next = doc.replace(/<!-- reference:start -->[\s\S]*<!-- reference:end -->/, `<!-- reference:start -->${wanted}<!-- reference:end -->`);
      fs.writeFileSync(docPath, crlf ? next.replace(/\n/g, '\r\n') : next);
      return;
    }
    expect(between(doc, '<!-- reference:start -->', '<!-- reference:end -->'), 'paste referenceMarkdown() of src/cli/help.ts between the markers: UPDATE_CLI_DOCS=1 npx vitest run src/cli/docs.test.ts').toBe(wanted);
  });

  it('the example of every operation runs, one after the other, over the tables of the small example', async () => {
    const png = tmp().replace('x.basecraft', 'logo.png');
    fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
    const orders = { op: 'table.create', name: 'Orders', fields: [{ name: 'ID', type: 'autoNumber' }, { name: 'CustomerID', type: 'number', numberSize: 'longInteger' }, { name: 'Total', type: 'currency' }] };
    const order = ['table.create', 'relation.create', 'rows.insert', 'query.create', 'form.create', 'report.create', 'macro.create', 'module.create', 'resource.add'];
    expect(Object.keys(EXAMPLES).sort()).toEqual([...order].sort());
    const ops = order.flatMap((id) => (id === 'relation.create' ? [orders, EXAMPLES[id]!] : id === 'resource.add' ? [{ ...EXAMPLES[id], file: png }] : [EXAMPLES[id]!]));
    const p = tmp();
    const a = io();
    await run(['new', p], a.io);
    const r = await applyScript(p, ops as never, CANON);
    expect(r).toMatchObject({ ok: true });
    for (const id of order) expect(doc, id).toContain(`### ${id}`);
  });

  it('every code the program gives is in the guide, and the links are there', () => {
    const codes = new Set<string>();
    for (const f of fs.readdirSync(__dirname)) {
      if (!/\.ts$/.test(f) || /\.test\.ts$/.test(f) || /^catalog/.test(f)) continue;
      for (const m of fs.readFileSync(path.join(__dirname, f), 'utf8').matchAll(/\b(?:fail|refuse)\(\s*[`'"]([\w.]+)[`'"]/g)) codes.add(m[1]!);
      for (const m of fs.readFileSync(path.join(__dirname, f), 'utf8').matchAll(/CliUsageError\([^)]*?'(\w+)'\)/g)) codes.add(m[1]!);
    }
    const missing = [...codes].filter((c) => !doc.includes(`\`${c}\``) && !['refused', 'internal'].includes(c) && !doc.includes(`\`${c.split('.')[0]}.<`));
    expect(missing).toEqual([]);
    expect(fs.readFileSync(path.join(root, 'README.md'), 'utf8')).toContain('docs/command-line.md');
    expect(fs.readFileSync(path.join(root, 'docs', 'images.md'), 'utf8')).toContain('command-line.md');
  });

  it('the options and commands the guide shows exist', async () => {
    for (const word of ['--json', '--lang', '--wait', '--quiet', 'BASECRAFT_LANG', '--extract']) expect(doc).toContain(word);
    const a = io();
    await run(['--help'], a.io);
    for (const word of ['--json', '--lang CODE', '--wait SECONDS', '--quiet']) expect(a.out.join('')).toContain(word);
  });
});

const cliBundle = path.join(root, 'out', 'cli', 'basecraft-cli.mjs');
const powershells = ['powershell.exe', 'pwsh'].filter((exe) => spawnSync(exe, ['-NoProfile', '-Command', 'exit 0']).status === 0);
describe.skipIf(!fs.existsSync(cliBundle) || powershells.length === 0)('the PowerShell examples of the guide, in every PowerShell this PC has', () => {
  const blocks = [...doc.matchAll(/```powershell\n([\s\S]*?)```/g)].map((m) => m[1]!);
  it.each(powershells)('%s', (exe) => {
    expect(blocks).toHaveLength(2);
    const dir = path.dirname(tmp());
    expect(spawnSync('node', [cliBundle, 'new', path.join(dir, 'notes.basecraft')]).status).toBe(0);
    const script = blocks.map((b) => b.replace(/C:\\path\\to\\BaseCraft\\out\\cli\\basecraft-cli\.mjs/, cliBundle)).join('\n');
    const file = path.join(dir, 'guide.ps1');
    fs.writeFileSync(file, script);
    const r = spawnSync(exe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { cwd: dir, encoding: 'utf8' });
    expect(r.stderr.replace(/^[0-9]+.[0-9]+ operations\s*$/gm, '').trim()).toBe('');   // a progress line after 2 s, on a busy PC
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, applied: 2 });
    const db = new DatabaseSync(path.join(dir, 'notes.basecraft'), { readOnly: true });
    try { expect(db.prepare('SELECT Text FROM Notes').all()).toEqual([{ Text: 'hello' }]); } finally { db.close(); }
  });
});
