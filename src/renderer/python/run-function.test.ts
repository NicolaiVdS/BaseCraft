// One event's code at a time, each with its own context: what two quick keys raise never overlaps, an entry leaves the event stack by itself,
// and a call made while the running one waits for the window is nested (it goes at once).
import { beforeEach, expect, it, vi } from 'vitest'
import type { EventContext } from '../macro/engine'

let parked = false
const gates: (() => void)[] = []
const seen: { name: string; top: string | undefined }[] = []
vi.mock('./python-host', () => ({
  pythonHost: () => ({
    parked: () => parked,
    call: (_m: string, fn: string) => new Promise<void>((done) => { seen.push({ name: fn, top: topName() }); gates.push(done) }),
  }),
}))
vi.mock('./function-index', () => ({ resolveFunction: async (n: string) => ({ module: 'M', fn: n, params: [] }), findProcedure: async () => null }))
const { runPythonFunction } = await import('./run-function')
const { topEvent, pushEvent } = await import('./event-stack')
const ctx = (event: EventContext['event']): EventContext => ({ object: { kind: 'form', name: 'F' }, event, field: () => null, cancellable: true, cancelled: false })
const topName = () => topEvent()?.event
const tick = () => new Promise((r) => setTimeout(r, 0))
beforeEach(() => { parked = false; gates.length = 0; seen.length = 0 })

it('two events raised together run one after the other, each seeing its own context', async () => {
  const a = runPythonFunction('a', [], ctx('OnKeyDown'))
  const b = runPythonFunction('b', [], ctx('BeforeUpdate'))
  await tick()
  expect(seen).toEqual([{ name: 'a', top: 'OnKeyDown' }])   // b waits for its turn
  gates.shift()!()
  await a
  await tick()
  expect(seen.at(-1)).toEqual({ name: 'b', top: 'BeforeUpdate' })   // a's end did not take b's context away
  gates.shift()!()
  await b
  expect(topEvent()).toBeNull()
})

it('a call made while the running one is parked on the window is nested: it goes at once, on top', async () => {
  const outer = runPythonFunction('outer', [], ctx('OnClick'))
  await tick()
  parked = true
  const inner = runPythonFunction('inner', [], ctx('OnEnter'))
  await tick()
  expect(seen.map((s) => `${s.name}:${s.top}`)).toEqual(['outer:OnClick', 'inner:OnEnter'])
  gates.pop()!(); await inner
  expect(topName()).toBe('OnClick')
  gates.pop()!(); await outer
})

it('an entry leaves the stack by itself, not the entries above it', () => {
  const a = ctx('OnOpen'), b = ctx('BeforeUpdate')
  const popA = pushEvent(a)
  const popB = pushEvent(b)
  popA()
  expect(topEvent()).toBe(b)
  popB()
  expect(topEvent()).toBeNull()
})
