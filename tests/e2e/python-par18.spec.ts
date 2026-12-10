// Parity batch 18: Python as DAO (find, move, record count, sort and filter, seek, transactions over several tables, errors with Access's number), forms and
// reports as collections, and the module editor (Run, procedures, error at its line, Compile, Find in all modules).
import { test, expect, type Page } from '@playwright/test'
import { createTable } from '../../src/main/db/schema'
import { insertRow } from '../../src/main/db/write-layer'
import { localeInfo } from '../../src/shared/locale-format'
import { f, t } from '../../src/shared/test-fixtures'
import { launchApp, seedBase } from './helpers'

type W = { __bcPython: { immediate(line: string): Promise<string> }; basecraft: { rows: { count(t: string): Promise<number>; page(t: string, r: { offset: number; limit: number }): Promise<{ rows: { values: unknown[] }[] }> } } }
const imm = (page: Page, line: string) => page.evaluate((l) => (window as unknown as W).__bcPython.immediate(l), line)
const rejection = (page: Page, line: string) =>
  page.evaluate(async (l) => { try { await (window as unknown as W).__bcPython.immediate(l); return null } catch (e) { return String((e as Error).message) } }, line)
const count = (page: Page, table: string) => page.evaluate((n) => (window as unknown as W).basecraft.rows.count(n), table)
const ready = (page: Page) => expect.poll(() => page.evaluate(() => (window as unknown as { basecraft: { base: { state(): Promise<unknown> } } }).basecraft.base.state().then(Boolean))).toBe(true)

const commandes = t('Commandes', [f('Id', 'autoNumber'), f('Client', 'shortText', { required: true }), f('Montant', 'currency')])
const archive = t('Archive', [f('Id', 'autoNumber'), f('Client', 'shortText')])

const seed = (name: string) => seedBase(name, async (db) => {
  createTable(db, commandes)
  createTable(db, archive)
  for (let i = 1; i <= 10; i++) await insertRow(db, commandes, { Client: `C${i}`, Montant: i * 10 }, localeInfo('en-US'))
})

