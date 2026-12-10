import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  tables: { list: vi.fn() }, objects: { list: vi.fn(), get: vi.fn() },
  sources: { describe: vi.fn(), page: vi.fn(), save: vi.fn() },
  rows: { insert: vi.fn(), update: vi.fn(), delete: vi.fn() },
  queries: { runAction: vi.fn() },
  attachments: { list: vi.fn(), read: vi.fn(), saveTo: vi.fn() },
  app: { getSettings: vi.fn(async () => ({ region: 'en-US' })) },
}))
vi.mock('../bridge', () => ({ api }))
vi.mock('../i18n', () => ({
  i18n: { language: 'en', exists: (k: string) => /^dialog\.error\.(notFound|badArgument|notUpdatable|runSqlSelect|saveRefused|saveRefused_record)$/.test(k),
    t: (k: string, p?: Record<string, string>) => `${k}${p ? JSON.stringify(p) : ''}` },
}))
import { registerForm, type FormInstance } from '../form/form-instances'
import { dbHandlers } from './db-handlers'
import { noteRenumbered, noteRenumberedUnknown, renumberedSeq } from '../renumbered'
const bm = (table: unknown, n: number) => ({ $bm: n, seq: renumberedSeq(), table })

const fields = [{ name: 'Id', type: 'autoNumber', props: {} }, { name: 'Montant', type: 'currency', props: {} },
  { name: 'Date', type: 'dateTime', props: {} }, { name: 'Payee', type: 'yesNo', props: {} }]
const info = (over = {}) => ({ fields, updatable: true, parameters: [], ...over })
let h: ReturnType<typeof dbHandlers>
beforeEach(() => {
  vi.clearAllMocks()
  api.tables.list.mockResolvedValue([{ name: 'Commandes' }])
  api.objects.list.mockResolvedValue([{ name: 'RCommandes' }])
  api.sources.describe.mockResolvedValue(info())
  api.sources.page.mockResolvedValue({ rows: [], rowids: [], total: 3 })
  h = dbHandlers()
})
const open = async (src: string) => (await h['db.open']!([src, null])) as { handle: number; fields: { name: string; type: string }[]; updatable: boolean; total: number }

