// The rights e2e's published base (node scripts/run-ts.mjs tests/e2e-web/make-rights-base.ts <folder>), on the PostgreSQL of BASECRAFT_WEB_PG_URL:
//   r_cust(id, name, phone, salary): read *, add sales, change *, delete boss, writable columns name and phone; forms FC (all rights) and FQ (on query Q_Cust: change only)
import fs from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { Session } from '../../src/main/session';
import { systemProbe } from '../../src/main/db/location-risk';
import { emptyWebApp } from '../../src/shared/web-app';

export default async function main([folder]: string[]) {
  const u = new URL(process.env.BASECRAFT_WEB_PG_URL!);
  const server = { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), tls: 'disable' as const };
  const password = decodeURIComponent(u.password);
  const c = new pg.Client({ ...server, password, ssl: false });
  await c.connect();
  await c.query(`DROP TABLE IF EXISTS r_cust; CREATE TABLE r_cust (id serial PRIMARY KEY, name varchar(80), phone varchar(40), salary int);
    INSERT INTO r_cust (name, phone, salary) VALUES ('Ann','1',100),('Bob','2',200),('Cy','3',300);`);
  await c.end();
  fs.mkdirSync(folder!, { recursive: true });
  const front = join(folder!, 'r.basecraft');
  for (const x of [front, `${front}r`, `${front}.lock`]) fs.rmSync(x, { force: true });
  const s = Session.create(front, { appVersion: '0.0.0', region: 'en-US', probe: systemProbe() });
  await s.inspectServer('postgresql', server, server.user, password);
  const link = await s.createServerLinks('postgresql', server, ['r_cust']);
  if (!(link as { ok?: boolean }).ok) throw new Error(`link: ${JSON.stringify(link)}`);
  s.setCredential(s.serverKeys()[0]!, server.user, password);
  const save = (kind: 'form' | 'query', name: string, def: unknown) => { const r = s.saveObject(kind, name, def as never, null) as unknown as { ok?: boolean; reason?: string }; if (r && r.ok === false) throw new Error(`${name}: ${r.reason}`); };
  const box = (name: string, top: number) => ({ kind: 'textBox', name, left: 1701, top, width: 2268, height: 340, props: { ControlSource: name } });
  const doc = (rs: object, controls: object[]) => ({ formatVersion: '1.0', recordSource: rs, props: { Width: 9072 }, sections: [{ kind: 'detail', height: 1500, props: {}, controls }] });
  save('query', 'Q_Cust', { formatVersion: '1.0', sql: 'SELECT id, name, salary FROM r_cust' });
  save('form', 'FC', doc({ kind: 'table', name: 'r_cust' }, [box('name', 100), box('phone', 500)]));
  save('form', 'FQ', doc({ kind: 'query', name: 'Q_Cust' }, [box('name', 100)]));
  s.saveWebApp({ ...emptyWebApp(), title: 'Rights', startForm: 'FC',
    forms: [{ name: 'FC', roles: ['*'], rights: { edit: true, add: true, delete: true } }, { name: 'FQ', roles: ['*'], rights: { edit: true, add: false, delete: false } }],
    tables: [{ name: 'r_cust', read: ['*'], insert: ['sales'], update: ['*'], delete: ['boss'], writeColumns: ['name', 'phone'] }],
    queries: [{ name: 'Q_Cust', roles: ['*'], kind: 'select' }] });
  await s.saveCopy(join(folder!, 'r.basecraftr'));
  await s.close();
}
