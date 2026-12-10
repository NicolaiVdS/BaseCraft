import { afterEach, describe, expect, it, vi } from 'vitest'
import { num, str } from '../../shared/expr/library'
import type { SectionEvent } from '../../shared/report/types'
import { registerForm, type FormInstance } from '../form/form-instances'
import type { EventContext } from '../macro/engine'
import { tempVars } from '../macro/temp-vars'
import type { DocTab } from '../state/app-state'
import { pushEvent, topEvent } from './event-stack'
import { i18n } from '../i18n'
import { objectHandlers } from './object-handlers'

vi.mock('../bridge', () => ({ api: {} }))
vi.mock('../i18n', () => ({ i18n: { t: (k: string) => k, exists: () => false } }))

const offs: (() => void)[] = []
afterEach(() => { offs.splice(0).forEach((f) => f()); tempVars.clear() })

function fake(name: string, over: Partial<FormInstance> = {}): FormInstance {
  const f: FormInstance = {
    name, tabId: `t-${name}`,
    value: () => str('Dupont'), setValue: vi.fn(async () => {}), setProperty: vi.fn(), property: () => num(3), activeControl: () => 'Nom', newRecord: () => false, dirty: () => false, previousControl: () => null,
    goToRecord: vi.fn(async () => {}), goToControl: vi.fn(), applyFilter: vi.fn(async () => {}), showAllRecords: vi.fn(async () => {}),
    find: vi.fn(async () => true), searchForRecord: vi.fn(async () => true), requery: vi.fn(async () => {}), saveRecord: vi.fn(async () => {}), undoRecord: vi.fn(),
    deleteRecord: vi.fn(async () => {}), refreshRecord: vi.fn(async () => {}),
    formProp: vi.fn(() => str('Clients')), setFormProp: vi.fn(async () => {}), recordsRequest: () => null, subform: () => null,
    list: vi.fn(async () => ({ rowSource: 'Villes', rows: [[1, 'Lyon', 'FR'], [2, 'Paris', 'FR']], bound: [1, 2], index: 1 })), ...over,
  }
  offs.push(registerForm(f))
  return f
}
const ctx = (o: Partial<EventContext> = {}): EventContext =>
  ({ object: { kind: 'form', name: 'Clients' }, event: 'OnClick', control: 'Bouton', field: () => null, cancellable: false, cancelled: false, ...o })
const h = (tab: DocTab | null = null) => objectHandlers({ projectName: () => 'Base', activeTab: () => tab })

describe('forms', () => {
  it('reads and writes values and properties, calls methods', async () => {
    const f = fake('Clients')
    const o = h()
    expect(await o['form.get']!(['Clients', 'Nom', 'value'])).toBe('Dupont')
    expect(await o['form.get']!(['Clients', 'Nom', 'width'])).toBe(3)
    await o['form.set']!(['Clients', 'Nom', 'value', { $date: '2026-01-02 03:04:05' }])
    expect(vi.mocked(f.setValue).mock.calls[0]![1]).toMatchObject({ t: 'date' })
    await o['form.set']!(['Clients', 'Nom', 'foreColor', 255])
    expect(f.setProperty).toHaveBeenCalledWith('Nom', 'foreColor', num(255))
    await o['form.do']!(['Clients', 'goToRecord', ['last', 1]])
    expect(f.goToRecord).toHaveBeenCalledWith('last', 1)
    await o['form.do']!(['Clients', 'deleteRecord', []])
    expect(f.deleteRecord).toHaveBeenCalledWith(true)
    await expect(o['form.do']!(['Clients', 'nope', []])).rejects.toMatchObject({ code: 'badArgument' })
  })
  it('names and open forms; a closed form is notOpen', async () => {
    fake('Clients')
    const o = h()
    expect(await o['forms.name']!(['clients'])).toBe('Clients')
    expect(await o['forms.name']!(['x'])).toBeNull()
    expect(await o['forms.list']!([])).toEqual(['Clients'])
    await expect(o['form.get']!(['Autre', 'a', 'value'])).rejects.toMatchObject({ code: 'notOpen' })
  })
})

