// D2 Task 6: Python recordsets and db.execute against a real base.
import { test, expect, type Page } from '@playwright/test'
import { createTable } from '../../src/main/db/schema'
import { insertRow } from '../../src/main/db/write-layer'
import { localeInfo } from '../../src/shared/locale-format'
import { f, t } from '../../src/shared/test-fixtures'
import { launchApp, seedBase } from './helpers'

type W = { __bcPython: { immediate(line: string): Promise<string> }; basecraft: { rows: { page(t: string, r: { offset: number; limit: number }): Promise<{ rows: { values: unknown[] }[] }> } } }
const imm = (page: Page, line: string) => page.evaluate((l) => (window as unknown as W).__bcPython.immediate(l), line)
const rejection = (page: Page, line: string) =>
  page.evaluate(async (l) => { try { await (window as unknown as W).__bcPython.immediate(l); return null } catch (e) { return String((e as Error).message) } }, line)
const rowsOf = (page: Page) => page.evaluate(() => (window as unknown as W).basecraft.rows.page('Commandes', { offset: 0, limit: 100 }).then((p) => p.rows.map((r) => r.values)))

const commandes = t('Commandes', [
  f('Id', 'autoNumber'), f('Client', 'shortText', { required: true }), f('Montant', 'currency'), f('Date', 'dateTime'), f('Payee', 'yesNo'),
])

test('Python recordsets: read, add/update/delete, execute, Required refusal, to_pandas', async () => {
  test.setTimeout(240_000)
  const base = await seedBase('pydb', async (db) => {
    createTable(db, commandes)
    for (const [c, m] of [['A', 10], ['B', 20.5], ['C', 30]] as const) await insertRow(db, commandes, { Client: c, Montant: m, Date: '2026-01-02', Payee: false }, localeInfo('en-US'))
  })
  const { app, page } = await launchApp({ args: [base] })
  try {
    await expect.poll(() => page.evaluate(() => (window as unknown as { basecraft: { base: { state(): Promise<unknown> } } }).basecraft.base.state().then(Boolean))).toBe(true)
    expect(await imm(page, '?sum(r["Montant"] for r in db.open_recordset("Commandes"))')).toBe('60.5')

    await imm(page, 'import datetime; rs = db.open_recordset("Commandes")')
    await imm(page, 'rs.add({"Client": "D", "Montant": 5, "Date": datetime.datetime(2026, 3, 4, 5, 6, 7), "Payee": True})')
    expect(await imm(page, '?len(db.open_recordset("Commandes"))')).toBe('4')
    expect(await imm(page, '?[r["Date"] for r in rs if r["Client"] == "D"][0]')).toContain('2026-03-04 05:06:07')
    expect(await imm(page, '?[r["Payee"] for r in rs if r["Client"] == "D"][0]')).toBe('True')
    expect(await imm(page, '?[r["Date"] for r in rs if r["Client"] == "A"][0]')).toContain('2026-01-02 00:00:00')
    await imm(page, 'for r in rs:\n    if r["Client"] == "A": r.update({"Montant": 11})')
    await imm(page, 'for r in rs:\n    if r["Client"] == "B": r.delete()')
    const rows = await rowsOf(page)
    expect(rows.map((r) => r[1])).toEqual(['A', 'C', 'D'])
    expect(rows[0][2]).toBe(11)

    expect(await imm(page, '?db.execute("UPDATE Commandes SET Payee = True")')).toBe('3')
    expect((await rowsOf(page)).every((r) => r[4] === -1 || r[4] === 1 || r[4] === true)).toBe(true)

    expect(await rejection(page, 'rs.add({"Montant": 1})')).toMatch(/Client/)
    expect(await imm(page, '?len(db.open_recordset("Commandes"))')).toBe('3')

    await imm(page, 'import pandas')
    expect(await imm(page, '?len(db.open_recordset("Commandes").to_pandas())')).toBe('3')
  } finally { await app.close() }
})