test('Python recordsets as DAO: find, move, positions, record count, types, filter and sort, seek, get_rows, last_modified', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ args: [await seed('par18a')] })
  try {
    await ready(page)
    await imm(page, 'rs = db.open_recordset("SELECT * FROM Commandes ORDER BY Id")')
    // record_count is exact, always (DAO's counts what was reached)
    expect(await imm(page, '?(rs.record_count, len(rs), rs.type)')).toBe("(10, 10, 'dynaset')")
    await imm(page, 'rs.move_last()')
    expect(await imm(page, '?(rs.record_count, rs.absolute_position)')).toBe('(10, 9)')
    await imm(page, 'rs.move_first(); rs.find_first("[Montant] >= 30")')
    expect(await imm(page, '?(rs.no_match, rs["Client"])')).toBe("(False, 'C3')")
    await imm(page, 'rs.find_next("[Montant] >= 30")')
    expect(await imm(page, '?rs["Client"]')).toBe('C4')
    await imm(page, 'rs.find_previous("[Montant] < 40")')
    expect(await imm(page, '?rs["Client"]')).toBe('C3')
    await imm(page, 'rs.find_last("[Montant] >= 30")')
    expect(await imm(page, '?rs["Client"]')).toBe('C10')
    await imm(page, 'rs.find_next("[Montant] >= 30")')          // none after the last: no_match, the cursor stays
    expect(await imm(page, '?(rs.no_match, rs["Client"])')).toBe("(True, 'C10')")
    await imm(page, 'rs.move_first(); rs.move(3)')
    expect(await imm(page, '?(rs["Client"], rs.absolute_position)')).toBe("('C4', 3)")
    await imm(page, 'rs.move(-1)')
    expect(await imm(page, '?rs["Client"]')).toBe('C3')
    await imm(page, 'rs.move(100)')
    expect(await imm(page, '?rs.eof')).toBe('True')
    expect(await imm(page, '?db.open_recordset("Commandes").type')).toBe('table')
    // snapshot and forward only are read-only
    expect(await rejection(page, 'r = db.open_recordset("Commandes", type="snapshot"); r.edit()')).toMatch(/snapshot|read/i)
    expect(await imm(page, '?db.open_recordset("Commandes", type=4).type')).toBe('snapshot')
    // Filter and Sort apply to the recordset open_recordset() opens
    await imm(page, 'rs.filter = "[Montant] > 60"; rs.sort = "Montant DESC"; r2 = rs.open_recordset()')
    expect(await imm(page, '?(len(r2), r2["Client"])')).toBe("(4, 'C10')")
    expect(await rejection(page, 'db.open_recordset("Commandes", sort="Nope")')).toBeTruthy()
    // clone: a cursor of its own
    await imm(page, 'rs.move_first(); c = rs.clone(); c.move_last()')
    expect(await imm(page, '?(rs["Client"], c["Client"])')).toBe("('C1', 'C10')")
    // seek on a table recordset by its index
    await imm(page, 't = db.open_recordset("Commandes"); t.index = "PrimaryKey"; t.seek("=", 4)')
    expect(await imm(page, '?(t.no_match, t["Client"])')).toBe("(False, 'C4')")
    await imm(page, 't.seek(">", 4)')
    expect(await imm(page, '?t["Client"]')).toBe('C5')
    await imm(page, 't.seek("<=", 0)')
    expect(await imm(page, '?t.no_match')).toBe('True')
    // add_new leaves the cursor where it was; last_modified goes to the new record
    await imm(page, 'rs.move_first(); rs.add_new(); rs["Client"] = "NEW"; rs["Montant"] = 1; rs.update()')
    expect(await imm(page, '?rs["Client"]')).toBe('C1')
    await imm(page, 'rs.bookmark = rs.last_modified')
    expect(await imm(page, '?rs["Client"]')).toBe('NEW')
    // get_rows: the next rows as lists, the cursor after them
    await imm(page, 'rs.move_first()')
    expect(await imm(page, '?(rs.get_rows(2), rs["Client"])')).toBe("([[1, 'C1', 10], [2, 'C2', 20]], 'C3')")
    // field types and sizes
    expect(await imm(page, '?[(d.name, d.dao_type, d.size) for d in rs.field_defs][1]')).toBe("('Client', 10, 255)")
    // execute: records_affected; fail_on_error off skips what fails
    expect(await imm(page, '?db.execute("UPDATE Commandes SET Montant = Montant + 0 WHERE Id <= 4")')).toBe('4')
    expect(await imm(page, '?db.records_affected')).toBe('4')
  } finally { await app.close() }
})

