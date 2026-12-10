import { describe, expect, it } from 'vitest'
import { asScript, scriptTransactionOpen, setScriptTransaction, userGesture } from './script-tx'

describe('the user waits while a script transaction is open', () => {
  it('a gesture of the user runs after the transaction, the script\'s own work runs at once', async () => {
    const order: string[] = []
    setScriptTransaction(true)
    expect(scriptTransactionOpen()).toBe(true)
    const user = userGesture(async () => { order.push('user') })
    await asScript(async () => { order.push('script') })
    await Promise.resolve()
    expect(order).toEqual(['script'])
    setScriptTransaction(false)
    await user
    expect(order).toEqual(['script', 'user'])
    await userGesture(async () => { order.push('free') })       // no transaction: no wait
    expect(order.at(-1)).toBe('free')
  })
})
