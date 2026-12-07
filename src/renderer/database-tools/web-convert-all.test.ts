// "Convert all" of the web readiness report: every conversion planned before anything is written, then each query and each object written once.
import { describe, expect, it } from 'vitest';
import { emptyWebApp, type WebApp } from '../../shared/web-app';
import { convertAll, planOne, planWrites, runRoles } from './web-convert';
import { webReport, type ReadyWorld } from './web-ready';

const del = 'db.execute("DELETE FROM Commandes")';
const run = (sql: string) => ({ k: 'action', action: 'RunSQL', args: { SQLStatement: sql } });
const world: ReadyWorld = {
  tables: ['Clients', 'Commandes'],
  modules: [{ name: 'M', source: [del, del, 'db.execute("DELETE FROM")', del, ''].join('\n') }, { name: 'N', source: ['x = 1', del, ''].join('\n') }],
  objects: [{ kind: 'macro', name: 'Mac', definition: { formatVersion: '1.0', items: [run('DELETE FROM Commandes'), run('UPDATE Clients SET Nom = 1')] } }],
};

describe('convert all', () => {
  it('one saved query for the same SQL however many times it is found, each object written once with all its conversions', () => {
    const r = convertAll(world);
    expect(r.done.map(({ c }) => `${c.query.name}${c.query.reused ? ' reused' : ''}`)).toEqual(['qryDeleteCommandes', 'qryDeleteCommandes reused', 'qryDeleteCommandes reused', 'qryDeleteCommandes reused', 'qryDeleteCommandes reused', 'qryUpdateClients']);
    const w = planWrites(r);
    expect(w.queries).toEqual([
      { name: 'qryDeleteCommandes', definition: { formatVersion: '1.0', sql: 'DELETE FROM Commandes' } },
      { name: 'qryUpdateClients', definition: { formatVersion: '1.0', sql: 'UPDATE Clients SET Nom = 1' } }]);
    expect(w.objects.map((o) => `${o.kind}:${o.name}`)).toEqual(['module:M', 'module:N', 'macro:Mac']);
    expect(w.objects[0]!.source!.split('\n').filter((l) => l === 'db.execute("qryDeleteCommandes")')).toHaveLength(3);
    expect((w.objects[2]!.definition as { items: unknown[] }).items).toHaveLength(4); // each action and its comment
    expect(webReport(r.world).filter((i) => i.fix).map((i) => i.snippet)).toEqual(['db.execute("DELETE FROM")']); // what cannot be read stays as it was
  });

  it('each conversion names the place the report shows, not the one the conversions before it moved it to', () => {
    const r = convertAll(world);
    expect(r.done.map(({ item }) => `${item.object.name} ${item.line ?? item.where}`)).toEqual(['M 1', 'M 2', 'M 4', 'N 2', 'Mac #1 RunSQL', 'Mac #2 RunSQL']);
    expect(r.skipped.map(({ item, error }) => `${item.object.name} ${item.line} ${error}`)).toEqual(['M 3 unparseable']);
  });

  it('one finding alone gives the same kind of plan, or the reason it cannot be converted', () => {
    const items = webReport(world);
    expect(planWrites(planOne(world, items[0]!)).objects.map((o) => o.name)).toEqual(['M']);
    expect(planOne(world, items[2]!)).toMatchObject({ done: [], skipped: [{ error: 'unparseable' }] });
  });

  it('a query run by several objects is for the roles of all of them', () => {
    const roles: Record<string, string[]> = { M: ['sales'], N: ['sales', 'stock'], Mac: ['boss'] };
    expect(runRoles(convertAll(world), (o) => roles[o.name]!, false)).toEqual([{ name: 'qryDeleteCommandes', kind: 'action', roles: ['sales', 'stock', 'boss'] }, { name: 'qryUpdateClients', kind: 'action', roles: ['boss'] }]);
    expect(runRoles(convertAll(world), (o) => (o.name === 'N' ? ['*'] : roles[o.name]!), true)[0]!.roles).toEqual(['*']);
  });

  it('SQL that differs in a text value is another query; spaces and case elsewhere do not matter', () => {
    const names = (...sql: string[]) => convertAll({ tables: ['T'], objects: [], modules: [{ name: 'M', source: sql.map((q) => `db.execute(${JSON.stringify(q)})`).join('\n') }] }).done.map(({ c }) => c.query.name);
    expect(names("DELETE FROM T WHERE c = 'ABC'", "DELETE FROM T WHERE c = 'abc'", "delete  from [t] where C = 'ABC'", "DELETE FROM T WHERE c = 'a  b'", "DELETE FROM T WHERE c = 'a b'", "DELETE FROM T  WHERE C = 'ABC'"))
      .toEqual(['qryDeleteT', 'qryDeleteT2', 'qryDeletet3', 'qryDeleteT4', 'qryDeleteT5', 'qryDeleteT']);
  });

  it('keeps the line ends of the module', () => {
    const src = convertAll({ ...world, modules: [{ name: 'M', source: ['def a():', `    ${del}`, ''].join('\r\n') }], objects: [] }).world.modules[0]!.source;
    expect(src).toBe(['def a():', `    # web: was ${del}`, '    db.execute("qryDeleteCommandes")', ''].join('\r\n'));
  });

  it('a query that only unpublished objects run is not published; an unpublished object adds no role to the others', () => {
    expect(runRoles(convertAll(world), () => null, true)).toEqual([]);
    expect(runRoles(convertAll(world), () => [], true)).toEqual([]); // published to nobody
    expect(runRoles(convertAll(world), (o) => (o.name === 'N' ? ['stock'] : null), true)).toEqual([{ name: 'qryDeleteCommandes', kind: 'action', roles: ['stock'] }]);
  });

  it('a query that changes data goes to every account only when the user says so; a select query follows its code', () => {
    const all = () => ['*'];
    expect(runRoles(convertAll(world), all, false)).toEqual([]);
    expect(runRoles(convertAll(world), all, true).map((q) => `${q.name} ${q.roles}`)).toEqual(['qryDeleteCommandes *', 'qryUpdateClients *']);
    expect(runRoles(convertAll(world), (o) => (o.name === 'Mac' ? ['boss'] : ['*']), false).map((q) => `${q.name} ${q.roles}`)).toEqual(['qryDeleteCommandes boss', 'qryUpdateClients boss']); // the roles that are named stay
    const read: ReadyWorld = { tables: ['Clients'], objects: [], modules: [{ name: 'R', source: 'rs = db.open_recordset("SELECT * FROM Clients")' }] };
    expect(runRoles(convertAll(read), all, false)).toEqual([{ name: 'qrySelectClients', kind: 'select', roles: ['*'] }]);
  });

  it('a published module that runs a saved query nobody may run is reported, an unpublished one is not', () => {
    const w = convertAll(world).world;
    const app = (modules: string[], queries: string[]): WebApp => ({ ...emptyWebApp(), modules: modules.map((name) => ({ name, roles: ['*'] })), queries: queries.map((name) => ({ name, roles: ['*'], kind: 'action' as const })) });
    const missing = (a: WebApp) => webReport(w, a).filter((i) => i.code === 'notPublished').map((i) => i.object.name);
    expect(missing(app(['N'], []))).toEqual(['N']);
    expect(missing(app(['N'], ['QRYdeletecommandes']))).toEqual([]);
    expect(missing(app([], []))).toEqual([]);
  });
});
