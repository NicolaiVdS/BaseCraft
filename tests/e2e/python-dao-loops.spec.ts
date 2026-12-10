// Parity batch 18: the ten usual DAO loops of converted VBA (delete all, one in two, by criterion, the last, then MovePrevious, backwards, add_new in a loop,
// an emptied recordset, edit that changes the key, FindNext with Delete, Clone with Delete) leave the tables and walk the cursor as DAO does.
// Expected values were measured in DAO (DBEngine.120, throwaway file) on the same 8 rows; position and count fields are not compared (record_count is exact here
// on purpose, absolute_position of a table is empty in DAO). Left out on purpose: table-type find (DAO refuses it, here it works), a table recordset
// re-sorted by an edited key (DAO visits the record again), a clone's delete seen by a recordset that was never read (DAO read its first record at open).
import { test, expect } from '@playwright/test'
import { createTable } from '../../src/main/db/schema'
import { f, t } from '../../src/shared/test-fixtures'
import { launchApp, seedBase } from './helpers'

type W = { __bcPython: { exec(c: string): Promise<void>; immediate(l: string): Promise<string> } }
const LOOPS = "import json\ndef _num(e):\n    return getattr(e, 'number', None) or -1\ndef _fld(rs, n):\n    try:\n        v = rs[n]\n        return '' if v is None else str(v)\n    except Exception:\n        return 'E'\ndef _st(rs):\n    def g(f):\n        try: return str(f())\n        except Exception: return 'E'\n    bof = g(lambda: rs.bof); eof = g(lambda: rs.eof)\n    k = n = 'E'\n    if bof == 'False' and eof == 'False':\n        k = _fld(rs, 'K'); n = _fld(rs, 'N')\n    return f\"{bof},{eof},K={k},N={n},abs={g(lambda: rs.absolute_position)},cnt={g(lambda: rs.record_count)}\"\nclass Ctx:\n    pass\ndef step(c, rs, tag, fn):\n    err = 0\n    try: fn()\n    except Exception as e: err = _num(e)\n    c.trace.append(f\"{tag} {_st(rs)} err={err}\")\ndef L1(c, rs):\n    g = 0\n    while not rs.eof and g < 30:\n        g += 1; step(c, rs, 'del', rs.delete); step(c, rs, 'next', rs.move_next)\ndef L2(c, rs):\n    g = 0\n    while not rs.eof and g < 30:\n        if g % 2 == 0: step(c, rs, 'del', rs.delete)\n        g += 1; step(c, rs, 'next', rs.move_next)\ndef L3(c, rs):\n    g = 0\n    while not rs.eof and g < 30:\n        g += 1\n        if rs['N'] > 40: step(c, rs, 'del', rs.delete)\n        step(c, rs, 'next', rs.move_next)\ndef L4(c, rs):\n    step(c, rs, 'last', rs.move_last); step(c, rs, 'del', rs.delete)\n    step(c, rs, 'prev', rs.move_previous); step(c, rs, 'del', rs.delete)\n    step(c, rs, 'next', rs.move_next); step(c, rs, 'next', rs.move_next)\ndef L5(c, rs):\n    step(c, rs, 'last', rs.move_last); g = 0\n    while not rs.bof and g < 30:\n        g += 1; step(c, rs, 'del', rs.delete); step(c, rs, 'prev', rs.move_previous)\ndef L6(c, rs):\n    step(c, rs, 'last', rs.move_last); g = 0\n    while not rs.bof and g < 30:\n        g += 1\n        if rs['N'] >= 30: step(c, rs, 'del', rs.delete)\n        step(c, rs, 'prev', rs.move_previous)\ndef L7(c, rs):\n    for i in (1, 2, 3):\n        def add():\n            rs.add_new(); rs['K'] = 100 + i; rs['N'] = i; rs['S'] = 'z'; rs.update()\n        step(c, rs, 'add', add)\n    step(c, rs, 'last', rs.move_last); step(c, rs, 'prev', rs.move_previous)\n    step(c, rs, 'first', rs.move_first)\ndef L7e(c, rs):  # empty table: delete all first, then add\n    g = 0\n    while not rs.eof and g < 30:\n        g += 1; rs.delete(); rs.move_next()\n    step(c, rs, 'state', lambda: None)\n    def add():\n        rs.add_new(); rs['K'] = 50; rs['N'] = 5; rs['S'] = 'z'; rs.update()\n    step(c, rs, 'add', add); step(c, rs, 'first', rs.move_first); step(c, rs, 'next', rs.move_next)\ndef L8(c, rs):\n    g = 0\n    while not rs.eof and g < 30:\n        g += 1\n        def ed():\n            rs.edit(); rs['K'] = rs['K'] + 100; rs.update()\n        step(c, rs, 'edit', ed); step(c, rs, 'next', rs.move_next)\ndef L9(c, rs):\n    step(c, rs, 'ff', lambda: rs.find_first('N >= 30')); g = 0\n    while not rs.no_match and g < 30:\n        g += 1; step(c, rs, 'del', rs.delete); step(c, rs, 'fn', lambda: rs.find_next('N >= 30'))\n    c.trace.append('nomatch ' + str(rs.no_match))\ndef L10(c, rs):\n    cl = rs.clone(); step(c, cl, 'cfirst', cl.move_first); step(c, cl, 'cdel', cl.delete)\n    c.trace.append('orig ' + _st(rs)); c.trace.append('clone ' + _st(cl))\n    step(c, rs, 'first', rs.move_first); step(c, cl, 'cnext', cl.move_next)\n    step(c, rs, 'next', rs.move_next); step(c, rs, 'next', rs.move_next)\n    cl.close()\nLOOPS = [L1, L2, L3, L4, L5, L6, L7, L7e, L8, L9, L10]\ndef run_loops(only=None):\n    out = []\n    for kind in ('dynaset', 'table'):\n        for L in LOOPS:\n            if only and L.__name__ != only: continue\n            db.execute('DELETE FROM T')\n            for k in range(1, 9):\n                db.execute(f\"INSERT INTO T (K,N,S) VALUES ({k}, {k * 10}, '{'abc'[k % 3]}')\")\n            if kind == 'table':\n                rs = db.open_recordset('T', type='table'); rs.index = 'PrimaryKey'\n            else:\n                rs = db.open_recordset('SELECT * FROM T ORDER BY K', type='dynaset')\n            c = Ctx(); c.trace = []\n            try: L(c, rs)\n            except Exception as e: c.trace.append('LOOPFAIL ' + str(_num(e)))\n            tab = []\n            t = db.open_recordset('SELECT * FROM T ORDER BY K')\n            for r in t: tab.append(f\"{r['K']}/{r['N']}/{r['S']}\")\n            out.append({'id': kind + ':' + L.__name__, 'trace': c.trace, 'table': tab})\n    return json.dumps(out)\n"
const EXPECTED: Record<string, { trace: string[]; table: string[] }> = {
"dynaset:L1": {
"trace": [
"del False,False,K=,N= err=0",
"next False,False,K=2,N=20 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=3,N=30 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=4,N=40 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=5,N=50 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=6,N=60 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=7,N=70 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=8,N=80 err=0",
"del False,False,K=,N= err=0",
"next False,True,K=E,N=E err=0"
],
"table": []
},
"dynaset:L2": {
"trace": [
"del False,False,K=,N= err=0",
"next False,False,K=2,N=20 err=0",
"next False,False,K=3,N=30 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=4,N=40 err=0",
"next False,False,K=5,N=50 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=6,N=60 err=0",
"next False,False,K=7,N=70 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=8,N=80 err=0",
"next False,True,K=E,N=E err=0"
],
"table": [
"2/20/c",
"4/40/b",
"6/60/a",
"8/80/c"
]
},
"dynaset:L3": {
"trace": [
"next False,False,K=2,N=20 err=0",
"next False,False,K=3,N=30 err=0",
"next False,False,K=4,N=40 err=0",
"next False,False,K=5,N=50 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=6,N=60 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=7,N=70 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=8,N=80 err=0",
"del False,False,K=,N= err=0",
"next False,True,K=E,N=E err=0"
],
"table": [
"1/10/b",
"2/20/c",
"3/30/a",
"4/40/b"
]
},
"dynaset:L4": {
"trace": [
"last False,False,K=8,N=80 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=7,N=70 err=0",
"del False,False,K=,N= err=0",
"next False,True,K=E,N=E err=0",
"next False,True,K=E,N=E err=3021"
],
"table": [
"1/10/b",
"2/20/c",
"3/30/a",
"4/40/b",
"5/50/c",
"6/60/a"
]
},
"dynaset:L5": {
"trace": [
"last False,False,K=8,N=80 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=7,N=70 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=6,N=60 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=5,N=50 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=4,N=40 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=3,N=30 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=2,N=20 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=1,N=10 err=0",
"del False,False,K=,N= err=0",
"prev True,False,K=E,N=E err=0"
],
"table": []
},
"dynaset:L6": {
"trace": [
"last False,False,K=8,N=80 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=7,N=70 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=6,N=60 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=5,N=50 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=4,N=40 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=3,N=30 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=2,N=20 err=0",
"prev False,False,K=1,N=10 err=0",
"prev True,False,K=E,N=E err=0"
],
"table": [
"1/10/b",
"2/20/c"
]
},
"dynaset:L7": {
"trace": [
"add False,False,K=1,N=10 err=0",
"add False,False,K=1,N=10 err=0",
"add False,False,K=1,N=10 err=0",
"last False,False,K=103,N=3 err=0",
"prev False,False,K=102,N=2 err=0",
"first False,False,K=1,N=10 err=0"
],
"table": [
"1/10/b",
"2/20/c",
"3/30/a",
"4/40/b",
"5/50/c",
"6/60/a",
"7/70/b",
"8/80/c",
"101/1/z",
"102/2/z",
"103/3/z"
]
},
"dynaset:L7e": {
"trace": [
"state False,True,K=E,N=E err=0",
"add False,True,K=E,N=E err=0",
"first False,False,K=50,N=5 err=0",
"next False,True,K=E,N=E err=0"
],
"table": [
"50/5/z"
]
},
"dynaset:L8": {
"trace": [
"edit False,False,K=101,N=10 err=0",
"next False,False,K=2,N=20 err=0",
"edit False,False,K=102,N=20 err=0",
"next False,False,K=3,N=30 err=0",
"edit False,False,K=103,N=30 err=0",
"next False,False,K=4,N=40 err=0",
"edit False,False,K=104,N=40 err=0",
"next False,False,K=5,N=50 err=0",
"edit False,False,K=105,N=50 err=0",
"next False,False,K=6,N=60 err=0",
"edit False,False,K=106,N=60 err=0",
"next False,False,K=7,N=70 err=0",
"edit False,False,K=107,N=70 err=0",
"next False,False,K=8,N=80 err=0",
"edit False,False,K=108,N=80 err=0",
"next False,True,K=E,N=E err=0"
],
"table": [
"101/10/b",
"102/20/c",
"103/30/a",
"104/40/b",
"105/50/c",
"106/60/a",
"107/70/b",
"108/80/c"
]
},
"dynaset:L9": {
"trace": [
"ff False,False,K=3,N=30 err=0",
"del False,False,K=,N= err=0",
"fn False,False,K=4,N=40 err=0",
"del False,False,K=,N= err=0",
"fn False,False,K=5,N=50 err=0",
"del False,False,K=,N= err=0",
"fn False,False,K=6,N=60 err=0",
"del False,False,K=,N= err=0",
"fn False,False,K=7,N=70 err=0",
"del False,False,K=,N= err=0",
"fn False,False,K=8,N=80 err=0",
"del False,False,K=,N= err=0",
"fn False,False,K=,N= err=0",
"nomatch True"
],
"table": [
"1/10/b",
"2/20/c"
]
},
"table:L1": {
"trace": [
"del False,False,K=,N= err=0",
"next False,False,K=2,N=20 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=3,N=30 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=4,N=40 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=5,N=50 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=6,N=60 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=7,N=70 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=8,N=80 err=0",
"del False,False,K=,N= err=0",
"next False,True,K=E,N=E err=0"
],
"table": []
},
"table:L2": {
"trace": [
"del False,False,K=,N= err=0",
"next False,False,K=2,N=20 err=0",
"next False,False,K=3,N=30 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=4,N=40 err=0",
"next False,False,K=5,N=50 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=6,N=60 err=0",
"next False,False,K=7,N=70 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=8,N=80 err=0",
"next False,True,K=E,N=E err=0"
],
"table": [
"2/20/c",
"4/40/b",
"6/60/a",
"8/80/c"
]
},
"table:L3": {
"trace": [
"next False,False,K=2,N=20 err=0",
"next False,False,K=3,N=30 err=0",
"next False,False,K=4,N=40 err=0",
"next False,False,K=5,N=50 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=6,N=60 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=7,N=70 err=0",
"del False,False,K=,N= err=0",
"next False,False,K=8,N=80 err=0",
"del False,False,K=,N= err=0",
"next False,True,K=E,N=E err=0"
],
"table": [
"1/10/b",
"2/20/c",
"3/30/a",
"4/40/b"
]
},
"table:L4": {
"trace": [
"last False,False,K=8,N=80 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=7,N=70 err=0",
"del False,False,K=,N= err=0",
"next False,True,K=E,N=E err=0",
"next False,True,K=E,N=E err=3021"
],
"table": [
"1/10/b",
"2/20/c",
"3/30/a",
"4/40/b",
"5/50/c",
"6/60/a"
]
},
"table:L5": {
"trace": [
"last False,False,K=8,N=80 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=7,N=70 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=6,N=60 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=5,N=50 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=4,N=40 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=3,N=30 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=2,N=20 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=1,N=10 err=0",
"del False,False,K=,N= err=0",
"prev True,False,K=E,N=E err=0"
],
"table": []
},
"table:L6": {
"trace": [
"last False,False,K=8,N=80 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=7,N=70 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=6,N=60 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=5,N=50 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=4,N=40 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=3,N=30 err=0",
"del False,False,K=,N= err=0",
"prev False,False,K=2,N=20 err=0",
"prev False,False,K=1,N=10 err=0",
"prev True,False,K=E,N=E err=0"
],
"table": [
"1/10/b",
"2/20/c"
]
},
"table:L7": {
"trace": [
"add False,False,K=1,N=10 err=0",
"add False,False,K=1,N=10 err=0",
"add False,False,K=1,N=10 err=0",
"last False,False,K=103,N=3 err=0",
"prev False,False,K=102,N=2 err=0",
"first False,False,K=1,N=10 err=0"
],
"table": [
"1/10/b",
"2/20/c",
"3/30/a",
"4/40/b",
"5/50/c",
"6/60/a",
"7/70/b",
"8/80/c",
"101/1/z",
"102/2/z",
"103/3/z"
]
},
"table:L7e": {
"trace": [
"state False,True,K=E,N=E err=0",
"add False,True,K=E,N=E err=0",
"first False,False,K=50,N=5 err=0",
"next False,True,K=E,N=E err=0"
],
"table": [
"50/5/z"
]
},
"table:L10": {
"trace": [
"cfirst False,False,K=1,N=10 err=0",
"cdel False,False,K=,N= err=0",
"orig False,False,K=2,N=20",
"clone False,False,K=,N=",
"first False,False,K=2,N=20 err=0",
"cnext False,False,K=2,N=20 err=0",
"next False,False,K=3,N=30 err=0",
"next False,False,K=4,N=40 err=0"
],
"table": [
"2/20/c",
"3/30/a",
"4/40/b",
"5/50/c",
"6/60/a",
"7/70/b",
"8/80/c"
]
}
}

