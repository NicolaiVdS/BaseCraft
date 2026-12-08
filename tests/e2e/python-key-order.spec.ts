// A recordset keeps its records in the order it had when a script first changed a key (a key that is the rowid): every record handled
// once, whatever the script does to the keys and the table meanwhile. Small tables and a page of 3: the same paths as thousands of records
// (the 1,100-record cases over a real base are in src/renderer/python/db-handlers-keys.test.ts). One application: starting Python is most of the time.
import { test, expect, type Page } from '@playwright/test';
import { saveObject } from '../../src/main/db/objects';
import { createTable } from '../../src/main/db/schema';
import { f, t } from '../../src/shared/test-fixtures';
import { inFile, launchApp, seedBase } from './helpers';

type W = { __bcPython: { immediate(line: string): Promise<string> } };
const imm = (page: Page, line: string) => page.evaluate(async (l) => { try { return await (window as unknown as W).__bcPython.immediate(l); } catch (e) { return 'ERR ' + String((e as Error).message).slice(0, 200); } }, line);
const codes = (p: string) => inFile<{ Code: number; Nom: string }>(p, 'SELECT Code, Nom FROM K ORDER BY Code');
const names = (s: string) => (s.match(/'k\d+'/g) ?? []).map((x) => x.slice(1, -1));
/** K emptied and filled with k1..kn (Code 1..n). */
const reset = (page: Page, n: number) => imm(page, `db.execute("DELETE FROM K")\nfor i in range(1, ${n} + 1):\n    db.execute("INSERT INTO K VALUES (" + str(i) + ", 'k" + str(i) + "')")\n`);

test('a recordset keeps its records in their order once a key is changed', async () => {
  test.setTimeout(150_000);
  const path = seedBase('kord', (db) => {
    createTable(db, t('K', [f('Code', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Nom', 'shortText')]));
    createTable(db, t('L', [f('Id', 'autoNumber'), f('N', 'number', { numberSize: 'longInteger' })]));
    db.exec('INSERT INTO L (N) VALUES (1), (2), (3), (4), (5), (6), (7), (8)');
    saveObject(db, 'query', 'QLow', { formatVersion: '1.0', sql: 'SELECT Code, Nom FROM K WHERE Code <= 6 ORDER BY Code DESC;' }, null);
    saveObject(db, 'query', 'QSort', { formatVersion: '1.0', sql: 'SELECT Code, Nom FROM K ORDER BY Nom DESC;' }, null);
  });
  const { app, page } = await launchApp({ args: [path] });
  try {
    await expect.poll(() => page.evaluate(() => (window as unknown as { basecraft: { base: { state(): Promise<unknown> } } }).basecraft.base.state().then(Boolean))).toBe(true);
    await imm(page, 'import basecraft.data as bd\nbd.PAGE = 3');

    // the iterator and the cursor, over pages of 3
    await reset(page, 8);
    await imm(page, 'n = 0\nfor r in db.open_recordset("K"):\n    n += 1\n    r.update({"Code": r["Code"] + 100000})\n');
    expect(await imm(page, '?n')).toBe('8');
    expect(codes(path).map((r) => r.Code)).toEqual(Array.from({ length: 8 }, (_, j) => 100001 + j));
    await imm(page, 'rs = db.open_recordset("K"); rs.move_first(); seen = []\nwhile not rs.eof:\n    seen.append(rs["Nom"]); rs.edit(); rs["Code"] = 1000000 - rs["Code"]; rs.update(); rs.move_next()\n');
    expect(await imm(page, '?(len(seen), len(set(seen)), seen[0], seen[-1])')).toBe("(8, 8, 'k1', 'k8')");
    expect(codes(path).map((r) => r.Code)).toEqual(Array.from({ length: 8 }, (_, j) => 899992 + j));

    // two recordsets on one table, one renumbering: b's bookmark taken before follows its record; nested loops
    await imm(page, `b = db.open_recordset("K"); b.find_first("Nom = 'k3'"); mark = b.bookmark`);
    await imm(page, 'for r in db.open_recordset("K"):\n    r.update({"Code": r["Code"] + 100})\n');
    await imm(page, 'b.bookmark = mark; b.edit(); b["Nom"] = "B3"; b.update()');
    expect(codes(path).filter((r) => r.Nom === 'B3').length).toBe(1);
    expect(codes(path).filter((r) => r.Nom === 'k3').length).toBe(0);
    await imm(page, 'outer = 0; inner = []\nfor r in db.open_recordset("K"):\n    outer += 1\n    if outer > 3:\n        break\n    r.update({"Code": r["Code"] + 100})\n    inner.append(sum(1 for x in db.open_recordset("K")) + sum(1 for x in db.open_recordset("L")))\n');
    expect(await imm(page, '?(outer, set(inner))')).toBe('(4, {16})');

    // deletes and inserts by db.execute inside the loop: no record twice or skipped, an added one not seen; move_last after the last was deleted
    await reset(page, 12);
    await imm(page, `seen = []\nrs = db.open_recordset("K"); rs.move_first()\nwhile not rs.eof:\n    nom = rs["Nom"]; seen.append(nom); i = int(nom[1:])\n    if i == 2 or i == 6:\n        db.execute("DELETE FROM K WHERE Nom = 'k" + str(i + 3) + "'")\n        db.execute("INSERT INTO K (Code, Nom) VALUES (" + str(9000000 + i) + ", 'new" + str(i) + "')")\n    rs.edit(); rs["Code"] = rs["Code"] + 100000; rs.update(); rs.move_next()\n`);
    expect(names(await imm(page, '?seen'))).toEqual(['k1', 'k2', 'k3', 'k4', 'k6', 'k7', 'k8', 'k10', 'k11', 'k12']);   // k5 and k9 deleted before they were reached
    expect(codes(path).filter((r) => r.Nom.startsWith('new')).length).toBe(2);
    await imm(page, `rs.move_first(); db.execute("DELETE FROM K WHERE Nom = 'k12'"); rs.move_last()`);
    expect(await imm(page, '?rs["Nom"]')).toBe('k11');

    // a query with a criterion and a sort, a sorted query: the records stay in their order after leaving the criterion
    await reset(page, 8);
    await imm(page, 'seen = []\nrs = db.open_recordset("QLow"); rs.move_first()\nwhile not rs.eof:\n    seen.append(rs["Nom"]); rs.edit(); rs["Code"] = rs["Code"] + 1000; rs.update(); rs.move_next()\n');
    expect(await imm(page, '?seen')).toBe("['k6', 'k5', 'k4', 'k3', 'k2', 'k1']");
    expect(codes(path).map((r) => r.Code)).toEqual([7, 8, 1001, 1002, 1003, 1004, 1005, 1006]);
    await imm(page, 'seen = []\nrs = db.open_recordset("QSort"); rs.move_first()\nwhile not rs.eof:\n    seen.append(rs["Nom"]); rs.edit(); rs["Code"] = 5000 - rs["Code"]; rs.update(); rs.move_next()\n');
    expect(await imm(page, '?seen')).toBe("['k8', 'k7', 'k6', 'k5', 'k4', 'k3', 'k2', 'k1']");
  } finally { await app.close(); }
});