describe('Python form properties, list controls and subforms (Task 10)', () => {
  it('form.prop.get / set pass the property to the form, name is the form own name', async () => {
    const f = fake('Clients')
    const o = h()
    expect(await o['form.prop.get']!(['Clients', 'name'])).toBe('Clients')
    expect(await o['form.prop.get']!(['Clients', 'record_source'])).toBe('Clients')
    expect(f.formProp).toHaveBeenCalledWith('recordSource')
    await o['form.prop.set']!(['Clients', 'record_source', 'Autre'])
    expect(f.setFormProp).toHaveBeenCalledWith('recordSource', str('Autre'))
    await o['form.prop.set']!(['Clients', 'dirty', false])
    expect(f.setFormProp).toHaveBeenCalledWith('dirty', { t: 'bool', v: false })
    await o['form.prop.set']!(['Clients', 'bookmark', 7])
    expect(f.setFormProp).toHaveBeenLastCalledWith('bookmark', num(7))
    for (const [py, wire] of [['filter', 'filter'], ['filter_on', 'filterOn'], ['order_by', 'orderBy'], ['order_by_on', 'orderByOn'], ['caption', 'caption'], ['data_entry', 'dataEntry'], ['open_args', 'openArgs'],
      ['new_record', 'newRecord'], ['dirty', 'dirty'], ['bookmark', 'bookmark']]) {
      await o['form.prop.get']!(['Clients', py])
      expect(f.formProp).toHaveBeenLastCalledWith(wire)
    }
    await expect(o['form.prop.get']!(['Clients', 'zzz'])).rejects.toMatchObject({ code: 'badArgument' })
    await expect(o['form.prop.set']!(['Absent', 'filter', 'x'])).rejects.toMatchObject({ code: 'notOpen' })
  })
  it('refresh reads the current record again', async () => {
    const f = fake('Clients')
    await h()['form.do']!(['Clients', 'refresh', []])
    expect(f.refreshRecord).toHaveBeenCalled()
  })
  it('control.call: requery, setFocus, column (selected row, given row, none)', async () => {
    const f = fake('Clients')
    const o = h()
    await o['control.call']!(['Clients', 'Liste', 'requery', []])
    expect(f.requery).toHaveBeenCalledWith('Liste')
    await o['control.call']!(['Clients', 'Liste', 'setFocus', []])
    expect(f.goToControl).toHaveBeenCalledWith('Liste')
    expect(await o['control.call']!(['Clients', 'Liste', 'column', [1, null]])).toBe('Paris')
    expect(await o['control.call']!(['Clients', 'Liste', 'column', [1, 0]])).toBe('Lyon')
    expect(await o['control.call']!(['Clients', 'Liste', 'column', [0, 5]])).toBeNull()
    await expect(o['control.call']!(['Clients', 'Liste', 'zap', []])).rejects.toMatchObject({ code: 'badArgument' })
  })
  it('row_source, list_count and list_index read the list; list_index sets the value, row_source the property', async () => {
    const f = fake('Clients')
    const o = h()
    expect(await o['form.get']!(['Clients', 'Liste', 'rowSource'])).toBe('Villes')
    expect(await o['form.get']!(['Clients', 'Liste', 'listCount'])).toBe(2)
    expect(await o['form.get']!(['Clients', 'Liste', 'listIndex'])).toBe(1)
    await o['form.set']!(['Clients', 'Liste', 'listIndex', 0])
    expect(f.setValue).toHaveBeenCalledWith('Liste', num(1))
    await o['form.set']!(['Clients', 'Liste', 'listIndex', -1])
    expect(f.setValue).toHaveBeenLastCalledWith('Liste', null)
    await expect(o['form.set']!(['Clients', 'Liste', 'listIndex', 9])).rejects.toMatchObject({ code: 'badArgument' })
    await expect(o['form.set']!(['Clients', 'Liste', 'listCount', 1])).rejects.toMatchObject({ code: 'badArgument' })
    await o['form.set']!(['Clients', 'Liste', 'rowSource', 'SELECT 1'])
    expect(f.setProperty).toHaveBeenCalledWith('Liste', 'rowSource', str('SELECT 1'))
  })
  it('a subform path reaches the form its control shows', async () => {
    const inner = fake('Lignes')
    const outer = fake('Clients', { subform: (c) => (c === 'Sub' ? inner : null) })
    const o = h()
    expect(outer.subform('Sub')).toBe(inner)
    await o['form.set']!(['ClientsSub', 'Qte', 'value', 3])
    expect(inner.setValue).toHaveBeenCalledWith('Qte', num(3))
    await o['form.do']!(['ClientsSub', 'requery', []])
    expect(inner.requery).toHaveBeenCalled()
    await expect(o['form.prop.get']!(['ClientsNope', 'name'])).rejects.toMatchObject({ code: 'notFound' })
  })
  it('form.module: the code module of a form, also of the form a subform control shows', async () => {
    fake('Clients', { subform: (c) => (c === 'Sub' ? fake('Lignes de commande') : null) })
    const o = h()
    expect(await o['form.module']!(['Clients'])).toBe('Form_Clients')
    expect(await o['form.module']!(['Clients\x1fSub'])).toBe('Form_Lignes_de_commande')
    await expect(o['form.module']!(['Absent'])).rejects.toMatchObject({ code: 'notOpen' })
  })
})

