// Parity batch 18: a dynaset keeps the keys of its records as DAO's does. A record another write makes leave its criteria stays in it and reads with its new
// values; one that comes to match is not seen. The expected values were measured in DAO on the same rows (DBEngine.120, throwaway file).
import { test, expect } from '@playwright/test'
import { createTable } from '../../src/main/db/schema'
import { f, t } from '../../src/shared/test-fixtures'
import { launchApp, seedBase } from './helpers'

type W = { __bcPython: { exec(c: string): Promise<void>; immediate(l: string): Promise<string> } }

test('a dynaset keeps the keys of its records: one that left its criteria stays, one that comes to match is not seen', async () => {
  test.setTimeout(120_000)
  const path = await seedBase('par18keyset', (db) => { createTable(db, t('T', [f('K', 'number', { primaryKey: true, fieldSize: 'long' } as never), f('N', 'number', { fieldSize: 'long' } as never), f('S', 'shortText')])) })
  const { app, page } = await launchApp({ args: [path] })
  try {
    await expect.poll(() => page.evaluate(() => (window as never as { basecraft: { base: { state(): Promise<unknown> } } }).basecraft.base.state().then(Boolean))).toBe(true)
    const code = [
      'import json',
      'def tab():',
      '    r = db.open_recordset("SELECT * FROM T ORDER BY K"); out = []',
      '    while not r.eof:',
      '        out.append((r["K"], r["N"])); r.move_next()',
      '    return out',
      'for k, n, sx in ((2, 20, "c"), (4, 20, "c"), (5, 30, "a"), (7, 30, "a")):',
      `    db.execute(f"INSERT INTO T (K, N, S) VALUES ({k}, {n}, '{sx}')")`,
      // the current record leaves the criteria: it stays current, reads and edits with its new values (DAO: 4/1031)
      'q = db.open_recordset("SELECT * FROM T WHERE K = 4 AND N < 40")',
      'db.execute("UPDATE T SET N = 1030 WHERE K = 4")',
      'a = (q["N"], q.eof)',
      'q.edit(); q["N"] = q["N"] + 1; q.update()',
      'b = (q["N"], q.eof)',
      // a record ahead leaves the criteria: the cursor still reaches it (DAO: Move(2) from 7 lands on 4) and Delete removes it
      'db.execute("UPDATE T SET N = 20 WHERE K = 4")',
      's = db.open_recordset("SELECT * FROM T WHERE N < 40 ORDER BY S, K")',
      's.move_next(); db.execute("UPDATE T SET N = 1020 WHERE K = 4"); s.move(2)',
      'c = (s["K"], s["N"]); s.delete()',
      // a record that comes to match is not seen by the recordset opened before (DAO: empty and stays empty)
      'e = db.open_recordset("SELECT * FROM T WHERE N > 5000")',
      'db.execute("UPDATE T SET N = 6000 WHERE K = 7")',
      'f = (e.eof, e.bof, e.record_count)',
      // its own add joins it, at the end
      'g = db.open_recordset("SELECT * FROM T WHERE K < 100 ORDER BY K")',
      'g.add_new(); g["K"] = 9; g["N"] = 1; g["S"] = "z"; g.update()',
      'g.move_last(); h = (g["K"], g.record_count)',
      '_r = json.dumps([a, b, c, f, h, tab()])',
    ].join('\n')
    await page.evaluate(async ([c]) => { const b = (window as unknown as W).__bcPython; await b.immediate('1'); await b.exec(c!) }, [code])
    const got = JSON.parse(await page.evaluate(() => (window as unknown as W).__bcPython.immediate('?_r')))
    expect(got).toEqual([[1030, false], [1031, false], [4, 1020], [true, true, 0], [9, 4], [[2, 20], [5, 30], [7, 6000], [9, 1]]])
  } finally { await app.close() }
})
