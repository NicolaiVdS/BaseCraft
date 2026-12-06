// The G7 attack suite's published base (node scripts/run-ts.mjs tests/e2e-web/make-g7-base.ts <folder>), on the PostgreSQL of BASECRAFT_WEB_PG_URL (admin login):
//   g7_items   published: read for all, insert/update for `staff`, delete for `managers`; columns name (shown by report R_Items) and internal (NOT shown: an export must not carry it)
//   g7_mgr     published, read for `managers` only
//   g7_secret  in the database and in the link, NOT published
// report R_Items (g7_items; pdf, csv), report R_Mgr (managers; pdf), saved queries Q_Items (select), Q_Wipe (action, managers) and Q_Tag (action, staff).
import fs from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { Session } from '../../src/main/session';
import { systemProbe } from '../../src/main/db/location-risk';
import type { ControlDef, DesignDoc, SectionDef } from '../../src/shared/design/model';
import { emptyWebApp } from '../../src/shared/web-app';

const FONT = { FontName: 'Liberation Sans', FontSize: 10, BorderStyle: 'transparent' };
const box = (kind: 'label' | 'textBox', name: string, left: number, top: number, width: number, props: Record<string, unknown>): ControlDef =>
  ({ kind, name, left, top, width, height: 340, props: { ...FONT, ...props } });
const section = (kind: SectionDef['kind'], height: number, controls: ControlDef[]): SectionDef => ({ kind, height, props: {}, controls });
const report = (table: string): DesignDoc => ({
  formatVersion: '1.0', recordSource: { kind: 'table', name: table },
  props: { Width: 10772, pageSetup: { orientation: 'portrait', margins: { top: 567, right: 567, bottom: 567, left: 567 } } },
  sections: [section('pageHeader', 567, [box('label', 'E1', 0, 113, 3000, { Caption: 'Name' })]), section('detail', 340, [box('textBox', 'Name', 0, 0, 3000, { ControlSource: 'name' })])],
});

export default async function main([folder]: string[]) {
  const u = new URL(process.env.BASECRAFT_WEB_PG_URL!);
  const server = { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), tls: 'disable' as const };
  const password = decodeURIComponent(u.password);
  const c = new pg.Client({ ...server, password, ssl: false });
  await c.connect();
  await c.query(`DROP TABLE IF EXISTS g7_items, g7_mgr, g7_secret;
    DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'g7_svc') THEN CREATE ROLE g7_svc LOGIN PASSWORD 'g7_svc-pw'; END IF; END $$;`);
  await c.query(`CREATE TABLE g7_items (id serial PRIMARY KEY, name varchar(80) NOT NULL, internal varchar(80) NOT NULL DEFAULT 'INTERNAL-ONLY');
    INSERT INTO g7_items (name) SELECT 'item ' || i FROM generate_series(1, 30) i;
    CREATE TABLE g7_mgr (id serial PRIMARY KEY, note varchar(80)); INSERT INTO g7_mgr (note) VALUES ('managers only');
    CREATE TABLE g7_secret (id serial PRIMARY KEY, secret varchar(80)); INSERT INTO g7_secret (secret) VALUES ('top secret');
    GRANT SELECT, INSERT, UPDATE, DELETE ON g7_items, g7_mgr, g7_secret TO g7_svc; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO g7_svc;`);
  await c.end();
  fs.mkdirSync(folder!, { recursive: true });
  const front = join(folder!, 'g7.basecraft');
  for (const x of [front, `${front}r`, `${front}.lock`]) fs.rmSync(x, { force: true });
  const s = Session.create(front, { appVersion: '0.0.0', region: 'en-US', probe: systemProbe() });
  await s.inspectServer('postgresql', server, server.user, password);
  const link = await s.createServerLinks('postgresql', server, ['g7_items', 'g7_mgr', 'g7_secret']);
  if (!(link as { ok?: boolean }).ok) throw new Error(`link: ${JSON.stringify(link)}`);
  s.setCredential(s.serverKeys()[0]!, server.user, password);
  const save = (kind: 'report' | 'query', name: string, def: unknown) => { const r = s.saveObject(kind, name, def as never, null) as unknown as { ok?: boolean; reason?: string }; if (r && r.ok === false) throw new Error(`${name}: ${r.reason}`); };
  save('report', 'R_Items', report('g7_items'));
  save('report', 'R_Mgr', report('g7_mgr'));
  save('query', 'Q_Items', { formatVersion: '1.0', sql: 'SELECT id, name FROM g7_items' });
  save('query', 'Q_Wipe', { formatVersion: '1.0', sql: 'PARAMETERS [Pid] Long; DELETE FROM g7_items WHERE id = [Pid]' });
  save('query', 'Q_Tag', { formatVersion: '1.0', sql: "PARAMETERS [Pid] Long; UPDATE g7_items SET name = name WHERE id = [Pid]" });
  s.saveWebApp({ ...emptyWebApp(), title: 'G7',
    reports: [{ name: 'R_Items', roles: ['*'], export: ['pdf', 'csv'] }, { name: 'R_Mgr', roles: ['managers'], export: ['pdf'] }],
    tables: [{ name: 'g7_items', read: ['*'], insert: ['staff'], update: ['staff'], delete: ['managers'] }, { name: 'g7_mgr', read: ['managers'], insert: [], update: [], delete: [] }],
    queries: [{ name: 'Q_Items', roles: ['*'], kind: 'select' }, { name: 'Q_Wipe', roles: ['managers'], kind: 'action' }, { name: 'Q_Tag', roles: ['staff'], kind: 'action' }] });
  await s.saveCopy(join(folder!, 'g7.basecraftr'));
  await s.close();
}
