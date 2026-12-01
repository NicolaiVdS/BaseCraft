import { beforeEach, describe, expect, it, vi } from 'vitest'
import { vbaAsPython } from '../../main/import/access-modules'

const defs = new Map<string, unknown>()
// as the real save: a null original name means a NEW object, so it refuses a name that exists
const save = vi.fn(async (kind: string, name: string, _def: unknown, original: string | null) => (original === null && defs.has(`${kind}:${name}`) ? { ok: false, reason: 'nameExists' } : { ok: true }))
const dispatch = vi.fn()
const NL = String.fromCharCode(10)
const reset = vi.fn(async () => {})
vi.mock('../bridge', () => ({ api: {
  objects: {
    list: async (kind: string) => [...defs.keys()].filter((k) => k.startsWith(`${kind}:`)).map((k) => ({ name: k.slice(kind.length + 1) })),
    get: async (kind: string, name: string) => ({ definition: defs.get(`${kind}:${name}`) ?? null }),
    save: (k: string, n: string, d: unknown, o: string | null) => save(k, n, d, o),
  },
  tables: { list: async () => [{ name: 'Clients' }], design: async () => ({ fields: [{ name: 'Nom' }] }) },
} }))
vi.mock('./python-host', () => ({ pythonHost: () => ({ state: () => 'idle', reset }) }))
vi.mock('../shell/modal-tab', () => ({ shellDispatch: (a: unknown) => dispatch(a) }))

import { convertCommentedModule } from './convert-vba-run'

const mod = (source: string, vba?: { text: string; source: string }) => ({ formatVersion: '1.0', source, exports: [], ...(vba ? { vba } : {}) })
const modal = (answer: 'ok' | 'cancel') => ({ confirm: vi.fn(async () => answer), prompt: vi.fn(), custom: vi.fn() })
const VBA = 'Public Function Double(x As Long) As Long\n    Double = x * 2\nEnd Function'

