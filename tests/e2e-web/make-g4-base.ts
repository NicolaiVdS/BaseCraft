// The G4 web e2e's published base (node scripts/run-ts.mjs tests/e2e-web/make-g4-base.ts <folder>), on the PostgreSQL of BASECRAFT_WEB_PG_URL (admin login):
//   g4_sales    row-level security on reads: a login sees its own rows (g4_alice 60 rows, g4_bob 3); g4_reader sees all
//   g4_plain    readable and published, but no published report is bound to it: nothing of it can be exported
//   g4_secret   in the database and in the link, NOT published
// report R_Sales (table g4_sales; pdf, csv, xlsx, xml, html), report R_Staff (g4_sales too, role `staff` only, csv), whitelist of "Publish for web".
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
const REPORT: DesignDoc = {
  formatVersion: '1.0', recordSource: { kind: 'table', name: 'g4_sales' },
  props: { Width: 10772, pageSetup: { orientation: 'portrait', margins: { top: 567, right: 567, bottom: 567, left: 567 } } },
  sections: [
    section('reportHeader', 1134, [box('label', 'Titre', 0, 283, 6000, { Caption: 'Sales ledger G4' })]),
    section('pageHeader', 567, [box('label', 'E1', 0, 113, 3000, { Caption: 'Produit' }), box('label', 'E2', 3200, 113, 2268, { Caption: 'Montant', TextAlign: 'right' })]),
    section('detail', 340, [box('textBox', 'Produit', 0, 0, 3000, { ControlSource: 'produit' }), box('textBox', 'Montant', 3200, 0, 2268, { ControlSource: 'montant', Format: 'currency' })]),
    section('pageFooter', 567, [box('textBox', 'Numero_Page', 3118, 113, 4535, { ControlSource: '="Page " & [Page] & " of " & [Pages]', TextAlign: 'center' })]),
  ],
};

export default async function main([folder]: string[]) {
  const u = new URL(process.env.BASECRAFT_WEB_PG_URL!);
  const server = { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), tls: 'disable' as const };
  const password = decodeURIComponent(u.password);
  const c = new pg.Client({ ...server, password, ssl: false });
  await c.connect();
  await c.query(`DROP TABLE IF EXISTS g4_sales, g4_plain, g4_secret;
    DO $$ DECLARE r text; BEGIN
      FOREACH r IN ARRAY ARRAY['g4_alice','g4_bob','g4_reader','g4_svc'] LOOP IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', r, r || '-pw'); END IF; END LOOP;
    END $$;`);
  await c.query(`CREATE TABLE g4_sales (id serial PRIMARY KEY, produit varchar(80) NOT NULL, montant numeric(10,2), owner text NOT NULL DEFAULT current_user);
    INSERT INTO g4_sales (produit, montant, owner) SELECT 'Alice item ' || i, i * 1.5, 'g4_alice' FROM generate_series(1, 60) i;
    INSERT INTO g4_sales (produit, montant, owner) VALUES ('Bob item 1', 10, 'g4_bob'), ('Bob item 2', 20, 'g4_bob'), ('Bob item 3', 30, 'g4_bob');
    ALTER TABLE g4_sales ENABLE ROW LEVEL SECURITY;
    CREATE POLICY see ON g4_sales FOR SELECT USING (owner = current_user OR current_user IN ('g4_reader','g4_svc'));
    CREATE TABLE g4_plain (id serial PRIMARY KEY, note varchar(40)); INSERT INTO g4_plain (note) VALUES ('plain one');
    CREATE TABLE g4_secret (id serial PRIMARY KEY, secret varchar(40)); INSERT INTO g4_secret (secret) VALUES ('top secret');
    GRANT SELECT ON g4_sales, g4_plain, g4_secret TO g4_alice, g4_bob, g4_reader, g4_svc;`);
  await c.end();
  fs.mkdirSync(folder!, { recursive: true });
  const front = join(folder!, 'g4.basecraft');
  for (const x of [front, `${front}r`, `${front}.lock`]) fs.rmSync(x, { force: true });
  const s = Session.create(front, { appVersion: '0.0.0', region: 'en-US', probe: systemProbe() });
  await s.inspectServer('postgresql', server, server.user, password);
  const link = await s.createServerLinks('postgresql', server, ['g4_sales', 'g4_plain', 'g4_secret']);
  if (!(link as { ok?: boolean }).ok) throw new Error(`link: ${JSON.stringify(link)}`);
  s.setCredential(s.serverKeys()[0]!, server.user, password);
  const save = (kind: 'report', name: string, def: unknown) => { const r = s.saveObject(kind, name, def as never, null) as unknown as { ok?: boolean; reason?: string }; if (r && r.ok === false) throw new Error(`${name}: ${r.reason}`); };
  save('report', 'R_Sales', REPORT);
  save('report', 'R_Staff', REPORT);
  s.saveWebApp({ ...emptyWebApp(), title: 'G4',
    reports: [{ name: 'R_Sales', roles: ['*'], export: ['pdf', 'csv', 'xlsx', 'xml', 'html'] }, { name: 'R_Staff', roles: ['staff'], export: ['csv'] }],
    tables: [{ name: 'g4_sales', read: ['*'], insert: [], update: [], delete: [] }, { name: 'g4_plain', read: ['*'], insert: [], update: [], delete: [] }] });
  await s.saveCopy(join(folder!, 'g4.basecraftr'));
  await s.close();
}
