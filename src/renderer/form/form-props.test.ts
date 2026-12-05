import { describe, expect, it, vi } from 'vitest'
import { bool, str } from '../../shared/expr/library'
import type { SourceInfo } from '../../shared/record-source'

const api = vi.hoisted(() => ({ tables: { list: vi.fn(async () => [{ name: 'Clients' }, { name: 'Commandes' }]) }, objects: { list: vi.fn(async () => [{ name: 'QTop' }]) } }))
vi.mock('../bridge', () => ({ api }))
import { instanceOf } from './instance-of'
import { orderByText, parseOrderBy, sourceOf, sourceText } from './form-props'

const info = { fields: [{ name: 'Id' }, { name: 'Nom client' }], updatable: true, parameters: [] } as unknown as SourceInfo

describe('form-props', () => {
  it('source text and resolution', () => {
    expect(sourceText(null)).toBe('')
    expect(sourceText({ kind: 'query', name: 'QTop' })).toBe('QTop')
    expect(sourceOf('', [], [])).toBeNull()
    expect(sourceOf('clients', ['Clients'], [])).toEqual({ kind: 'table', name: 'Clients' })
    expect(() => sourceOf('Nope', [], [])).toThrow(/unknownSource/)
  })
  it('Order By text: fields, brackets, DESC, a table prefix; unknown field is notFound', () => {
    expect(parseOrderBy('[Nom client] DESC, id', info)).toEqual([{ field: 'Nom client', dir: 'desc' }, { field: 'Id', dir: 'asc' }])
    expect(parseOrderBy('Clients.Id desc', info)).toEqual([{ field: 'Id', dir: 'desc' }])
    expect(parseOrderBy('[Clients].[Nom client] desc', info)).toEqual([{ field: 'Nom client', dir: 'desc' }])
    expect(parseOrderBy('', info)).toEqual([])
    expect(() => parseOrderBy('Zzz', info)).toThrow(/notFound/)
    expect(() => parseOrderBy('Id DESC DESC', info)).toThrow(/badArgument/)
    expect(orderByText([{ field: 'Nom client', dir: 'desc' }, { field: 'Id', dir: 'asc' }])).toBe('[Nom client] DESC, [Id]')
  })
})

