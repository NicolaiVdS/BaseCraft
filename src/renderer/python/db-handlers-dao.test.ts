import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  tables: { list: vi.fn(), design: vi.fn() }, objects: { list: vi.fn(), get: vi.fn() },
  sources: { describe: vi.fn(), page: vi.fn(), save: vi.fn() },
  rows: { insert: vi.fn(), update: vi.fn(), delete: vi.fn(), transaction: vi.fn() },
  queries: { runAction: vi.fn() },
  attachments: { list: vi.fn(), read: vi.fn(), saveTo: vi.fn() },
  app: { getSettings: vi.fn(async () => ({ region: 'en-US' })) },
}))
vi.mock('../bridge', () => ({ api }))
vi.mock('../i18n', () => ({ i18n: { language: 'en', exists: () => false, t: (k: string) => k } }))
import { dbHandlers } from './db-handlers'

const fields = [{ name: 'Id', type: 'number', props: { primaryKey: true, numberSize: 'longInteger' } }, { name: 'V', type: 'number', props: { numberSize: 'longInteger' } },
  { name: 'N', type: 'shortText', props: { size: 20 } }]
const data = Array.from({ length: 10 }, (_, i) => [i + 1, (i + 1) * 10, `n${i + 1}`])   // V >= 30 from the 3rd
let h: ReturnType<typeof dbHandlers>
beforeEach(() => {
  vi.clearAllMocks()
  api.tables.list.mockResolvedValue([{ name: 'T' }])
  api.objects.list.mockResolvedValue([])
  api.sources.describe.mockResolvedValue({ fields, updatable: true, parameters: [] })
  api.sources.page.mockImplementation(async (_r: unknown, q: { offset: number; limit: number }) => ({ rows: data.slice(q.offset, q.offset + q.limit), rowids: data.slice(q.offset, q.offset + q.limit).map((r) => r[0]), total: data.length }))
  h = dbHandlers()
})
const open = async (opts?: unknown) => (await h['db.open']!(['T', null, opts])) as { handle: number; kind: string; fields: { name: string; daoType: number; size: number }[] }

describe('DAO recordset handlers', () => {
  it('open tells the source kind and DAO\'s Type and Size of each field', async () => {
    const r = await open()
    expect(r.kind).toBe('table')
    expect(r.fields).toEqual([{ name: 'Id', type: 'number', daoType: 4, size: 4 }, { name: 'V', type: 'number', daoType: 4, size: 4 }, { name: 'N', type: 'shortText', daoType: 10, size: 20 }])
  })
  it('find: first, next, previous and last, on the criteria, the cursor excluded for next and previous', async () => {
    const { handle } = await open()
    const find = (from: number, dir: string) => h['db.find']!([handle, '[V] >= 30', null, from, dir])
    expect(await find(-1, 'first')).toBe(2)
    expect(await find(2, 'next')).toBe(3)
    expect(await find(9, 'next')).toBeNull()      // past the last match: none, the cursor stays (the caller's)
    expect(await find(5, 'previous')).toBe(4)
    expect(await find(2, 'previous')).toBeNull()  // nothing before the first match
    expect(await find(0, 'last')).toBe(9)
  })
  it('open with a filter and a sort sends them to the read as the form\'s do; an unknown field is refused', async () => {
    await open({ filter: '[V] > 60', sort: 'V DESC, [N]' })
    const q = api.sources.page.mock.calls.at(-1)![1] as { where?: string; sort?: unknown }
    expect(q.sort).toEqual([{ field: 'V', dir: 'desc' }, { field: 'N', dir: 'asc' }])
    expect(q.where).toMatch(/V/)
    await expect(h['db.open']!(['T', null, { filter: '[Nope] = 1' }])).rejects.toMatchObject({ code: 'unknownFilterField' })
    await expect(h['db.open']!(['T', null, { sort: 'Nope' }])).rejects.toMatchObject({ code: 'unknownFilterField' })
  })
  it('indexes: the primary key as PrimaryKey, then the others', async () => {
    api.tables.design.mockResolvedValue({ name: 'T', fields: [{ name: 'Id', props: { primaryKey: true } }], indexes: [{ name: 'byN', fields: [{ name: 'N', desc: false }], unique: false }] })
    expect(await h['db.indexes']!(['T'])).toEqual([{ name: 'PrimaryKey', fields: [{ name: 'Id', desc: false }], unique: true }, { name: 'byN', fields: [{ name: 'N', desc: false }], unique: false }])
  })
  it('transaction: the depth comes back from the session; DAO\'s nesting', async () => {
    api.rows.transaction.mockResolvedValueOnce({ depth: 1 }).mockResolvedValueOnce({ depth: 2 })
    expect(await h['db.trans']!(['begin'])).toBe(1)
    expect(await h['db.trans']!(['begin'])).toBe(2)
    expect(api.rows.transaction).toHaveBeenNthCalledWith(2, 'begin')
  })
  it('execute: fail_on_error false lets the failing records be skipped', async () => {
    api.queries.runAction.mockResolvedValue({ ok: true, count: 2 })
    expect(await h['db.execute']!(['DELETE FROM T', null, false])).toBe(2)
    expect(api.queries.runAction.mock.calls.at(-1)![2]).toEqual({ skipFailures: true, replaceTable: false })
    await h['db.execute']!(['DELETE FROM T', null, true])
    expect(api.queries.runAction.mock.calls.at(-1)![2]).toEqual({ skipFailures: false, replaceTable: false })
  })
})