describe('convertCommentedModule', () => {
  beforeEach(() => { defs.clear(); save.mockClear(); dispatch.mockClear(); reset.mockClear() })

  it('converts, saves under the same name with the stripped VBA, and resets the user modules', async () => {
    defs.set('module:Outils', mod(vbaAsPython('Outils', VBA)))
    const m = modal('ok')
    expect(await convertCommentedModule('Outils', m)).toBe('converted')
    expect(m.confirm).toHaveBeenCalledOnce()
    const [kind, name, def, rename] = save.mock.calls[0]! as [string, string, { source: string; exports: { name: string }[]; vba: unknown }, unknown]
    expect([kind, name, rename]).toEqual(['module', 'Outils', 'Outils'])
    expect(def.source).toContain('def Double(')
    expect(def.exports.map((e) => e.name)).toEqual(['Double'])
    expect(def.vba).toEqual({ text: VBA, source: 'Outils' })
    expect(dispatch).toHaveBeenCalledWith({ type: 'objectSaved', kind: 'module', name: 'Outils' })
    expect(reset).toHaveBeenCalledOnce()
  })

  it('cancel saves nothing', async () => {
    defs.set('module:Outils', mod(vbaAsPython('Outils', VBA)))
    expect(await convertCommentedModule('Outils', modal('cancel'))).toBe('cancelled')
    expect(save).not.toHaveBeenCalled()
  })

  it('an edited module is not converted and nothing is asked', async () => {
    defs.set('module:Outils', mod(`${vbaAsPython('Outils', VBA)}\nprint(1)`))
    const m = modal('ok')
    expect(await convertCommentedModule('Outils', m)).toBe('notCommented')
    expect(m.confirm).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it('calls to another module of the database resolve through its VBA (kept or commented); a Python module is not part of the env', async () => {
    defs.set('module:Main', mod(vbaAsPython('Main', 'Sub Go()\n    Dim n As Long\n    n = Helper(2)\n    n = Mine(3)\nEnd Sub')))
    defs.set('module:Aide', mod('def x(): pass', { text: 'Public Function Helper(a As Long) As Long\n    Helper = a\nEnd Function', source: 'Helper' }))
    defs.set('module:Mine', mod('def Mine(a): return a'))
    expect(await convertCommentedModule('Main', modal('ok'))).toBe('converted')
    const src = (save.mock.calls[0]![2] as { source: string }).source
    expect(src).toContain('Aide.Helper(2)')
    expect(src).not.toContain('Mine.Mine')
  })

  it('apply (the editor) gets the result and nothing is saved here', async () => {
    defs.set('module:Outils', mod(vbaAsPython('Outils', VBA)))
    const apply = vi.fn(async () => {})
    const m = modal('ok')
    expect(await convertCommentedModule('Outils', m, { source: vbaAsPython('Outils', VBA), apply })).toBe('converted')
    expect(apply).toHaveBeenCalledOnce()
    expect(save).not.toHaveBeenCalled()
    expect(m.confirm.mock.calls[0]![0]).toMatchObject({ messageKey: 'module.convertVba.confirm' })
  })

  it('a form code-behind is converted as a form: its controls and its table fields resolve', async () => {
    defs.set('form:Clients', { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Clients' }, props: {}, sections: [
      { kind: 'formHeader', height: 0, props: {}, controls: [] }, { kind: 'detail', height: 600, props: {}, controls: [] }, { kind: 'formFooter', height: 0, props: {}, controls: [] }] })
    defs.set('module:Form_Clients', mod(vbaAsPython('Form_Clients', 'Private Sub Form_Load()\n    MsgBox Nom\nEnd Sub')))
    expect(await convertCommentedModule('Form_Clients', modal('ok'))).toBe('converted')
    const def = save.mock.calls[0]![2] as { source: string; vba: { source: string } }
    expect(def.source).toContain('def Form_Load')
    expect(def.source).toContain('me.Nom')
    expect(def.vba.source).toBe('Form_Clients')
  })

  it('a form code-behind whose design is gone is still converted as a form: every Me!X is a TODO and the top says which form is missing', async () => {
    defs.set('module:Form_Perdu', mod(vbaAsPython('Form_Perdu', 'Private Sub Form_Load()\n    MsgBox Nom\nEnd Sub')))
    expect(await convertCommentedModule('Form_Perdu', modal('ok'))).toBe('converted')
    const src = (save.mock.calls[0]![2] as { source: string }).source
    expect(src.split(NL)[1]).toBe('# TODO VBA (line 1, approx): form "Perdu" not found, its controls and fields are unknown')
    expect(src).toMatch(/# TODO VBA \(line \d+, unknownName\)/)
    expect(src).not.toContain('me.Nom')
  })

  it('the env key is the Access name of the form (space, accent), as the import keys it', async () => {
    defs.set('form:Clients été', { formatVersion: '1.0', props: {}, sections: [{ kind: 'detail', height: 600, props: {}, controls: [] }] })
    defs.set('module:Form_Clients_été', mod(vbaAsPython('Form_Clients été', 'Private Sub Form_Load()\nEnd Sub')))
    expect(await convertCommentedModule('Form_Clients_été', modal('ok'))).toBe('converted')
    expect((save.mock.calls[0]![2] as { source: string }).source.split(NL)[0]).toContain('"Form_Clients été"')
  })

  it('the editor text changed during the dialog: nothing is applied', async () => {
    defs.set('module:Outils', mod(vbaAsPython('Outils', VBA)))
    const apply = vi.fn(async () => {})
    const text = vbaAsPython('Outils', VBA)
    expect(await convertCommentedModule('Outils', modal('ok'), { source: text, current: () => `${text}\nx = 1`, apply })).toBe('changed')
    expect(await convertCommentedModule('Outils', modal('ok'), { source: text, current: () => text, apply })).toBe('converted')
    expect(apply).toHaveBeenCalledOnce()
  })
})