test('Python transactions: several tables, nested as DAO, rules still apply, rolled back when the script ends', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ args: [await seed('par18b')] })
  try {
    await ready(page)
    // commit keeps both tables, rollback undoes both
    await imm(page, 'db.begin_trans(); db.execute("INSERT INTO Archive (Client) VALUES (\'x\')"); db.execute("DELETE FROM Commandes WHERE Id = 1"); db.rollback()')
    expect([await count(page, 'Archive'), await count(page, 'Commandes')]).toEqual([0, 10])
    await imm(page, 'with transaction():\n    db.execute("INSERT INTO Archive (Client) VALUES (\'y\')")\n    db.execute("DELETE FROM Commandes WHERE Id = 1")')
    expect([await count(page, 'Archive'), await count(page, 'Commandes')]).toEqual([1, 9])
    // a block that raises is rolled back and the error goes on
    expect(await rejection(page, 'with transaction():\n    db.execute("DELETE FROM Commandes")\n    raise ValueError("stop")')).toMatch(/stop/)
    expect(await count(page, 'Commandes')).toBe(9)
    // nested: an inner rollback undoes its level only; an inner commit follows an outer rollback
    await imm(page, 'db.begin_trans(); db.execute("INSERT INTO Archive (Client) VALUES (\'1\')"); db.begin_trans(); db.execute("INSERT INTO Archive (Client) VALUES (\'2\')"); db.rollback(); db.commit_trans()')
    expect(await count(page, 'Archive')).toBe(2)
    await imm(page, 'db.begin_trans(); db.execute("INSERT INTO Archive (Client) VALUES (\'3\')"); db.begin_trans(); db.execute("INSERT INTO Archive (Client) VALUES (\'4\')"); db.commit_trans(); db.rollback()')
    expect(await count(page, 'Archive')).toBe(2)
    // the rules apply inside: Required is refused, the transaction goes on
    expect(await rejection(page, 'with transaction():\n    db.execute("INSERT INTO Archive (Client) VALUES (\'ok\')")\n    db.open_recordset("Commandes").add({"Montant": 1})')).toMatch(/Client/)
    expect(await count(page, 'Archive')).toBe(2)
    // commit or rollback with nothing begun; the depth is DAO's 7
    const none = await rejection(page, 'db.commit_trans()')
    expect(none).toMatch(/transaction/i)
    expect(none).not.toMatch(/bc:/)
    expect(await imm(page, 'import basecraft\nn = 0\ntry:\n    for i in range(9):\n        db.begin_trans(); n += 1\nexcept basecraft.BaseCraftError as e:\n    print(n, e.number)\nfinally:\n    [db.rollback() for _ in range(n)]')).toBe('')
    expect(await imm(page, '?n')).toBe('7')
    // left open when the script ends: rolled back
    await imm(page, 'db.begin_trans(); db.execute("DELETE FROM Archive")')
    await expect.poll(() => count(page, 'Archive')).toBe(2)
  } finally { await app.close() }
})

test('Python transactions: a write that is not from the script waits for the commit, in order, and the wait is told on the status bar', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ args: [await seed('par18gate')] })
  try {
    await ready(page)
    await imm(page, '1+1')
    // the script holds its transaction ~3 s; meanwhile a datasheet-like write (the renderer's own insert, not the script's) is asked
    await page.evaluate(() => {
      const w = window as unknown as { __bcPython: { immediate(l: string): Promise<string> }; basecraft: { rows: { insert(t: string, v: object): Promise<unknown> } }; __gate: { script: number; user: number; t0: number } }
      w.__gate = { script: 0, user: 0, t0: Date.now() }
      void w.__bcPython.immediate(['import time', 'db.begin_trans()', 'rs = db.open_recordset("Archive")', 'rs.add_new()', 'rs["Client"] = "script"', 'rs.update()', 'time.sleep(3)', 'db.commit_trans()'].join('\n')).then(() => { w.__gate.script = Date.now() - w.__gate.t0 })
      setTimeout(() => { void w.basecraft.rows.insert('Archive', { Client: 'user' }).then(() => { w.__gate.user = Date.now() - w.__gate.t0 }) }, 1500)
    })
    await expect(page.getByTestId('status-message')).toContainText(/script enregistre|script is saving/i, { timeout: 5000 })   // told after about a second of wait
    await expect.poll(() => page.evaluate(() => (window as unknown as { __gate: { user: number } }).__gate.user), { timeout: 20_000 }).toBeGreaterThan(0)
    const g = await page.evaluate(() => (window as unknown as { __gate: { script: number; user: number } }).__gate)
    expect(g.script).toBeGreaterThan(0)
    expect(g.user).toBeGreaterThanOrEqual(g.script - 50)                  // the other write ran after the script's commit
    await expect(page.getByTestId('status-message')).not.toContainText(/script enregistre|script is saving/i, { timeout: 5000 })
    expect(await imm(page, '?[r["Client"] for r in db.open_recordset("SELECT * FROM Archive ORDER BY Id")]')).toBe("['script', 'user']")
  } finally { await app.close() }
})