test('Python DAO-style cursor: edit/update/move_next, add_new, Required refusal keeps the edit open', async () => {
  test.setTimeout(240_000)
  const base = await seedBase('pydao', async (db) => {
    createTable(db, commandes)
    for (const [c, m] of [['A', 10], ['B', 20], ['C', 30]] as const) await insertRow(db, commandes, { Client: c, Montant: m, Date: '2026-01-02', Payee: false }, localeInfo('en-US'))
  })
  const { app, page } = await launchApp({ args: [base] })
  try {
    await expect.poll(() => page.evaluate(() => (window as unknown as { basecraft: { base: { state(): Promise<unknown> } } }).basecraft.base.state().then(Boolean))).toBe(true)
    await imm(page, 'rs = db.open_recordset("Commandes")')
    await imm(page, 'while not rs.eof:\n    rs.edit()\n    rs["Montant"] = rs["Montant"] * 2\n    rs.update()\n    rs.move_next()')
    expect((await rowsOf(page)).map((r) => r[2])).toEqual([20, 40, 60])
    expect(await imm(page, '?(rs.eof, rs.record_count)')).toBe('(True, 3)')
    await imm(page, 'rs.add_new()\nrs["Montant"] = 1')
    expect(await rejection(page, 'rs.update()')).toMatch(/Client/)
    await imm(page, 'rs.cancel_update()')
    expect(await imm(page, '?len(db.open_recordset("Commandes"))')).toBe('3')
    await imm(page, 'rs.move_first(); rs.delete(); rs.move_next()')
    expect((await rowsOf(page)).map((r) => r[1])).toEqual(['B', 'C'])
    expect(await imm(page, '?rs["Client"]')).toBe('B')
  } finally { await app.close() }
})

