import { describe, expect, it, vi } from 'vitest'

const convert = vi.fn(async () => 'converted')
vi.mock('./convert-vba-run', () => ({ convertCommentedModule: (...a: unknown[]) => convert(...a) }))

vi.mock('../shell/document-views', () => ({ hasDocumentView: () => true }))
import { registerCommands } from '../shell/ribbon-model'
import { allNavItems } from '../shell/nav-menu'
import './module-menu'

describe('module menu: Convert VBA to Python', () => {
  it('on a module open in a tab: brings the tab to the front and runs the command in its editor', async () => {
    const editor = vi.fn()
    const off = registerCommands('tab-1', { convertVba: editor })
    const dispatch = vi.fn()
    const item = allNavItems().find((i) => i.id === 'convertVba')!
    await item.run({ kind: 'module', name: 'Outils', readOnly: false, runtime: false, modal: {} as never, dispatch, reselect: () => {}, openTab: 'tab-1' })
    expect(dispatch).toHaveBeenCalledWith({ type: 'open', kind: 'module', name: 'Outils', mode: 'design' })
    expect(editor).toHaveBeenCalledOnce()
    expect(convert).not.toHaveBeenCalled()
    off()
  })
})