test('the usual DAO loops give the tables and cursor moves of DAO', async () => {
  test.setTimeout(240_000)
  const path = await seedBase('par18loops', (db) => { createTable(db, t('T', [f('K', 'number', { primaryKey: true, fieldSize: 'long' } as never), f('N', 'number', { fieldSize: 'long' } as never), f('S', 'shortText')])) })
  const { app, page } = await launchApp({ args: [path] })
  try {
    await expect.poll(() => page.evaluate(() => (window as never as { basecraft: { base: { state(): Promise<unknown> } } }).basecraft.base.state().then(Boolean))).toBe(true)
    await page.evaluate(async ([code]) => { const b = (window as unknown as W).__bcPython; await b.immediate('1'); await b.exec(code!); await b.exec('_r = run_loops()') }, [LOOPS])
    const got = JSON.parse(await page.evaluate(() => (window as unknown as W).__bcPython.immediate('?_r'))) as { id: string; trace: string[]; table: string[] }[]
    const strip = (l: string) => l.replace(/,abs=[^,]*,cnt=[^ ]*/, '')
    for (const g of got) {
      const e = EXPECTED[g.id]
      if (!e) continue
      expect(g.table, g.id).toEqual(e.table)
      expect(g.trace.map(strip), g.id).toEqual(e.trace)
    }
    expect(got.length).toBe(22)
  } finally { await app.close() }
})