test('Python recordsets: a key that is the rowid changes, the cursor and the row stay on their record', async () => {
  test.setTimeout(240_000)
  const base = await seedBase('pykey', async (db) => {
    createTable(db, t('K', [f('Code', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Nom', 'shortText')]))
    db.exec(`INSERT INTO K (Code, Nom) VALUES (1, 'a'), (2, 'b'), (3, 'c')`)
  })
  const { app, page } = await launchApp({ args: [base] })
  try {
    await expect.poll(() => page.evaluate(() => (window as unknown as { basecraft: { base: { state(): Promise<unknown> } } }).basecraft.base.state().then(Boolean))).toBe(true)
    // the cursor: record a moves from 1 to 10 (the end of the order) and stays current; its next edit goes to it
    await imm(page, 'rs = db.open_recordset("K"); rs.move_first(); rs.edit(); rs["Code"] = 10; rs.update()')
    expect(await imm(page, '?(rs["Nom"], rs["Code"], rs.bookmark)')).toBe("('a', 10, 10)")
    await imm(page, 'rs.edit(); rs["Nom"] = "A"; rs.update()')
    // a row of a loop: its key changes, its second update goes to the same record
    await imm(page, 'r = next(iter(db.open_recordset("K")))\nr.update({"Code": 1})\nr.update({"Nom": "B"})')
    const rows = await page.evaluate(() => (window as unknown as W).basecraft.rows.page('K', { offset: 0, limit: 100 }).then((p) => p.rows.map((r) => r.values)))
    expect(rows).toEqual([[1, 'B'], [3, 'c'], [10, 'A']])
    // a bookmark of record A (10), kept while another recordset renumbers: A to 20, then c to 10; the bookmark stays on A
    await imm(page, 'rs = db.open_recordset("K"); rs.find_first("Code = 10"); mark = rs.bookmark')
    await imm(page, 'o = db.open_recordset("K"); o.find_first("Code = 10"); o.edit(); o["Code"] = 20; o.update(); o.find_first("Code = 3"); o.edit(); o["Code"] = 10; o.update()')
    await imm(page, 'rs.bookmark = mark; rs.edit(); rs["Nom"] = "AA"; rs.update()')
    expect(await page.evaluate(() => (window as unknown as W).basecraft.rows.page('K', { offset: 0, limit: 100 }).then((p) => p.rows.map((r) => r.values))))
      .toEqual([[1, 'B'], [10, 'c'], [20, 'AA']])
  } finally { await app.close() }
})

test('Python: action queries do not break the numbers a script holds, unless they renumber them; a cascade onto a child keyed by its foreign key is followed', async () => {
  test.setTimeout(240_000)
  const base = await seedBase('pykey2', async (db) => {
    createTable(db, t('K', [f('Code', 'number', { numberSize: 'longInteger', primaryKey: true }), f('Nom', 'shortText'), f('Done', 'yesNo')]))
    createTable(db, t('Log', [f('Id', 'autoNumber'), f('Txt', 'shortText')]))
    db.exec(`INSERT INTO K (Code, Nom, Done) VALUES (1, 'a', 0), (2, 'b', 0), (3, 'c', 0)`)
    db.exec(`CREATE TABLE D ("Ref" INTEGER PRIMARY KEY, "Info" TEXT, FOREIGN KEY ("Ref") REFERENCES "K" ("Code") ON UPDATE CASCADE); INSERT INTO D VALUES (1, 'x'), (2, 'y')`)
    db.exec('PRAGMA foreign_keys = ON')
  })
  const { app, page } = await launchApp({ args: [base] })
  const keys = () => page.evaluate(() => (window as unknown as W).basecraft.rows.page('K', { offset: 0, limit: 100 }).then((p) => p.rows.map((r) => r.values)))
  try {
    await expect.poll(() => page.evaluate(() => (window as unknown as { basecraft: { base: { state(): Promise<unknown> } } }).basecraft.base.state().then(Boolean))).toBe(true)
    // an INSERT in the loop, a row kept from the loop: both still work
    await imm(page, 'for row in db.open_recordset("K"):\n    db.execute("INSERT INTO Log (Txt) VALUES (\'x\')")\n    row.update({"Done": True})')
    expect((await keys()).map((r) => r[2])).toEqual([1, 1, 1])
    // a bookmark, an UPDATE of another table and of other fields of the same table, then back to the bookmark
    await imm(page, 'rs = db.open_recordset("K"); rs.find_first("Code = 2"); mark = rs.bookmark; db.execute("UPDATE Log SET Txt = \'y\'"); db.execute("UPDATE K SET Nom = Nom & \'!\'")')
    await imm(page, 'rs.move_first(); rs.bookmark = mark; rs.edit(); rs["Done"] = False; rs.update()')
    expect((await keys()).map((r) => [r[0], r[2]])).toEqual([[1, 1], [2, 0], [3, 1]])
    // an UPDATE of the key while the bookmark is held: it follows (2 -> 1002), the record that had 1 is not mistaken for it
    await imm(page, 'db.execute("UPDATE K SET Code = Code + 1000")')
    await imm(page, 'rs.bookmark = mark; rs.edit(); rs["Nom"] = "B"; rs.update()')
    expect((await keys()).map((r) => [r[0], r[1]])).toEqual([[1001, 'a!'], [1002, 'B'], [1003, 'c!']])
    // the cascade renumbered the children D 1 -> 1001, 2 -> 1002: a bookmark taken on D before a key change follows
    await imm(page, 'd = db.open_recordset("D"); d.find_first("Ref = 1002"); dm = d.bookmark; k = db.open_recordset("K"); k.find_first("Code = 1002"); k.edit(); k["Code"] = 5; k.update()')
    await imm(page, 'd.bookmark = dm; d.edit(); d["Info"] = "yy"; d.update()')
    expect(await page.evaluate(() => (window as unknown as W).basecraft.rows.page('D', { offset: 0, limit: 100 }).then((p) => p.rows.map((r) => r.values)))).toEqual([[5, 'yy'], [1001, 'x']])
  } finally { await app.close() }
})