describe('db handlers', () => {
  it('open resolves a table, a query, SQL; unknown is notFound', async () => {
    const r = await open('commandes')
    expect(api.sources.describe).toHaveBeenLastCalledWith({ kind: 'table', name: 'Commandes' }, undefined)
    expect(r).toMatchObject({ fields: [{ name: 'Id', type: 'autoNumber' }, { name: 'Montant', type: 'currency' }, { name: 'Date', type: 'dateTime' }, { name: 'Payee', type: 'yesNo' }], updatable: true, total: 3 })
    await open('RCommandes')
    expect(api.sources.describe).toHaveBeenLastCalledWith({ kind: 'query', name: 'RCommandes' }, undefined)
    await open('SELECT * FROM Commandes')
    expect(api.sources.describe).toHaveBeenLastCalledWith({ kind: 'sql', sql: 'SELECT * FROM Commandes' }, undefined)
    await expect(h['db.open']!(['Nope', null])).rejects.toThrow(/notFound/)
  })

  it('a bookmark follows its record through the renumberings since it was read, never to the record that has its number now', async () => {
    const { handle } = await open('Commandes')
    api.sources.page.mockResolvedValue({ rows: [[1, 1, null, 0]], rowids: [1], total: 1 })
    const [mark] = ((await h['db.page']!([handle, 0, 1])) as { rowids: unknown[] }).rowids   // record a, number 1
    noteRenumbered('Commandes', 1, 10)                                                       // a: 1 -> 10
    noteRenumbered('commandes', 2, 1)                                                        // b: 2 -> 1
    api.sources.page.mockResolvedValue({ rows: [[1, 1, null, 0], [10, 1, null, 0]], rowids: [1, 10], total: 2 })
    expect(await h['db.find']!([handle, null, mark])).toBe(1)                                // a, at 10: not b at 1
    api.rows.update.mockResolvedValue({ ok: true, rowid: 10, values: [] })
    await h['db.save']!([handle, mark, { Montant: 5 }])
    expect(api.rows.update).toHaveBeenLastCalledWith('Commandes', 10, { Montant: 5 }, undefined, true) // Python writes the text exactly
    noteRenumberedUnknown('Commandes')                                                       // too many to list: not followed
    expect(await h['db.find']!([handle, null, mark])).toBeNull()
    await expect(h['db.save']!([handle, mark, { Montant: 6 }])).rejects.toThrow(/cantGoToRecord|goTo/i)
  })

  it('once a write renumbers a record the recordset goes by its list of records: order kept, followed numbers, gone passed over, added not seen, filter ignored', async () => {
    const table = new Map<number, string>([[1, 'a'], [2, 'b'], [3, 'c'], [4, 'd']])   // number -> Nom
    api.sources.describe.mockResolvedValue(info({ fields: [{ name: 'Id', type: 'number', props: { primaryKey: true } }, { name: 'Nom', type: 'shortText', props: {} }] }))
    api.sources.page.mockImplementation(async (_ref: unknown, req: { offset: number; limit: number; rowids?: number[]; filter?: unknown }) => {
      const ids = req.rowids ? req.rowids.filter((i) => table.has(i)) : [...table.keys()].sort((x, y) => x - y)
      const page = req.rowids ? ids : ids.slice(req.offset, req.offset + req.limit)
      return { rows: page.map((i) => [i, table.get(i)]), rowids: page, total: req.rowids ? page.length : table.size }
    })
    api.rows.update.mockImplementation(async (_t: string, id: number, v: { Id?: number }) => {
      const to = v.Id ?? id; const nom = table.get(id)!; table.delete(id); table.set(to, nom)
      if (to !== id) noteRenumbered('Commandes', id, to)
      return { ok: true, rowid: to, values: [] }
    })
    api.rows.delete.mockResolvedValue({ ok: true, count: 1 })
    const { handle } = await open('Commandes')
    const page = async (o: number, n: number) => (await h['db.page']!([handle, o, n])) as { rows: unknown[][]; rowids: { $bm: number }[]; total: number; frozen?: boolean }
    const first = (await page(0, 10)).rowids[0]
    expect((await page(0, 10)).frozen).toBeUndefined()                                   // no renumbering: the plain path
    await h['db.save']!([handle, first, { Id: 100 }])                                   // a: 1 -> 100, the order is kept
    table.delete(3); table.set(7, 'added')                                              // c deleted meanwhile, g added meanwhile
    const p = await page(0, 10)
    expect(p.frozen).toBe(true)
    expect(p.rows.map((r) => r[1])).toEqual(['a', 'b', 'd'])                            // a first (now 100), c passed over, 'added' not seen
    expect(p.rowids.map((x) => x.$bm)).toEqual([100, 2, 4]); expect(p.total).toBe(3)
    expect(api.sources.page).toHaveBeenCalledWith({ kind: 'table', name: 'Commandes' }, expect.objectContaining({ rowids: [100, 2, 3, 4] }))
    expect(await h['db.find']!([handle, null, p.rowids[2]])).toBe(2)                    // the position in the list
    await h['db.delete']!([handle, p.rowids[1]])
    expect((await page(0, 10)).rows.map((r) => r[1])).toEqual(['a', 'd'])
  })

  it('close releases a handle: 100 open/close pairs leave an older handle usable', async () => {
    const outer = (await open('Commandes')).handle
    for (let i = 0; i < 100; i++) { const { handle } = await open('Commandes'); expect(await h['db.close']!([handle])).toBeNull() }
    await expect(h['db.page']!([outer, 0, 1])).resolves.toBeDefined()
  })

  it('page converts dates and Yes/No by field type', async () => {
    const { handle } = await open('Commandes')
    api.sources.page.mockResolvedValue({ rows: [[1, 2, '2026-01-02 03:04:05', -1], [2, null, '2026-01-02', 0]], rowids: [1, 2], total: 2 })
    expect(await h['db.page']!([handle, 0, 1000])).toEqual({
      rows: [[1, 2, { $date: '2026-01-02 03:04:05' }, true], [2, null, { $date: '2026-01-02 00:00:00' }, false]], rowids: [bm('Commandes', 1), bm('Commandes', 2)], total: 2 })
    expect(api.sources.page).toHaveBeenLastCalledWith({ kind: 'table', name: 'Commandes' }, { offset: 0, limit: 1000 })
  })

  it('an insert whose record a data macro deleted answers gone, with no rowid', async () => {
    const t = (await open('Commandes')).handle
    api.rows.insert.mockResolvedValue({ ok: true, rowid: 9, values: [9, 1, null, 0], gone: true })
    expect(await h['db.save']!([t, null, { Montant: 1 }])).toEqual({ rowid: null, gone: true })
  })

  it('save at a position: the record as stored comes back with the answer, the page db.page gives for that position; a refused write brings none', async () => {
    const t = (await open('Commandes')).handle
    api.rows.update.mockResolvedValue({ ok: true, rowid: 7, values: [] })
    api.sources.page.mockResolvedValue({ rows: [[7, 9, null, 0]], rowids: [7], total: 3 })
    const saved = (await h['db.save']!([t, 7, { Montant: 9 }, 2])) as { rowid: unknown; page: unknown }
    expect(saved.rowid).toEqual(bm('Commandes', 7))
    expect(saved.page).toEqual(await h['db.page']!([t, 2, 1]))   // the very page the script would have asked for next
    expect(api.sources.page).toHaveBeenCalledWith({ kind: 'table', name: 'Commandes' }, { offset: 2, limit: 1 })
    expect(await h['db.save']!([t, 7, { Montant: 9 }])).toEqual({ rowid: bm('Commandes', 7) })   // no position: as before
    api.rows.update.mockResolvedValue({ ok: false, errors: [{ field: 'Montant', code: 'required' }] })
    await expect(h['db.save']!([t, 7, {}, 2])).rejects.toThrow(/saveRefused/)
  })

  it('save: table update/insert, query via sources.save, refused write rejects with the datasheet text', async () => {
    const t = (await open('Commandes')).handle
    api.rows.update.mockResolvedValue({ ok: true, rowid: 7, values: [] })
    expect(await h['db.save']!([t, 7, { Montant: 2 }])).toEqual({ rowid: bm('Commandes', 7) })
    expect(api.rows.update).toHaveBeenCalledWith('Commandes', 7, { Montant: 2 }, undefined, true)
    api.rows.insert.mockResolvedValue({ ok: true, rowid: 8, values: [] })
    expect(await h['db.save']!([t, null, { Montant: { $date: '2026-01-02 03:04:05' } }])).toEqual({ rowid: bm('Commandes', 8) })
    expect(api.rows.insert).toHaveBeenCalledWith('Commandes', { Montant: '2026-01-02 03:04:05' }, true)
    const q = (await open('RCommandes')).handle
    api.sources.save.mockResolvedValue({ ok: true, rowid: 7, values: {} })
    expect(await h['db.save']!([q, 7, { Montant: 2 }])).toEqual({ rowid: 7 })   // no key table known: the plain number
    expect(api.sources.save).toHaveBeenCalledWith({ kind: 'query', name: 'RCommandes' }, { rowid: 7, values: { Montant: 2 } })
    api.rows.insert.mockResolvedValue({ ok: false, errors: [{ field: 'Client', code: 'required' }] })
    await expect(h['db.save']!([t, null, {}])).rejects.toThrow(/saveRefused.*Client.*fieldError\.required/)
  })

  it('delete: table, query through its key table; not updatable refuses', async () => {
    const t = (await open('Commandes')).handle
    api.rows.delete.mockResolvedValue({ ok: true, count: 1 })
    await h['db.delete']!([t, 4])
    expect(api.rows.delete).toHaveBeenCalledWith('Commandes', [4])
    api.sources.describe.mockResolvedValue(info({ keyTable: 'Commandes' }))
    const q = (await open('RCommandes')).handle
    await h['db.delete']!([q, 5])
    expect(api.rows.delete).toHaveBeenLastCalledWith('Commandes', [5])
    api.sources.describe.mockResolvedValue(info({ updatable: false }))
    const ro = (await open('SELECT 1')).handle
    await expect(h['db.save']!([ro, null, {}])).rejects.toThrow(/notUpdatable/)
    await expect(h['db.delete']!([ro, 1])).rejects.toThrow(/notUpdatable/)
  })

  it('execute: SELECT refused, action query returns its count, rowErrors rejects', async () => {
    await expect(h['db.execute']!(['SELECT 1', {}])).rejects.toThrow(/runSqlSelect/)
    api.queries.runAction.mockResolvedValue({ ok: true, count: 4 })
    expect(await h['db.execute']!(['DELETE FROM T', {}])).toBe(4)
    expect(api.queries.runAction).toHaveBeenCalledWith({ kind: 'sql', sql: 'DELETE FROM T' }, {}, { skipFailures: false, replaceTable: false })
    api.queries.runAction.mockResolvedValue({ ok: false, reason: 'rowErrors', failed: 1, total: 1, errors: [{ field: 'Client', code: 'required' }], byCause: {} })
    await expect(h['db.execute']!(['UPDATE T SET a=1', {}])).rejects.toThrow(/saveRefused/)
  })

  it('execute by the name of a saved action query (G6): the query runs with the parameters, a select query or an unknown name is refused', async () => {
    api.objects.list.mockResolvedValue([{ name: 'QPurge' }, { name: 'QSel' }])
    api.objects.get.mockImplementation(async (_k: string, n: string) => ({ definition: { formatVersion: '1.0', sql: n === 'QPurge' ? 'DELETE FROM T WHERE a = [p]' : 'SELECT 1' } }))
    api.queries.runAction.mockResolvedValue({ ok: true, count: 2 })
    expect(await h['db.execute']!(['qpurge', { p: 3 }])).toBe(2)
    expect(api.queries.runAction).toHaveBeenCalledWith({ kind: 'query', name: 'QPurge' }, { p: 3 }, { skipFailures: false, replaceTable: false })
    await expect(h['db.execute']!(['QSel', {}])).rejects.toThrow(/runSqlSelect/)
    await expect(h['db.execute']!(['Nope', {}])).rejects.toThrow(/notFound/)
  })

  it('a 65th open drops the oldest handle', async () => {
    const first = (await open('Commandes')).handle
    for (let i = 0; i < 64; i++) await open('Commandes')
    await expect(h['db.page']!([first, 0, 10])).rejects.toThrow(/badArgument/)
  })
})

