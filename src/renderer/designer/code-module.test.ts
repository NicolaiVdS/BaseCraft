import { beforeEach, describe, expect, it, vi } from 'vitest'

const save = vi.fn(async () => ({ ok: true }))
const get = vi.fn()
vi.mock('../bridge', () => ({ api: { objects: { save: (...a: unknown[]) => (save as (...x: unknown[]) => unknown)(...a), get: (...a: unknown[]) => get(...a), list: vi.fn() } } }))
vi.mock('../python/python-host', () => ({ pythonHost: () => ({ exports: async () => ({ exports: [] }), state: () => 'off', reset: async () => {} }) }))
vi.mock('../shell/modal-tab', () => ({ shellDispatch: vi.fn() }))

import { saveModuleSource } from './code-module'

describe('saveModuleSource', () => {
  beforeEach(() => { save.mockClear(); get.mockReset() })
  it('keeps the stored vba of an existing module', async () => {
    const vba = { text: 'Sub A()\nEnd Sub', source: 'Module1' }
    get.mockResolvedValue({ definition: { formatVersion: '1.0', source: 'old', exports: [], vba } })
    await saveModuleSource('M', 'new')
    expect(save.mock.calls[0]![2]).toEqual({ formatVersion: '1.0', source: 'new', exports: [], vba })
  })
  it('adds no vba to a new module', async () => {
    get.mockResolvedValue(null)   // the real not-found: objects.get resolves null
    await saveModuleSource('M', 'new')
    expect(save.mock.calls[0]![2]).toEqual({ formatVersion: '1.0', source: 'new', exports: [] })
  })
  it('does not save when the read fails (the original VBA must not be lost)', async () => {
    get.mockRejectedValue(new Error('bc:corruptObject'))
    await expect(saveModuleSource('M', 'new')).rejects.toThrow('bc:corruptObject')
    expect(save).not.toHaveBeenCalled()
  })
})
