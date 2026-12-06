// The G3 web e2e's published base (node scripts/run-ts.mjs tests/e2e-web/make-g3-base.ts <folder>), built with BaseCraft's own code, on the PostgreSQL of BASECRAFT_WEB_PG_URL (admin login):
//   g3_clients  row-level security on writes: a login writes only its own rows (g3_alice, g3_bob); g3_reader and g3_svc read all; g3_reader holds no write grant
//   g3_orders   child of g3_clients (subform), g3_cities (combo, whitelist: read only), g3_log (written by Python event code)
// forms F_Clients (Python code behind, combo, subform F_Orders whose rights forbid deleting) and F_ViaQuery (bound to the saved query Q_Edit), saved queries Q_Edit (select) and
// Q_Move (action, parameters [V] Text and [Who] Long), and the whitelist of "Publish for web".
import fs from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { Session } from '../../src/main/session';
import { systemProbe } from '../../src/main/db/location-risk';
import type { ControlDef, DesignDoc } from '../../src/shared/design/model';
import { emptyWebApp } from '../../src/shared/web-app';

const box = (kind: ControlDef['kind'], name: string, top: number, props: Record<string, unknown> = {}, extra: Partial<ControlDef> = {}): ControlDef =>
  ({ kind, name, left: 1701, top, width: 2268, height: 340, props, ...extra });
const doc = (table: { kind: 'table' | 'query'; name: string }, controls: ControlDef[], height = 3400): DesignDoc =>
  ({ formatVersion: '1.0', recordSource: table, props: { Width: 9072 }, sections: [{ kind: 'detail', height, props: {}, controls }] });

const PY = [
  'def cmdLog_Click():', '    db.open_recordset("g3_log").add({"texte": "from python"})', '',
  'def cmdSql_Click():', '    db.execute("DELETE FROM g3_clients")', '',
].join('\n');