describe('event stack', () => {
  it('event arguments: read by name, set only where the event lets its code answer', async () => {
    const o = h()
    expect(await o['event.args']!([])).toEqual({})
    const e = ctx({ event: 'OnNotInList', args: { new_data: 'z', response: 1 } })
    const pop = pushEvent(e)
    expect(await o['event.args']!([])).toEqual({ new_data: 'z', response: 1 })
    expect(await o['event.setArg']!(['response', 2])).toBe(true)
    expect(await o['event.setArg']!(['new_data', 'x'])).toBe(false)
    expect(await o['event.setArg']!(['response', 'x'])).toBe(false)
    expect(e.args).toEqual({ new_data: 'z', response: 2 })
    pop()
    const popKey = pushEvent(ctx({ event: 'OnKeyDown', args: { key_code: 13, shift: 0 } }))
    expect(await o['event.setArg']!(['key_code', 0])).toBe(true)   // KeyCode = 0 swallows the key
    expect(await o['event.setArg']!(['shift', 1])).toBe(false)
    popKey()
  })
  it('me, cancel, report band, screen', async () => {
    const o = h()
    expect(await o['event.current']!([])).toBeNull()
    const popOuter = pushEvent(ctx())
    const inner = ctx({ object: { kind: 'form', name: 'B' }, control: undefined, cancellable: true })
    const popInner = pushEvent(inner)
    expect(await o['event.current']!([])).toEqual({ kind: 'form', name: 'B', control: null, event: 'OnClick' })
    await o['event.cancel']!([])
    expect(inner.cancelled).toBe(true)
    popInner()
    expect(await o['event.current']!([])).toEqual({ kind: 'form', name: 'Clients', control: 'Bouton', event: 'OnClick' })
    await o['event.cancel']!([])
    expect(topEvent()!.cancelled).toBe(false)
    expect(await o['screen.active']!([])).toEqual({ form: 'Clients', control: 'Bouton' })
    // an event of a form shown in a subform control: `me` is that instance (its path), the active form is the one that holds it
    const popSub = pushEvent(ctx({ object: { kind: 'form', name: 'Lignes' }, path: 'Clients\x1fSub', control: 'Qte' }))
    expect(await o['event.current']!([])).toEqual({ kind: 'form', name: 'Clients\x1fSub', control: 'Qte', event: 'OnClick' })
    expect(await o['screen.active']!([])).toEqual({ form: 'Clients', control: 'Sub' })
    popSub()
    popOuter()
    expect(topEvent()).toBeNull()
  })
  it('report.set acts on the band of the top event', async () => {
    const o = h()
    await expect(o['report.set']!(['R', '', 'height', 2])).rejects.toMatchObject({ code: 'propertyNotSupported' })
    const band = { section: 'detail', formatCount: 1, page: 1, visible: {}, values: {}, height: 1 } as unknown as SectionEvent
    const pop = pushEvent(ctx({ object: { kind: 'report', name: 'R' }, report: band }))
    await o['report.set']!(['R', '', 'height', 2])
    expect(band.height).toBe(2)
    pop()
  })
  it('screen.active under a report event falls back to the active tab', async () => {
    fake('Clients')
    const pop = pushEvent(ctx({ object: { kind: 'report', name: 'R' }, control: undefined }))
    expect(await h({ id: 't-Clients' } as DocTab)['screen.active']!([])).toEqual({ form: 'Clients', control: 'Nom' })
    pop()
  })
  it('a bad argument names what was bad', async () => {
    fake('Clients')
    const o = h()
    vi.spyOn(i18n, 'exists').mockReturnValue(true)
    vi.spyOn(i18n, 't').mockImplementation(((k: string, p?: { name?: string; first?: string; list?: string }) => `${k}:${p?.name}:${p?.first}:${p?.list}`) as never)
    await expect(o['form.do']!(['Clients', 'nope', []])).rejects.toThrow(':nope')
    await expect(o['form.get']!(['Clients', 'Nom', 'zzz'])).rejects.toThrow(':property: zzz:enabled, visible,')   // the word refused and the known ones
    vi.restoreAllMocks()
  })
  it('screen.active falls back to the active tab', async () => {
    fake('Clients')
    expect(await h({ id: 't-Clients' } as DocTab)['screen.active']!([])).toEqual({ form: 'Clients', control: 'Nom' })
  })
})

describe('tempvars and app', () => {
  it('255 names at most, case-insensitive', async () => {
    const o = h()
    await o['tempvars.set']!(['X', 5])
    expect(await o['tempvars.get']!(['x'])).toBe(5)
    for (let i = 1; i < 255; i++) await o['tempvars.set']!([`v${i}`, i])
    await expect(o['tempvars.set']!(['one more', 1])).rejects.toMatchObject({ code: 'tooManyTempVars' })
    await o['tempvars.set']!(['x', 6])
    await o['tempvars.delete']!(['X'])
    expect(await o['tempvars.get']!(['x'])).toBeNull()
    await o['tempvars.clear']!([])
    expect(await o['tempvars.names']!([])).toEqual([])
    expect(await o['app.project']!([])).toEqual({ name: 'Base' })
  })
})

describe('words that are not known (python-V03)', () => {
  it('go_to_record, a control property and a form property refuse an unknown word and go nowhere', async () => {
    const f = fake('Clients')
    const o = h()
    await expect(o['form.do']!(['Clients', 'goToRecord', ['nxet', 1]])).rejects.toMatchObject({ code: 'badArgument' })
    await expect(o['form.get']!(['Clients', 'Nom', 'colour'])).rejects.toMatchObject({ code: 'badArgument' })
    await expect(o['form.prop.get']!(['Clients', 'bogus'])).rejects.toMatchObject({ code: 'badArgument' })
    expect(f.goToRecord).not.toHaveBeenCalled()
    await o['form.do']!(['Clients', 'goToRecord', ['GO_TO', 3]])
    expect(f.goToRecord).toHaveBeenCalledWith('goTo', 3)
  })
})