describe('db.execute refusals', () => {
  it('rejects with the interface text and the reason as code', async () => {
    api.queries.runAction.mockResolvedValue({ ok: false, reason: 'related', table: 'Clients' })
    await expect(h['db.execute']!(['DELETE FROM Clients', {}])).rejects.toMatchObject({ code: 'related', message: 'query.action.related{"table":"Clients"}' })
    api.queries.runAction.mockResolvedValue({ ok: false, reason: 'readOnly' })
    await expect(h['db.execute']!(['DELETE FROM Clients', {}])).rejects.toMatchObject({ code: 'readOnly', message: 'dialog.op.readOnly{"table":""}' })
  })

  it('attachments: the files of an Attachment column of a table or of an updatable query, as base64, and save_to', async () => {
    api.sources.describe.mockResolvedValue(info({ fields: [{ name: 'Id', type: 'autoNumber', props: {} }, { name: 'Pieces', type: 'attachment', props: {}, origin: { table: 'Clients', field: 'Pieces' } }], keyTable: 'Clients' }))
    const t = (await open('Commandes')).handle
    api.attachments.list.mockResolvedValue([{ id: 1, name: 'a.txt', type: 'txt', bytes: 2 }])
    expect(await h['db.attachments']!([t, 7, 'pieces'])).toEqual([{ id: 1, name: 'a.txt', type: 'txt', bytes: 2 }])
    expect(api.attachments.list).toHaveBeenLastCalledWith('Commandes', 'Pieces', 7)
    api.attachments.read.mockResolvedValue({ name: 'a.txt', data: Uint8Array.from([65, 66]) })
    expect(await h['db.attachmentData']!([t, 7, 'Pieces', 1])).toBe('QUI=')
    await h['db.attachmentSave']!([t, 7, 'Pieces', 1, 'C:/x/a.txt'])
    expect(api.attachments.saveTo).toHaveBeenLastCalledWith('Commandes', 'Pieces', 7, 1, 'C:/x/a.txt')
    const q = (await open('RCommandes')).handle
    await h['db.attachments']!([q, 3, 'Pieces'])
    expect(api.attachments.list).toHaveBeenLastCalledWith('Clients', 'Pieces', 3)
    api.sources.describe.mockResolvedValue(info({ updatable: false, fields: [{ name: 'Pieces', type: 'attachment', props: {}, origin: { table: 'Clients', field: 'Pieces' } }], keyTable: 'Clients' }))
    const ro = (await open('SELECT * FROM Commandes')).handle
    await expect(h['db.attachments']!([ro, 3, 'Pieces'])).rejects.toThrow(/badArgument/)
    await expect(h['db.attachments']!([t, 3, 'Id'])).rejects.toThrow(/badArgument/)
  })
})

