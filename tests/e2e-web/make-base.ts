// Builds the web e2e's published base with BaseCraft's own code (node scripts/run-ts.mjs tests/e2e-web/make-base.ts <folder>):
// a table g1_clients on the PostgreSQL of BASECRAFT_WEB_PG_URL, linked in a front-end with an auto form, saved as demo.basecraftr.
import fs from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { Session } from '../../src/main/session';
import { systemProbe } from '../../src/main/db/location-risk';
import { autoForm, LABELS } from '../../src/shared/design/auto-form';

export default async function main([folder]: string[]) {
  const u = new URL(process.env.BASECRAFT_WEB_PG_URL!);
  const server = { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), tls: 'disable' as const };
  const password = decodeURIComponent(u.password);
  const c = new pg.Client({ ...server, password, ssl: false });
  await c.connect();
  await c.query(`DROP TABLE IF EXISTS g1_clients; CREATE TABLE g1_clients (id serial PRIMARY KEY, nom varchar(80), ville varchar(80));
    INSERT INTO g1_clients (nom, ville) VALUES ('Dupont','Lyon'),('Martin','Brest'),('Durand','Nantes')`);
  await c.end();
  fs.mkdirSync(folder!, { recursive: true });
  const front = join(folder!, 'demo.basecraft');
  for (const x of [front, `${front}r`, `${front}.lock`]) fs.rmSync(x, { force: true });
  const s = Session.create(front, { appVersion: '0.0.0', region: 'en-US', probe: systemProbe() });
  await s.inspectServer('postgresql', server, server.user, password);
  const link = await s.createServerLinks('postgresql', server, ['g1_clients']);
  if (!(link as { ok?: boolean }).ok) throw new Error(`link: ${JSON.stringify(link)}`);
  s.setCredential(s.serverKeys()[0]!, server.user, password);
  const ref = { kind: 'table', name: 'g1_clients' } as const;
  s.saveObject('form', 'F_Clients', autoForm(ref, 'g1_clients', await s.describeSource(ref), LABELS), null);
  await s.saveCopy(join(folder!, 'demo.basecraftr'));
  await s.close();
}
