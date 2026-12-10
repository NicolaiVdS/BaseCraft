import { describe, expect, it } from 'vitest';
import { applyConversion, convertAll, parametrise, planConversion } from './web-convert';
import { webReport, type ReadyFix, type ReadyWorld } from './web-ready';
import { scanPython } from '../../shared/web-ready/py-scan';

const mod = (source: string): ReadyWorld => ({ tables: ['Clients', 'Commandes'], objects: [{ kind: 'query', name: 'qryDeleteClients', definition: { formatVersion: '1.0', sql: 'SELECT 1' } }], modules: [{ name: 'M', source }] });
const fixOf = (w: ReadyWorld, n = 0): ReadyFix => webReport(w).filter((i) => i.fix)[n]!.fix!;

describe('parametrise', () => {
  it('turns form and temp var references into named parameters with their Python value', () => {
    const p = parametrise('DELETE FROM Clients WHERE N = [Forms]![FClients]![N°] AND V = Forms!F!Ville AND T = [TempVars]!cut AND N = Forms!FClients![N°]');
    expect(p.sql).toBe('DELETE FROM Clients WHERE N = [Forms_FClients_N_] AND V = [Forms_F_Ville] AND T = [TempVars_cut] AND N = [Forms_FClients_N_]');
    expect(p.params).toEqual([{ name: 'Forms_FClients_N_', value: 'forms["FClients"]["N°"].value' }, { name: 'Forms_F_Ville', value: 'forms["F"]["Ville"].value' }, { name: 'TempVars_cut', value: 'tempvars["cut"]' }]);
  });
});

describe('Python conversion', () => {
  it('a constant db.execute becomes the saved query run by name, the original line is kept as a comment', () => {
    const w = mod('def purge():\n    n = db.execute("DELETE FROM Commandes WHERE Montant < 1")\n    return n\n');
    const c = planConversion(w, fixOf(w));
    if ('error' in c) throw new Error(c.error);
    expect(c.query).toMatchObject({ name: 'qryDeleteCommandes', reused: false, kind: 'action', definition: { sql: 'DELETE FROM Commandes WHERE Montant < 1' } });
    expect(c.edit.source).toBe('def purge():\n    # web: was n = db.execute("DELETE FROM Commandes WHERE Montant < 1")\n    n = db.execute("qryDeleteCommandes")\n    return n\n');
    expect(webReport(applyConversion(w, c))).toEqual([]);   // nothing left to report
  });
  it('form references become parameters passed by the call, with the original params kept', () => {
    const w = mod('def f():\n    db.execute("DELETE FROM Commandes WHERE Client = [Forms]![FClients]![N°]")\n    docmd.run_sql("UPDATE Clients SET Ville = [v] WHERE N = Forms!F!Id", {"v": "x"})\n');
    const r = convertAll(w);
    expect(r.done.map(({ c }) => c.query.name)).toEqual(['qryDeleteCommandes', 'qryUpdateClients']);
    expect(r.world.modules[0]!.source).toBe([
      'def f():', '    # web: was db.execute("DELETE FROM Commandes WHERE Client = [Forms]![FClients]![N°]")',
      '    db.execute("qryDeleteCommandes", {"Forms_FClients_N_": forms["FClients"]["N°"].value})',
      '    # web: was docmd.run_sql("UPDATE Clients SET Ville = [v] WHERE N = Forms!F!Id", {"v": "x"})',
      '    db.execute("qryUpdateClients", {**{"v": "x"}, "Forms_F_Id": forms["F"]["Id"].value})', ''].join('\n'));
    expect(webReport(r.world)).toEqual([]);
    expect(scanPython(r.world.modules[0]!.source).calls.filter((c) => c.callee === 'db.execute')).toHaveLength(2);
  });
  it('db.open_recordset with SELECT text opens the saved select query; an identical saved query is reused', () => {
    const w = mod('rs = db.open_recordset("SELECT * FROM Clients", None)\nrs2 = db.open_recordset("select * from clients")\n');
    const r = convertAll(w);
    expect(r.done.map(({ c }) => `${c.query.name}:${c.query.kind}:${c.query.reused}`)).toEqual(['qrySelectClients:select:false', 'qrySelectClients:select:true']);
    expect(r.world.modules[0]!.source).toContain('rs = db.open_recordset("qrySelectClients", None)');
  });
  it('a name taken by a table or query gets a number; SQL that does not parse is skipped; a moved call is refused', () => {
    const w = mod('db.execute("DELETE FROM Clients")\ndb.execute("DELETE FROM")\n');
    const r = convertAll(w);
    expect(r.done.map(({ c }) => c.query.name)).toEqual(['qryDeleteClients2']);
    expect(r.skipped.map((x) => x.error)).toEqual(['unparseable']);
    expect(planConversion({ ...w, modules: [{ name: 'M', source: '\n' + w.modules[0]!.source }] }, fixOf(w))).toEqual({ error: 'moved' });
  });
  it('does not comment after a backslash continuation (it would break the line)', () => {
    const w = mod('x = 1 + \\\n    db.execute("DELETE FROM Commandes")\n');
    const c = planConversion(w, fixOf(w));
    if ('error' in c) throw new Error(c.error);
    expect(c.edit.source).toBe('x = 1 + \\\n    db.execute("qryDeleteCommandes")\n');
  });
});