describe('recordsets taken from a form, find and bookmark (Task 10)', () => {
  const regs: (() => void)[] = []
  afterEach(() => { regs.splice(0).forEach((f) => f()) })
  const form = (request: unknown) => {
    regs.push(registerForm({ name: 'Clients', tabId: 't', recordsRequest: () => request } as unknown as FormInstance))
  }

  it('form.recordset opens the form source with its sort, filters, Where Condition and parameters, and pages with them', async () => {
    const filter = [{ field: 'Id', criteria: { kind: 'equals', value: 1 } }]
    form({ ref: { kind: 'table', name: 'Commandes' }, sort: [{ field: 'Id', dir: 'desc' }], filter, where: 'Id > 0', params: { p: 1 } })
    const r = (await h['form.recordset']!(['clients', false])) as { handle: number; total: number }
    expect(r.total).toBe(3)
    expect(api.sources.describe).toHaveBeenLastCalledWith({ kind: 'table', name: 'Commandes' }, { p: 1 })
    expect(api.sources.page).toHaveBeenLastCalledWith({ kind: 'table', name: 'Commandes' }, { offset: 0, limit: 1, params: { p: 1 }, sort: [{ field: 'Id', dir: 'desc' }], filter, where: 'Id > 0', fresh: true })
    await h['db.page']!([r.handle, 0, 1000])
    expect(api.sources.page).toHaveBeenLastCalledWith({ kind: 'table', name: 'Commandes' }, { offset: 0, limit: 1000, params: { p: 1 }, sort: [{ field: 'Id', dir: 'desc' }], filter, where: 'Id > 0' })
  })
  it('form.recordset of a Data Entry form holds only the records added since: served from memory, the source is not read for rows', async () => {
    form({ ref: { kind: 'table', name: 'Commandes' }, sort: [], filter: [], local: { rows: [[7, 1, null, 0]], rowids: [70] } })
    api.sources.page.mockClear()
    const r = (await h['form.recordset']!(['clients', false])) as { handle: number; total: number }
    expect(r.total).toBe(1)
    expect(await h['db.page']!([r.handle, 0, 1000])).toMatchObject({ rowids: [bm('Commandes', 70)], total: 1 })
    expect(api.sources.page).not.toHaveBeenCalled()
  })
  it('form.recordset: an unbound form has no records; a form that is not open is notOpen', async () => {
    form(null)
    await expect(h['form.recordset']!(['Clients', true])).rejects.toThrow(/notFound/)
    await expect(h['form.recordset']!(['Absent', true])).rejects.toMatchObject({ code: 'notOpen' })
  })
  it('db.find: the first row for a criteria, by position; null when none', async () => {
    const { handle } = await open('Commandes')
    api.sources.page.mockResolvedValue({ rows: [[1, 10, null, 0], [2, 20, null, 0], [3, 30, null, 0]], rowids: [11, 12, 13], total: 3 })
    expect(await h['db.find']!([handle, '[Montant] > 15', null])).toBe(1)
    expect(await h['db.find']!([handle, '[Id] = 3', null])).toBe(2)
    expect(await h['db.find']!([handle, '[Id] = 9', null])).toBeNull()
    await expect(h['db.find']!([handle, '[Zzz] = 1', null])).rejects.toBeDefined()
  })
  it('db.find with a bookmark finds the row by its key, across pages', async () => {
    const { handle } = await open('Commandes')
    const rows = (n: number, from: number) => Array.from({ length: n }, (_, i) => [from + i, 0, null, 0])
    api.sources.page.mockImplementation(async (_r: unknown, q: { offset: number }) =>
      q.offset === 0 ? { rows: rows(1000, 0), rowids: Array.from({ length: 1000 }, (_, i) => i), total: 1001 } : { rows: rows(1, 1000), rowids: [1000], total: 1001 })
    expect(await h['db.find']!([handle, null, 1000])).toBe(1000)
    expect(await h['db.find']!([handle, null, 5000])).toBeNull()
  })
})