test('Python errors: sentence, Access number, a class to catch; an unknown word lists the known ones; forms and reports are collections', async () => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp({ args: [await seed('par18c')] })
  try {
    await ready(page)
    const e = await imm(page, 'import basecraft\ntry:\n    tempvars["l"] = [1, 2]\nexcept basecraft.InvalidArgumentError as x:\n    print(x.number, x.description)')
    expect(e).toBe('')
    const bad = await rejection(page, 'eval_expr("1/0")')
    expect(bad).not.toMatch(/bc:|divByZero/)
    await imm(page, 'import basecraft\ntry:\n    eval_expr("1/0")\nexcept basecraft.BaseCraftError as x:\n    r = (x.code, x.number)')
    expect(await imm(page, '?r')).toBe("('divByZero', 11)")
    const choice = await rejection(page, 'docmd.open_form("Nope", view="nxet")')
    expect(choice).toMatch(/nxet/)
    expect(choice).toMatch(/datasheet/)
    expect(choice).not.toMatch(/bc:/)
    expect(await imm(page, '?(len(forms), list(reports), "X" in reports)')).toBe('(0, [], False)')
    expect(await rejection(page, 'forms[0]')).toMatch(/IndexError|only 0 open/)
  } finally { await app.close() }
})

const RATIO_MAX = 5   // a record in a transaction costs 1.3 to 2.2 of these moves, on a quiet PC and on a busy one (the reference loop slows down with it)

test('Python speed: 10,000 records read and written one by one, alone and in a transaction; the first script of the session', async () => {
  test.setTimeout(400_000)
  const base = await seedBase('par18speed', async (db) => {
    createTable(db, commandes)
    const ins = db.prepare('INSERT INTO "Commandes" ("Client", "Montant") VALUES (?, ?)')
    db.exec('BEGIN')
    for (let i = 0; i < 10_000; i++) ins.run(`C${i}`, i)
    db.exec('COMMIT')
  })
  const { app, page } = await launchApp({ args: [base] })
  try {
    await ready(page)
    const t0 = Date.now()
    await imm(page, '1+1')
    const first = Date.now() - t0                      // Python starts: the first script of the session
    const timed = async (code: string) => { const s = Date.now(); await imm(page, code); return Date.now() - s }
    const alone = await timed(['rs = db.open_recordset("Commandes")', 'for _ in range(1000):', '    rs.edit()', '    rs["Montant"] = rs["Montant"] + 1', '    rs.update()', '    rs.move_next()'].join('\n'))   // 1,000 of the 10,000: scaled below
    const inTx = await timed('rs = db.open_recordset("Commandes")\nwith transaction():\n    while not rs.eof:\n        rs.edit()\n        rs["Montant"] = rs["Montant"] + 1\n        rs.update()\n        rs.move_next()')
    const readOnly = await timed('s = 0\nfor r in db.open_recordset("Commandes"):\n    s += r["Montant"]')
    // the reference loop of this very run: 1,000 moves that each read one record (one trip to the data, no write); a busy PC slows it as much as the loops below
    const ref = await timed(['rs = db.open_recordset("Commandes")', 'for _ in range(1000):', '    rs.move_next()', '    rs["Montant"]'].join('\n'))
    const perWrite = inTx / 10_000, perRead = ref / 1000
    console.log(`SPEED first script ${first} ms; 10,000 read+write alone ~${alone * 10} ms (1,000 took ${alone}); in a transaction ${inTx} ms; 10,000 read ${readOnly} ms; reference 1,000 moves ${ref} ms; a record in a transaction costs ${(perWrite / perRead).toFixed(1)} moves`)
    expect(await imm(page, '?db.open_recordset("Commandes")["Montant"]')).toBe('2')   // the first record was written twice (alone, then in the transaction)
    expect(inTx).toBeLessThan(alone * 10)                                          // a transaction is faster than a commit per record
    // edit + update + move is three trips and a save: it costs a few moves, whatever the speed of the PC; a lost cache or an extra trip per record shows as a ratio far above
    expect(perWrite).toBeLessThan(perRead * RATIO_MAX)
  } finally { await app.close() }
})
