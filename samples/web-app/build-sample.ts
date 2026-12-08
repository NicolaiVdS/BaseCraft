// Builds the Help Desk sample web application (samples/web-app/README.md):
//   node scripts/run-ts.mjs samples/web-app/build-sample.ts <folder> [--convert]
// With BASECRAFT_WEB_PG_URL (postgresql://user:password@host:port/db) it runs seed.sql there, links the two tables and writes <folder>/helpdesk.basecraft (the design) and
// <folder>/helpdesk.basecraftr (the published copy, whitelist = webapp.json). The module and the form are written as an Access user would: SQL text in Python and a record source
// typed as SQL, which the web refuses. `--convert` applies the one-click conversions of "Publish for web" (SQL text to saved queries) before publishing.
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { Session } from '../../src/main/session';
import { systemProbe } from '../../src/main/db/location-risk';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { parseWebApp } from '../../src/shared/web-app';
import { convertAll } from '../../src/renderer/database-tools/web-convert';
import { webReport, type ReadyWorld } from '../../src/renderer/database-tools/web-ready';

const here = dirname(fileURLToPath(import.meta.url));
const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown> = {}, extra: Partial<ControlDef> = {}): ControlDef =>
  ({ kind, name, left: 1701, top, width: 2268, height: 340, props, ...extra });
const doc = (rs: { kind: 'table' | 'query' | 'sql'; name?: string; sql?: string }, controls: ControlDef[], height = 3400, kind: 'detail' = 'detail'): DesignDoc =>
  ({ formatVersion: '1.0', recordSource: rs as never, props: { Width: 9072 }, sections: [{ kind, height, props: {}, controls }] });

export const PYTHON = [
  'def closePending_Click():',
  '    """Close every ticket that is waiting."""',
  '    db.execute("UPDATE hd_tickets SET status = \'closed\' WHERE status = \'pending\'")',
  '    me.requery()', '',
  'def closeForCustomer_Click():',
  '    """Close the tickets of the customer shown on the form."""',
  '    db.execute("UPDATE hd_tickets SET status = \'closed\' WHERE customer_id = [Forms]![F_Tickets]![customer_id]")',
  '    me.requery()', '',
].join('\n');
const EXPORTS = [{ name: 'closePending_Click', params: [] }, { name: 'closeForCustomer_Click', params: [] }];

export default async function main(args: string[]): Promise<number> {
  const [folder] = args;
  if (!folder || !process.env.BASECRAFT_WEB_PG_URL) { console.error('usage: BASECRAFT_WEB_PG_URL=postgresql://user:pw@host:port/db node scripts/run-ts.mjs samples/web-app/build-sample.ts <folder> [--convert]'); return 2; }
  const u = new URL(process.env.BASECRAFT_WEB_PG_URL);
  const server = { host: u.hostname, port: Number(u.port || 5432), database: u.pathname.slice(1), user: decodeURIComponent(u.username), tls: 'disable' as const };
  const password = decodeURIComponent(u.password);
  const c = new pg.Client({ ...server, password, ssl: false });
  await c.connect();
  await c.query(fs.readFileSync(join(here, 'seed.sql'), 'utf8'));
  await c.end();
  fs.mkdirSync(folder, { recursive: true });
  const front = join(folder, 'helpdesk.basecraft');
  for (const x of [front, `${front}r`, `${front}.lock`]) fs.rmSync(x, { force: true });
  const s = Session.create(front, { appVersion: '0.0.0', region: 'en-US', probe: systemProbe() });
  await s.inspectServer('postgresql', server, server.user, password);
  const link = await s.createServerLinks('postgresql', server, ['hd_tickets', 'hd_customers']);
  if (!(link as { ok?: boolean }).ok) throw new Error(`link: ${JSON.stringify(link)}`);
  s.setCredential(s.serverKeys()[0]!, server.user, password);
  const objects: { kind: 'form' | 'report' | 'module' | 'query'; name: string; def: unknown }[] = [
    { kind: 'module', name: 'Form_F_Tickets', def: { formatVersion: '1.0', source: PYTHON, exports: EXPORTS } },
    { kind: 'form', name: 'F_Tickets', def: doc({ kind: 'table', name: 'hd_tickets' }, [
      box('textBox', 'title', 100, { ControlSource: 'title', TabIndex: 0 }), box('textBox', 'status', 500, { ControlSource: 'status', TabIndex: 1 }),
      box('textBox', 'priority', 900, { ControlSource: 'priority', TabIndex: 2 }), box('textBox', 'customer_id', 1300, { ControlSource: 'customer_id', TabIndex: 3 }),
      box('commandButton', 'closePending', 1800, { Caption: 'Close pending', OnClick: '[Event Procedure]' }),
      { ...box('commandButton', 'closeForCustomer', 1800, { Caption: 'Close customer', OnClick: '[Event Procedure]' }), left: 4200, width: 1800 },
    ]) },
    { kind: 'form', name: 'F_Open', def: doc({ kind: 'sql', sql: "SELECT id, title, status FROM hd_tickets WHERE status <> 'closed'" }, [box('textBox', 'title', 100, { ControlSource: 'title' })], 800) },
    { kind: 'report', name: 'R_Tickets', def: doc({ kind: 'table', name: 'hd_tickets' }, [box('textBox', 'title', 100, { ControlSource: 'title' }), box('textBox', 'status', 100, { ControlSource: 'status' }, { left: 4200 }),
      box('textBox', 'priority', 100, { ControlSource: 'priority' }, { left: 6500, width: 900 })], 600) },
  ];
  let final = objects;
  if (args.includes('--convert')) {
    const world: ReadyWorld = { tables: ['hd_tickets', 'hd_customers'], modules: [{ name: 'Form_F_Tickets', source: PYTHON }],
      objects: objects.filter((o) => o.kind !== 'module').map((o) => ({ kind: o.kind as 'form' | 'report', name: o.name, definition: o.def })) };
    const r = convertAll(world);
    if (r.skipped.length || webReport(r.world).length) throw new Error(`conversion left findings: ${JSON.stringify(webReport(r.world))}`);
    final = [{ kind: 'module', name: 'Form_F_Tickets', def: { formatVersion: '1.0', source: r.world.modules[0]!.source, exports: EXPORTS } },
      ...r.world.objects.map((o) => ({ kind: o.kind as 'form' | 'report' | 'query', name: o.name, def: o.definition }))];
  }
  for (const o of final) { const r = s.saveObject(o.kind, o.name, o.def as never, null) as unknown as { ok?: boolean; reason?: string }; if (r && r.ok === false) throw new Error(`${o.name}: ${r.reason}`); }
  const app = parseWebApp(JSON.parse(fs.readFileSync(join(here, 'webapp.json'), 'utf8')));
  // what --convert created is published to the same roles as the code that runs it
  for (const q of final.filter((o) => o.kind === 'query')) app.queries.push({ name: q.name, roles: ['*'], kind: /select/i.test((q.def as { sql: string }).sql.trim().slice(0, 6)) ? 'select' : 'action' });
  s.saveWebApp(app);
  await s.saveCopy(join(folder, 'helpdesk.basecraftr'));
  await s.close();
  return 0;
}