export default async function main([folder]: string[]) {
  const u = new URL(process.env.BASECRAFT_WEB_PG_URL!);
  const server = { host: u.hostname, port: Number(u.port), database: u.pathname.slice(1), user: decodeURIComponent(u.username), tls: 'disable' as const };
  const password = decodeURIComponent(u.password);
  const c = new pg.Client({ ...server, password, ssl: false });
  await c.connect();
  await c.query(`DROP TABLE IF EXISTS g3_orders, g3_clients, g3_cities, g3_log;
    DO $$ DECLARE r text; BEGIN
      FOREACH r IN ARRAY ARRAY['g3_alice','g3_bob','g3_reader','g3_svc'] LOOP IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', r, r || '-pw'); END IF; END LOOP;
    END $$;`);
  await c.query(`CREATE TABLE g3_clients (id serial PRIMARY KEY, nom varchar(80) NOT NULL, ville varchar(80), owner text NOT NULL DEFAULT current_user);
    INSERT INTO g3_clients (nom, ville, owner) VALUES ('Dupont','Lyon','g3_alice'),('Martin','Brest','g3_alice'),('Durand','Nantes','g3_bob');
    ALTER TABLE g3_clients ENABLE ROW LEVEL SECURITY;
    CREATE POLICY see ON g3_clients FOR SELECT USING (owner = current_user OR current_user IN ('g3_reader','g3_svc'));
    CREATE POLICY ins ON g3_clients FOR INSERT WITH CHECK (owner = current_user);
    CREATE POLICY upd ON g3_clients FOR UPDATE USING (owner = current_user) WITH CHECK (owner = current_user);
    CREATE POLICY del ON g3_clients FOR DELETE USING (owner = current_user);
    CREATE TABLE g3_orders (id serial PRIMARY KEY, client_id int NOT NULL REFERENCES g3_clients(id) ON DELETE CASCADE, produit varchar(80), qte int, prix numeric(8,2));
    INSERT INTO g3_orders (client_id, produit, qte, prix) VALUES (1,'Pommes',3,1.50),(1,'Poires',5,2.25),(2,'Kiwis',1,0.80);
    CREATE TABLE g3_cities (id serial PRIMARY KEY, ville varchar(80)); INSERT INTO g3_cities (ville) VALUES ('Lyon'),('Paris'),('Pau');
    CREATE TABLE g3_log (id serial PRIMARY KEY, texte varchar(200));
    GRANT SELECT, INSERT, UPDATE, DELETE ON g3_clients, g3_orders, g3_log TO g3_alice, g3_bob, g3_svc;
    GRANT SELECT ON g3_clients, g3_orders, g3_cities, g3_log TO g3_reader;
    GRANT SELECT ON g3_cities TO g3_alice, g3_bob, g3_svc;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO g3_alice, g3_bob, g3_svc;`);
  await c.end();
  fs.mkdirSync(folder!, { recursive: true });
  const front = join(folder!, 'g3.basecraft');
  for (const x of [front, `${front}r`, `${front}.lock`]) fs.rmSync(x, { force: true });
  const s = Session.create(front, { appVersion: '0.0.0', region: 'en-US', probe: systemProbe() });
  await s.inspectServer('postgresql', server, server.user, password);
  const link = await s.createServerLinks('postgresql', server, ['g3_clients', 'g3_orders', 'g3_cities', 'g3_log']);
  if (!(link as { ok?: boolean }).ok) throw new Error(`link: ${JSON.stringify(link)}`);
  s.setCredential(s.serverKeys()[0]!, server.user, password);
  const save = (kind: 'form' | 'module' | 'query', name: string, def: unknown) => { const r = s.saveObject(kind, name, def as never, null) as unknown as { ok?: boolean; reason?: string }; if (r && r.ok === false) throw new Error(`${name}: ${r.reason}`); };
  save('module', 'Form_F_Clients', { formatVersion: '1.0', source: PY, exports: [{ name: 'cmdLog_Click', params: [] }, { name: 'cmdSql_Click', params: [] }] });
  save('form', 'F_Orders', doc({ kind: 'table', name: 'g3_orders' }, [box('textBox', 'produit', 100, { ControlSource: 'produit', TabIndex: 0 }), box('textBox', 'qte', 500, { ControlSource: 'qte', TabIndex: 1 }), { ...box('textBox', 'prix', 100, { ControlSource: 'prix', TabIndex: 2 }), left: 4500, width: 1500 }], 1000));
  save('form', 'F_Clients', doc({ kind: 'table', name: 'g3_clients' }, [
    box('textBox', 'nom', 100, { ControlSource: 'nom', TabIndex: 0 }),
    box('comboBox', 'ville', 500, { ControlSource: 'ville', TabIndex: 1, RowSourceType: 'tableQuery', RowSource: 'Q_Cities' }),
    box('commandButton', 'cmdLog', 900, { Caption: 'Log', OnClick: '[Event Procedure]' }),
    { ...box('commandButton', 'cmdSql', 900, { Caption: 'Sql', OnClick: '[Event Procedure]' }), left: 4200, width: 900 },
    { kind: 'subform', name: 'Lignes', left: 100, top: 1400, width: 6000, height: 1500, props: { SourceObject: 'F_Orders', LinkMasterFields: 'id', LinkChildFields: 'client_id' } },
  ]));
  save('query', 'Q_Cities', { formatVersion: '1.0', sql: 'SELECT ville FROM g3_cities ORDER BY id' });
  save('query', 'Q_Edit', { formatVersion: '1.0', sql: 'SELECT id, nom, ville FROM g3_clients' });
  save('query', 'Q_Move', { formatVersion: '1.0', sql: 'PARAMETERS [V] Text, [Who] Long; UPDATE g3_clients SET ville = [V] WHERE id = [Who]' });
  save('form', 'F_ViaQuery', doc({ kind: 'query', name: 'Q_Edit' }, [box('textBox', 'nom', 100, { ControlSource: 'nom' })], 800));
  s.saveWebApp({ ...emptyWebApp(), title: 'G3', startForm: 'F_Clients',
    forms: [{ name: 'F_Clients', roles: ['*'], rights: { edit: true, add: true, delete: true } }, { name: 'F_Orders', roles: ['*'], rights: { edit: true, add: true, delete: false } },
      { name: 'F_ViaQuery', roles: ['*'], rights: { edit: true, add: false, delete: false } }],
    modules: [{ name: 'Form_F_Clients', roles: ['*'] }],
    tables: [{ name: 'g3_clients', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] }, { name: 'g3_orders', read: ['*'], insert: ['*'], update: ['*'], delete: ['*'] },
      { name: 'g3_cities', read: ['*'], insert: [], update: [], delete: [] }, { name: 'g3_log', read: ['*'], insert: ['*'], update: [], delete: [] }],
    queries: [{ name: 'Q_Cities', roles: ['*'], kind: 'select' }, { name: 'Q_Edit', roles: ['*'], kind: 'select' }, { name: 'Q_Move', roles: ['*'], kind: 'action' }] });
  await s.saveCopy(join(folder!, 'g3.basecraftr'));
  await s.close();
}
