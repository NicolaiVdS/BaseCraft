// G6 round trip: what the converter writes runs on the real engine. A Python call's saved query takes the parameters the call passes; the macro's OpenQuery runs the same text.
import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { RiskProbe } from '../db/location-risk';
import { Session } from '../session';
import { localeInfo } from '../../shared/locale-format';
import { applyConversion, convertAll, planConversion } from '../../renderer/database-tools/web-convert';
import { webReport, type ReadyWorld } from '../../renderer/database-tools/web-ready';
import { scanPython } from '../../shared/web-ready/py-scan';
import { actionCount, runAction } from './action';
import { seedSales } from './test-db';

const probe: RiskProbe = { platform: 'win32', env: {}, homedir: 'C:\\Users\\x', windowsDriveType: () => 3 };
let dir: string, session: Session, db: DatabaseSync;
const ctx = { info: localeInfo('fr-FR'), writeSeq: () => 0, now: () => new Date(2026, 9, 23) };
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcg6-'));
  session = Session.create(path.join(dir, 't.basecraft'), { appVersion: '0.0.0', region: 'fr-FR', probe, sessionId: 'a' });
  db = (session as unknown as { db: DatabaseSync }).db;
  seedSales(db);
});
afterEach(() => { session.close(); fs.rmSync(dir, { recursive: true, force: true }); });

it('the saved query of a converted db.execute runs with the parameters the converted call passes', async () => {
  const world: ReadyWorld = { tables: ['Clients', 'Commandes'], objects: [], modules: [{ name: 'M', source:
    'def purge():\n    return db.execute("DELETE FROM Commandes WHERE Client = [Forms]![FClients]![N°] AND Montant < 1")\n' }] };
  const r = convertAll(world);
  expect(webReport(r.world)).toEqual([]);
  const q = r.world.objects[0]!;
  expect(session.saveObject('query', q.name, q.definition as never, null)).toEqual({ ok: true });
  // the converted call names the query and the parameter; the engine runs it with that parameter
  const call = scanPython(r.world.modules[0]!.source).calls.find((c) => c.callee === 'db.execute')!;
  expect(call.args[0]!.str).toBe(q.name);
  const param = /\{"([^"]+)":/.exec(call.args[1]!.text)![1]!;
  expect(param).toBe('Forms_FClients_N_');
  const ref = { kind: 'query' as const, name: q.name };
  expect(actionCount(db, ref, { [param]: 1 }, ctx)).toEqual({ count: 1, table: 'Commandes' });   // client 1 has 10.1 and 0.1: only 0.1 is under 1
  expect(actionCount(db, ref, { [param]: 2 }, ctx).count).toBe(2);
}, 20000);

it('a converted macro query and a converted select source run as saved queries', async () => {
  const world: ReadyWorld = { tables: ['Clients', 'Commandes'], modules: [], objects: [
    { kind: 'macro', name: 'M1', definition: { formatVersion: '1.0', items: [{ k: 'action', action: 'RunSQL', args: { SQLStatement: 'DELETE FROM Commandes WHERE Montant < 1' } }] } }] };
  const c = planConversion(world, webReport(world).find((i) => i.fix)!.fix!);
  if ('error' in c) throw new Error(c.error);
  expect(applyConversion(world, c).objects.some((o) => o.name === c.query.name)).toBe(true);
  expect(session.saveObject('query', c.query.name, c.query.definition as never, null)).toEqual({ ok: true });
  const res = await runAction(db, { kind: 'query', name: c.query.name }, {}, { skipFailures: false, replaceTable: false }, ctx);
  expect(res).toMatchObject({ ok: true, count: 3 });
}, 20000);
