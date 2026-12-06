// The G2 web e2e's published base (node scripts/run-ts.mjs tests/e2e-web/make-g2-base.ts <folder> <app|db>), built with BaseCraft's own code:
// tables g2_clients (row-level security: each login sees its own rows; the service login sees all), g2_secret (only g2_alice may read it in the database)
// and g2_hidden (never whitelisted), linked with the admin login, a form, and the whitelist of "Publish for web".
import fs from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { Session } from '../../src/main/session';
import { systemProbe } from '../../src/main/db/location-risk';
import { autoForm, LABELS } from '../../src/shared/design/auto-form';
import { emptyWebApp } from '../../src/shared/web-app';

export default async function main([folder]: string[]) {
  const u = new URL(process.env.BASECRAFT_WEB_PG_URL!);
  const server = { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), tls: 'disable' as const };
  const password = decodeURIComponent(u.password);
  const c = new pg.Client({ ...server, password, ssl: false });
  await c.connect();
  await c.query(`DROP TABLE IF EXISTS g2_clients, g2_secret, g2_hidden;
    DO $$ DECLARE r text; BEGIN
      FOREACH r IN ARRAY ARRAY['g2_alice','g2_bob','g2_svc'] LOOP IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', r, r || '-pw'); END IF; END LOOP;
    END $$;`);
  await c.query(`CREATE TABLE g2_clients (id serial PRIMARY KEY, nom varchar(80), owner text NOT NULL DEFAULT current_user);
    INSERT INTO g2_clients (nom, owner) VALUES ('Dupont','g2_alice'),('Martin','g2_alice'),('Durand','g2_bob');
    ALTER TABLE g2_clients ENABLE ROW LEVEL SECURITY;
    CREATE POLICY mine ON g2_clients FOR SELECT USING (owner = current_user OR current_user = 'g2_svc');
    CREATE TABLE g2_secret (id serial PRIMARY KEY, note varchar(80)); INSERT INTO g2_secret (note) VALUES ('salaries');
    CREATE TABLE g2_hidden (id serial PRIMARY KEY, note varchar(80)); INSERT INTO g2_hidden (note) VALUES ('never published');
    GRANT SELECT ON g2_clients TO g2_alice, g2_bob, g2_svc; GRANT SELECT ON g2_secret TO g2_alice, g2_svc; GRANT SELECT ON g2_hidden TO g2_alice, g2_bob, g2_svc;`);
  await c.end();
  fs.mkdirSync(folder!, { recursive: true });
  const front = join(folder!, 'g2.basecraft');
  for (const x of [front, `${front}r`, `${front}.lock`]) fs.rmSync(x, { force: true });
  const s = Session.create(front, { appVersion: '0.0.0', region: 'en-US', probe: systemProbe() });
  await s.inspectServer('postgresql', server, server.user, password);
  const link = await s.createServerLinks('postgresql', server, ['g2_clients', 'g2_secret', 'g2_hidden']);
  if (!(link as { ok?: boolean }).ok) throw new Error(`link: ${JSON.stringify(link)}`);
  s.setCredential(s.serverKeys()[0]!, server.user, password);
  const ref = { kind: 'table', name: 'g2_clients' } as const;
  s.saveObject('form', 'F_Clients', autoForm(ref, 'g2_clients', await s.describeSource(ref), LABELS), null);
  s.saveWebApp({ ...emptyWebApp(), title: 'G2', startForm: 'F_Clients',
    forms: [{ name: 'F_Clients', roles: ['*'], rights: { edit: false, add: false, delete: false } }],
    tables: [{ name: 'g2_clients', read: ['*'], insert: [], update: [], delete: [] }, { name: 'g2_secret', read: ['managers'], insert: [], update: [], delete: [] }] });
  await s.saveCopy(join(folder!, 'g2.basecraftr'));
  await s.close();
}
