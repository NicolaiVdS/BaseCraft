// Builds the multi-values web e2e's published base with BaseCraft's own code (node scripts/run-ts.mjs tests/e2e-web/make-mv-base.ts <folder> <rights>):
// two tables on the PostgreSQL of BASECRAFT_WEB_PG_URL (mv_clients, and mv_couleurs holding the values of a multivalued control), linked in a front-end with a form,
// the form's rights as given (`edit`, `add`, `none`), saved as mv.basecraftr with its whitelist.
import fs from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { Session } from '../../src/main/session';
import { systemProbe } from '../../src/main/db/location-risk';
import { openBaseFile } from '../../src/main/db/file-format';
import { saveWebApp } from '../../src/main/db/web-app';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { emptyWebApp } from '../../src/shared/web-app';

const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown>): ControlDef => ({ kind, name, left: 1701, top, width: 2268, height: 340, props });
const doc: DesignDoc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'mv_clients' }, props: { Width: 9072 },
  sections: [{ kind: 'detail', height: 1600, props: {}, controls: [box('textBox', 'nom', 100, { ControlSource: 'nom', TabIndex: 0 }),
    box('comboBox', 'Couleurs', 600, { MultiValues: { table: 'mv_couleurs', keys: [{ parent: 'id', child: 'id' }], value: 'couleur' }, RowSourceType: 'valueList', RowSource: 'a;b;c;d;e', TabIndex: 1 })] }] };

export default async function main([folder, rights]: string[]) {
  const u = new URL(process.env.BASECRAFT_WEB_PG_URL!);
  const server = { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), tls: 'disable' as const };
  const password = decodeURIComponent(u.password);
  const c = new pg.Client({ ...server, password, ssl: false });
  await c.connect();
  await c.query(`DROP TABLE IF EXISTS mv_couleurs; DROP TABLE IF EXISTS mv_clients;
    CREATE TABLE mv_clients (id serial PRIMARY KEY, nom varchar(80));
    CREATE TABLE mv_couleurs (id int NOT NULL, couleur varchar(50) NOT NULL, PRIMARY KEY (id, couleur));
    INSERT INTO mv_clients (nom) VALUES ('Client 1'), ('Client 2');
    INSERT INTO mv_couleurs VALUES (1, 'b'), (1, 'd'), (2, 'a')`);
  await c.end();
  fs.mkdirSync(folder!, { recursive: true });
  const front = join(folder!, 'mv.basecraft');
  for (const x of [front, `${front}r`, `${front}.lock`]) fs.rmSync(x, { force: true });
  const s = Session.create(front, { appVersion: '0.0.0', region: 'en-US', probe: systemProbe() });
  await s.inspectServer('postgresql', server, server.user, password);
  const link = await s.createServerLinks('postgresql', server, ['mv_clients', 'mv_couleurs']);
  if (!(link as { ok?: boolean }).ok) throw new Error(`link: ${JSON.stringify(link)}`);
  s.setCredential(s.serverKeys()[0]!, server.user, password);
  s.saveObject('form', 'F_Mv', doc, null);
  const target = join(folder!, 'mv.basecraftr');
  await s.saveCopy(target);
  await s.close();
  const db = openBaseFile(target, 'write', '0.0.0').db;
  const all = ['*'];
  saveWebApp(db, { ...emptyWebApp(), title: 'MV', startForm: 'F_Mv',
    forms: [{ name: 'F_Mv', roles: all, rights: { edit: rights === 'edit', add: rights === 'add', delete: false } }],
    tables: ['mv_clients', 'mv_couleurs'].map((name) => ({ name, read: all, insert: all, update: all, delete: all })) });
  db.close();
}