describe('the form instance Python reaches (formProp / setFormProp)', () => {
  const make = (over: Record<string, unknown> = {}) => {
    const snap = { appliedFilter: null as string | null, filter: [] as { field: string }[], sort: [] as { field: string; dir: string }[], dirty: false, isNew: false, rowid: 5, index: 0, total: 3, info }
    const records = {
      snapshot: snap, request: { ref: { kind: 'table', name: 'Clients' }, sort: [], filter: [] },
      setSource: vi.fn(async () => true), setSort: vi.fn(async (s: never[]) => { snap.sort = s; return true }),
      find: vi.fn(async (t: (v: never[], id: number) => boolean) => (t([], 7) ? 2 : null)), ...over,
    }
    const form = { applyFilter: vi.fn(async (w: string) => { snap.appliedFilter = w }), showAllRecords: vi.fn(async () => { snap.appliedFilter = null }), saveRecord: vi.fn(async () => {}),
      goToRecord: vi.fn(async () => {}), list: vi.fn(), subform: vi.fn(() => null) }
    const hub = { records, form, caption: null as string | null, designCaption: 'Design', goToRecord: vi.fn() }
    return { snap, records, form, hub, inst: instanceOf('F', 't', () => hub as never) }
  }
  it('reads', () => {
    const { inst, snap } = make()
    expect(inst.formProp('recordSource')).toEqual(str('Clients'))
    expect(inst.formProp('caption')).toEqual(str('Design'))
    expect(inst.formProp('openArgs')).toBeNull()
    expect(inst.formProp('filter')).toEqual(str('')); expect(inst.formProp('filterOn')).toEqual(bool(false))
    snap.filter = [{ field: 'Nom' }]; expect(inst.formProp('filterOn')).toEqual(bool(true))   // a user column filter is a filter on, as in Access
    snap.filter = []
    expect(inst.formProp('orderByOn')).toEqual(bool(false))
    expect(inst.formProp('bookmark')).toEqual({ t: 'num', v: 5 })
    snap.isNew = true; snap.dirty = true
    expect(inst.formProp('newRecord')).toEqual(bool(true)); expect(inst.formProp('dirty')).toEqual(bool(true)); expect(inst.formProp('bookmark')).toBeNull()
    expect(() => inst.formProp('zzz' as never)).toThrow(/propertyNotSupported/)
  })
  it('record_source re-queries with the table or query it names', async () => {
    const { inst, records } = make()
    await inst.setFormProp('recordSource', str('commandes'))
    expect(records.setSource).toHaveBeenCalledWith({ kind: 'table', name: 'Commandes' })
    await inst.setFormProp('recordSource', str('QTop'))
    expect(records.setSource).toHaveBeenLastCalledWith({ kind: 'query', name: 'QTop' })
    await expect(inst.setFormProp('recordSource', str('Nope'))).rejects.toThrow(/unknownSource/)
  })
  it('filter applies with filter_on, and is kept while off', async () => {
    const { inst, form } = make()
    await inst.setFormProp('filter', str('Id > 1'))
    expect(form.applyFilter).not.toHaveBeenCalled()   // Access: Filter On applies it
    await inst.setFormProp('filterOn', bool(true))
    expect(form.applyFilter).toHaveBeenCalledWith('Id > 1')
    expect(inst.formProp('filterOn')).toEqual(bool(true))
    await inst.setFormProp('filter', str('Id > 2'))   // on: applied again
    expect(form.applyFilter).toHaveBeenLastCalledWith('Id > 2')
    await inst.setFormProp('filterOn', bool(false))
    expect(form.showAllRecords).toHaveBeenCalled()
    expect(inst.formProp('filter')).toEqual(str('Id > 2'))
  })
  it('order_by sorts, order_by_on switches it off and back', async () => {
    const { inst, records } = make()
    await inst.setFormProp('orderBy', str('[Nom client] DESC'))
    expect(records.setSort).toHaveBeenCalledWith([{ field: 'Nom client', dir: 'desc' }])
    expect(inst.formProp('orderBy')).toEqual(str('[Nom client] DESC'))
    await inst.setFormProp('orderByOn', bool(false))
    expect(records.setSort).toHaveBeenLastCalledWith([])
    expect(inst.formProp('orderBy')).toEqual(str('[Nom client] DESC'))   // kept
    await inst.setFormProp('orderByOn', bool(true))
    expect(records.setSort).toHaveBeenLastCalledWith([{ field: 'Nom client', dir: 'desc' }])
  })
  it('data_entry reads and sets Data Entry', async () => {
    let on = false
    const { inst, records } = make({ dataEntry: false, setDataEntry: vi.fn(async (v: boolean) => { on = v; return true }) })
    Object.defineProperty(records, 'dataEntry', { get: () => on })
    await inst.setFormProp('dataEntry', bool(true))
    expect(records.setDataEntry).toHaveBeenCalledWith(true)
    expect(inst.formProp('dataEntry')).toEqual(bool(true))
    await inst.setFormProp('dataEntry', bool(false))
    expect(inst.formProp('dataEntry')).toEqual(bool(false))
  })
  it('dirty = False saves; True is refused; caption is kept; bookmark moves to the record', async () => {
    const { inst, form, hub, records } = make()
    await inst.setFormProp('dirty', bool(false))
    expect(form.saveRecord).toHaveBeenCalled()
    await expect(inst.setFormProp('dirty', bool(true))).rejects.toThrow(/badArgument/)
    await inst.setFormProp('caption', str('Titre'))
    expect(hub.caption).toBe('Titre'); expect(inst.formProp('caption')).toEqual(str('Titre'))
    await inst.setFormProp('bookmark', { t: 'num', v: 7 })
    expect(records.find).toHaveBeenCalled()
    expect(form.goToRecord).toHaveBeenCalledWith('goTo', 3)
    await expect(inst.setFormProp('bookmark', { t: 'num', v: 99 })).rejects.toThrow(/cantGoToRecord/)
    await expect(inst.setFormProp('newRecord', bool(true))).rejects.toThrow(/propertyNotSupported/)
  })
})
