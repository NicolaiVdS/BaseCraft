import { describe, expect, it } from 'vitest'
import type { DesignDoc } from '../../shared/design/model'
import { firstCode } from './view-code'

const ctl = (name: string, props: Record<string, unknown>) => ({ kind: 'commandButton' as const, name, left: 0, top: 0, width: 1, height: 1, props })
const doc = (props: Record<string, unknown>, ...controls: ReturnType<typeof ctl>[]): DesignDoc =>
  ({ formatVersion: '1.0', recordSource: null, props, sections: [{ kind: 'detail', height: 1, props: {}, controls }] })

describe('firstCode', () => {
  it('selected control first, else the form, sections, controls in order, else null', () => {
    const d = doc({}, ctl('A', { OnClick: '=un()' }), ctl('B', { OnClick: '=marquer()' }))
    expect(firstCode(d, { kind: 'controls', names: ['B'] })).toEqual({ call: 'marquer' })
    expect(firstCode(d, { kind: 'doc' })).toEqual({ call: 'un' })
    expect(firstCode(doc({ OnOpen: '=fo()' }, ctl('A', { OnClick: '=un()' })), { kind: 'doc' })).toEqual({ call: 'fo' })
    expect(firstCode(doc({}, ctl('A', { OnClick: 'Macro1' })), { kind: 'doc' })).toBeNull()
  })

  it('an [Event Procedure] gives the procedure name', () => {
    const d = doc({}, ctl('Nom', { OnClick: '[Event Procedure]' }))
    expect(firstCode(d, { kind: 'controls', names: ['nom'] })).toEqual({ proc: 'Nom_Click' })
    expect(firstCode(doc({ OnOpen: '[Event Procedure]' }), { kind: 'doc' }, 'report')).toEqual({ proc: 'Report_Open' })
  })
})