describe('macro and design conversion', () => {
  const world: ReadyWorld = { tables: ['Clients'], modules: [], objects: [
    { kind: 'macro', name: 'M1', definition: { formatVersion: '1.0', items: [{ k: 'if', branches: [{ cond: 'True', items: [{ k: 'action', action: 'RunSQL', args: { SQLStatement: 'DELETE FROM Clients WHERE N = [Forms]![F]![N]' } }] }] }] } },
    { kind: 'form', name: 'FSql', definition: { formatVersion: '1.0', recordSource: { kind: 'sql', sql: 'SELECT * FROM Clients' }, props: {}, sections: [{ kind: 'detail', height: 1, props: {}, controls: [{ kind: 'combo', name: 'P', props: { RowSource: 'SELECT N FROM Clients', RowSourceType: 'tableQuery' } }] }] } },
  ] };
  it('RunSQL becomes OpenQuery with the original as a comment item, in nested blocks too', () => {
    const r = convertAll(world);
    const m = r.world.objects.find((o) => o.name === 'M1')!.definition as { items: { branches: { items: unknown[] }[] }[] };
    expect(m.items[0]!.branches[0]!.items).toEqual([{ k: 'comment', text: 'RunSQL: DELETE FROM Clients WHERE N = [Forms]![F]![N]' }, { k: 'action', action: 'OpenQuery', args: { QueryName: 'qryDeleteClients' } }]);
    expect(r.world.objects.find((o) => o.name === 'qryDeleteClients')!.definition).toEqual({ formatVersion: '1.0', sql: 'DELETE FROM Clients WHERE N = [Forms]![F]![N]' });
  });
  it('a record source and a row source typed as SQL name the saved query', () => {
    const f = convertAll(world).world.objects.find((o) => o.name === 'FSql')!.definition as { recordSource: unknown; sections: { controls: { props: { RowSource: string } }[] }[] };
    expect(f.recordSource).toEqual({ kind: 'query', name: 'qrySelectClients' });
    expect(f.sections[0]!.controls[0]!.props.RowSource).toBe('qrySelectClients2');   // another SQL text (N only): another saved query
  });
});

describe('names of converted queries', () => {
  it('web-06: a SELECT over a saved query does not repeat the qry prefix', () => {
    const w: ReadyWorld = { tables: ['Orders'], modules: [], objects: [
      { kind: 'query', name: 'qryInvoiceLines', definition: { formatVersion: '1.0', sql: 'SELECT * FROM Orders' } },
      { kind: 'form', name: 'FQ', definition: { formatVersion: '1.0', recordSource: { kind: 'sql', sql: 'SELECT * FROM qryInvoiceLines' }, props: {}, sections: [] } },
    ] };
    expect((convertAll(w).world.objects.find((o) => o.name === 'FQ')!.definition as { recordSource: unknown }).recordSource).toEqual({ kind: 'query', name: 'qrySelectInvoiceLines' });
  });
});
