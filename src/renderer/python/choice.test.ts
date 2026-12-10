import { describe, expect, it } from 'vitest'
import { ACTIONS } from '../../shared/macro/catalog'
import { choice } from '../../shared/python/choice'

describe('choice', () => {
  it('finds the known word, without regard to case or underscores', () => {
    expect(choice('record', 'GO_TO', ['previous', 'goTo'])).toBe('goTo')
    expect(choice('record', 'next', ['previous', 'next'])).toBe('next')
  })
  it('refuses any other word and lists the known ones', () => {
    expect(() => choice('record', 'nxet', ['previous', 'next'])).toThrow('bc:badArgument|choice|record: nxet|previous, next')
    expect(() => choice('record', 3, ['next'])).toThrow('choice|record: 3|next')
    expect(() => choice('record', undefined, ['next'])).toThrow('record: undefined')
  })
  it('is asked for every enumerated argument of every docmd action', async () => {
    const { argsFor } = await import('./docmd-handlers')
    let n = 0
    for (const def of ACTIONS) for (const a of def.args) {
      if (a.type !== 'enum' || !a.options || a.options.length === 2 && a.options[0] === 'yes') continue
      n++
      const fill = Object.fromEntries(def.args.filter((o) => o.required || o === a).map((o) => [o.name, o === a ? 'nxet' : o.type === 'where' ? '[a] = 1' : o.type === 'enum' ? o.options![0] : 'x']))
      await expect(argsFor(def, [], fill), `${def.name}.${a.name}`).rejects.toThrow(/bc:badArgument\|choice\|.*nxet\|/)
    }
    expect(n).toBeGreaterThan(10)
  })
})
