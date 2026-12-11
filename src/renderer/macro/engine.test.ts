import { describe, expect, it, vi } from 'vitest';
import { ExprRuntimeError, type Value } from '../../shared/expr/ast';
import { fail, num, str } from '../../shared/expr/library';
import { setUserFunctions } from '../../shared/expr/user-functions';
import type { MacroDef, MacroItem } from '../../shared/macro/model';
import { FAILURE_NUMBERS, MAX_STEPS, MAX_TEMP_VARS, runMacro, runMacroDef, type ActionCall, type EventContext, type MacroHost, type StepInfo } from './engine';

const m = (items: MacroItem[]): MacroDef => ({ formatVersion: '1.0', items });
const act = (action: string, args: Record<string, string> = {}): MacroItem => ({ k: 'action', action, args });

type FakeHost = MacroHost & { calls: ActionCall[]; steps: StepInfo[] };
function host(macros: Record<string, MacroDef>, o: { enabled?: boolean; failOn?: string; step?: MacroHost['step'] } = {}): FakeHost {
  const calls: ActionCall[] = [], steps: StepInfo[] = [];
  return {
    calls, steps,
    load: async (name) => macros[name] ?? Promise.reject(new Error('bc:notFound')),
    contentEnabled: () => o.enabled ?? true,
    perform: async (call) => { if (call.action === o.failOn) throw new Error('boom'); calls.push(call); },
    tempVars: new Map<string, Value>(),
    step: o.step && (async (s) => { steps.push(s); return o.step!(s); }),
    locale: 'en-US', lang: 'en', now: () => new Date(Date.UTC(2026, 9, 25)),
  };
}
const names = (h: FakeHost): string[] => h.calls.map((c) => c.action);

describe('RunCode', () => {
  const withCode = (o: { enabled?: boolean } = {}) => { const h = host({}, o); const calls: unknown[][] = []; h.runCode = async (n, a, e) => { calls.push([n, a, e]); }; return { h, calls }; };
  const run = (h: FakeHost, fn: string) => runMacroDef(m([act('SetTempVar', { Name: 'n', Expression: '5' }), act('RunCode', { FunctionName: fn })]), 'M', h);
  it('calls the host with evaluated arguments', async () => {
    const { h, calls } = withCode();
    expect(await run(h, 'f([TempVars]![n], 2)')).toEqual({ ok: true }); expect(calls).toEqual([['f', [num(5), num(2)], undefined]]);
  });
  it('accepts the name with a leading = like without', async () => {
    const { h, calls } = withCode();
    expect(await run(h, '=f([TempVars]![n], 2)')).toEqual({ ok: true }); expect(calls).toEqual([['f', [num(5), num(2)], undefined]]);
  });
  it('is blocked while content is disabled, unknown without host support, a bad text fails', async () => {
    const d = withCode({ enabled: false });
    expect(await run(d.h, 'f(1)')).toMatchObject({ ok: false, failure: { code: 'blocked' } }); expect(d.calls).toEqual([]);
    expect(await run(host({}), 'f(1)')).toMatchObject({ ok: false, failure: { code: 'unknownAction' } });
    expect(await run(withCode().h, 'f(')).toMatchObject({ ok: false, failure: { code: 'badDefinition' } });   // validateMacro rejects it before it runs
  });
});

describe('runMacro', () => {
  it('runs up to the first submacro; M.Sub runs it', async () => {
    const h = host({ M: m([act('Beep'), { k: 'submacro', name: 'S', items: [act('CloseDatabase')] }]) });
    await runMacro('M', h); expect(names(h)).toEqual(['Beep']);
    await runMacro('M.S', h); expect(names(h)).toEqual(['Beep', 'CloseDatabase']);
    expect(await runMacro('M.Absent', h)).toMatchObject({ ok: false, failure: { code: 'notFound', number: 2485 } });
    expect(await runMacro('Absent', h)).toMatchObject({ ok: false, failure: { code: 'notFound' } });
  });

  it('comments are skipped, groups run their items', async () => {
    const h = host({ M: m([{ k: 'comment', text: 'x' }, { k: 'group', name: 'G', items: [act('Beep'), act('Quit')] }]) });
    expect(await runMacro('M', h)).toEqual({ ok: true }); expect(names(h)).toEqual(['Beep', 'Quit']);
  });

  it('If / Else If / Else on TempVars, arguments resolved', async () => {
    const h = host({ M: m([act('SetTempVar', { Name: 'n', Expression: '2' }),
      { k: 'if', branches: [{ cond: '[TempVars]![n] > 5', items: [act('Beep')] }, { cond: '[TempVars]![n] = 2', items: [act('MessageBox', { Message: '="n=" & [TempVars]![n]' })] }], else: [act('Quit')] }]) });
    expect(await runMacro('M', h)).toEqual({ ok: true });
    expect(h.calls).toEqual([expect.objectContaining({ action: 'MessageBox', args: expect.objectContaining({ Message: 'n=2', Beep: 'yes', Type: 'none' }) })]);
  });

  it('a Null condition is false: Else runs', async () => {
    const h = host({ M: m([{ k: 'if', branches: [{ cond: '[TempVars]![absent]', items: [act('Beep')] }], else: [act('Quit')] }]) });
    await runMacro('M', h); expect(names(h)).toEqual(['Quit']);
  });

  it('where condition gets the value, not the reference', async () => {
    const h = host({ M: m([act('SetTempVar', { Name: 'v', Expression: '"Lyon"' }),
      act('OpenForm', { FormName: 'F', WhereCondition: '[Ville] = [TempVars]![v]' })]) });
    await runMacro('M', h); expect(h.calls[0]!.args.WhereCondition).toBe('[Ville] = "Lyon"');
  });

  it('a reference argument is passed as written, never evaluated (SetValue)', async () => {
    const h = host({ M: m([act('SetValue', { Item: '[Forms]![F]![C]', Expression: '1 + 2' })]) });
    expect(await runMacro('M', h)).toEqual({ ok: true });   // evaluating [Forms]! would fail: this host has no objectMember
    expect(h.calls[0]!.args).toEqual({ Item: '[Forms]![F]![C]', Expression: { t: 'num', v: 3 } });
    expect(await runMacro('M', host({ M: m([act('SetValue', { Item: '[Forms]![F]![C]', Expression: '1' })]) }, { enabled: false })))
      .toMatchObject({ ok: false, failure: { code: 'blocked' } });   // unsafe: blocked in disabled mode (R5)
  });

  it('a blank required argument is missing', async () => {
    expect(await runMacro('M', host({ M: m([act('SetTempVar', { Name: 'n', Expression: '' })]) })))
      .toMatchObject({ ok: false, failure: { code: 'missingArgument', action: 'SetTempVar' } });
    expect(await runMacro('M', host({ M: m([act('OpenForm')]) }))).toMatchObject({ ok: false, failure: { code: 'missingArgument' } });
  });

  it('an expression error fails the action with expression', async () => {
    expect(await runMacro('M', host({ M: m([act('MessageBox', { Message: '=1/0' })]) })))
      .toMatchObject({ ok: false, failure: { code: 'expression', number: 11, detail: 'divByZero' } });
  });

  it('OnError Next records MacroError and goes on', async () => {
    const h = host({ M: m([act('OnError', { GoTo: 'next' }), act('OpenForm', { FormName: 'Absent' }),
      act('MessageBox', { Message: '=[MacroError]![Number]' })]) }, { failOn: 'OpenForm' });
    expect(await runMacro('M', h)).toEqual({ ok: true }); expect(h.calls.at(-1)?.args.Message).toBe(String(FAILURE_NUMBERS.actionFailed));
  });

  it('ClearMacroError resets MacroError', async () => {
    const h = host({ M: m([act('OnError'), act('OpenForm', { FormName: 'A' }), act('ClearMacroError'),
      act('MessageBox', { Message: '=[MacroError]![Number] & "/" & [MacroError]![ActionName]' })]) }, { failOn: 'OpenForm' });
    await runMacro('M', h); expect(h.calls.at(-1)?.args.Message).toBe('0/');
  });

  it('OnError MacroName jumps to the submacro', async () => {
    const h = host({ M: m([act('OnError', { GoTo: 'macroName', MacroName: 'Err' }), act('OpenForm', { FormName: 'A' }), act('Quit'),
      { k: 'submacro', name: 'Err', items: [act('MessageBox', { Message: '=[MacroError]![ActionName]' })] }]) }, { failOn: 'OpenForm' });
    expect(await runMacro('M', h)).toEqual({ ok: true });
    expect(h.calls).toEqual([expect.objectContaining({ action: 'MessageBox', macro: 'M.Err', args: expect.objectContaining({ Message: 'OpenForm' }) })]);
  });

  it('a failure in a called macro is the failure of the RunMacro action', async () => {
    const h = host({ M: m([act('OnError', { GoTo: 'next' }), act('RunMacro', { MacroName: 'N' }), act('MessageBox', { Message: '=[MacroError]![Number]' })]),
      N: m([act('OpenForm', { FormName: 'A' }), act('Beep')]) }, { failOn: 'OpenForm' });
    expect(await runMacro('M', h)).toEqual({ ok: true });
    expect(names(h)).toEqual(['Beep', 'MessageBox']);   // OnError is one mode for the whole run (measured in Access, parity case 26): N goes on under its caller's Next
    expect(await runMacro('M', host({ M: m([act('RunMacro', { MacroName: 'Absent' })]) })))
      .toMatchObject({ ok: false, failure: { code: 'notFound', action: 'RunMacro', macro: 'M' } });
  });

  it('an OnError Fail inside a called macro is not caught by the Next of its caller (Access, parity case 40); OnError Next set in a called macro stays', async () => {
    const h = host({ M: m([act('OnError', { GoTo: 'next' }), act('RunMacro', { MacroName: 'N' }), act('Beep')]), N: m([act('OnError', { GoTo: 'fail' }), act('OpenForm', { FormName: 'A' }), act('Beep')]) }, { failOn: 'OpenForm' });
    expect(await runMacro('M', h)).toMatchObject({ ok: false, failure: { action: 'OpenForm' } });
    expect(names(h)).toEqual([]);
    const k = host({ M: m([act('RunMacro', { MacroName: 'N' }), act('OpenForm', { FormName: 'A' }), act('Beep')]), N: m([act('OnError', { GoTo: 'next' })]) }, { failOn: 'OpenForm' });
    expect(await runMacro('M', k)).toEqual({ ok: true });   // the mode N set is still the run's
    expect(names(k)).toEqual(['Beep']);
  });

  it('unsafe action blocked while disabled, whatever OnError says', async () => {   // Review Focus 2
    const h = host({ M: m([act('OnError', { GoTo: 'next' }), act('RunSQL', { SQLStatement: 'DELETE FROM Clients' }), act('Beep')]) }, { enabled: false });
    expect(await runMacro('M', h)).toMatchObject({ ok: false, failure: { code: 'blocked', action: 'RunSQL' } }); expect(h.calls).toEqual([]);
    const n = host({ M: m([act('OnError'), act('RunMacro', { MacroName: 'N' }), act('Beep')]), N: m([act('SetWarnings')]) }, { enabled: false });
    expect(await runMacro('M', n)).toMatchObject({ ok: false, failure: { code: 'blocked', action: 'SetWarnings', macro: 'N' } }); expect(n.calls).toEqual([]);
  });

  it('runaway macros stop', async () => {   // Review Focus 1
    // setTimeout(0) waits ~15 ms on Windows' Node: the yield runs at once here, and is counted
    const yields = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((f: () => void) => { queueMicrotask(f); return 0; }) as never);
    expect(await runMacro('M', host({ M: m([act('RunMacro', { MacroName: 'M' })]) }))).toMatchObject({ ok: false, failure: { code: 'tooDeep' } });
    expect(await runMacro('M', host({ M: m([act('RunMacro', { MacroName: 'N', RepeatExpression: 'True' })]), N: m([act('Beep')]) })))
      .toMatchObject({ ok: false, failure: { code: 'tooManySteps' } });
    expect(await runMacro('M', host({ M: m([act('OnError'), act('RunMacro', { MacroName: 'N', RepeatExpression: 'True' })]), N: m([]) })))
      .toMatchObject({ ok: false, failure: { code: 'tooManySteps' } });   // an empty macro repeated forever, OnError Next ignored
    expect(yields).toHaveBeenCalledTimes(2 * MAX_STEPS / 100);   // the window gets a turn every 100 steps
    yields.mockRestore();
  });

  it('RepeatCount', async () => {
    const h = host({ M: m([act('RunMacro', { MacroName: 'N', RepeatCount: '3' })]), N: m([act('Beep')]) });
    await runMacro('M', h); expect(h.calls).toHaveLength(3);
    // measured in Access (par-16 probe-rep): the leading whole part, cut; no number: no run, no error; below zero: 2500
    for (const [text, n] of [['1.5', 1], ['2,5', 2], ['1e1', 1], ['x', 0], ['0.4', 0], ['0', 0]] as const) {
      const b = host({ M: m([act('RunMacro', { MacroName: 'N', RepeatCount: text })]), N: m([act('Beep')]) });
      expect(await runMacro('M', b), text).toEqual({ ok: true });
      expect(b.calls, text).toHaveLength(n);
    }
    const neg = host({ M: m([act('RunMacro', { MacroName: 'N', RepeatCount: '-1' })]), N: m([act('Beep')]) });
    expect(await runMacro('M', neg)).toMatchObject({ ok: false, failure: { code: 'actionFailed', number: 2500 } });
    expect(neg.calls).toHaveLength(0);
  });

  it('RepeatExpression is evaluated before each repeat', async () => {
    const h = host({ M: m([act('SetTempVar', { Name: 'i', Expression: '0' }), act('RunMacro', { MacroName: 'N', RepeatExpression: '[TempVars]![i] < 2' })]),
      N: m([act('SetTempVar', { Name: 'i', Expression: '[TempVars]![i] + 1' }), act('Beep')]) });
    await runMacro('M', h); expect(h.calls).toHaveLength(2);
  });

  it('StopMacro ends only the called macro; StopAllMacros ends all', async () => {
    const h = host({ M: m([act('RunMacro', { MacroName: 'N' }), act('CloseDatabase')]), N: m([act('Beep'), act('StopMacro'), act('Quit')]) });
    expect(await runMacro('M', h)).toEqual({ ok: true }); expect(names(h)).toEqual(['Beep', 'CloseDatabase']);
    const a = host({ M: m([act('RunMacro', { MacroName: 'N' }), act('CloseDatabase')]), N: m([act('Beep'), act('StopAllMacros'), act('Quit')]) });
    expect(await runMacro('M', a)).toEqual({ ok: true }); expect(names(a)).toEqual(['Beep']);
  });

  it('LocalVars are per run, TempVars shared', async () => {
    const h = host({ M: m([act('SetLocalVar', { Name: 'l', Expression: '1' }), act('SetTempVar', { Name: 'T', Expression: '2' }),
      act('MessageBox', { Message: '=[LocalVars]![L]' }), act('RunMacro', { MacroName: 'N' })]),
      N: m([act('MessageBox', { Message: '=IsNull([LocalVars]![l]) & "/" & [TempVars]![t]' })]) });
    await runMacro('M', h);
    expect(h.calls.map((c) => c.args.Message)).toEqual(['1', '-1/2']);
    expect(h.tempVars.get('t')).toEqual({ t: 'num', v: 2 });
  });

  it('RemoveTempVar, RemoveAllTempVars, and the TempVars limit', async () => {
    const h = host({ M: m([act('SetTempVar', { Name: 'a', Expression: '1' }), act('SetTempVar', { Name: 'b', Expression: '1' }), act('RemoveTempVar', { Name: 'A' })]) });
    await runMacro('M', h); expect([...h.tempVars.keys()]).toEqual(['b']);
    await runMacro('M', { ...h, load: async () => m([act('RemoveAllTempVars')]) }); expect(h.tempVars.size).toBe(0);
    const full = host({ M: m([act('SetTempVar', { Name: 'x', Expression: '1' })]) });
    for (let i = 0; i < MAX_TEMP_VARS; i++) full.tempVars.set(`v${i}`, null);
    expect(await runMacro('M', full)).toMatchObject({ ok: false, failure: { code: 'actionFailed', action: 'SetTempVar' } });
  });

  it('unknown action fails with its name', async () => {
    expect(await runMacro('M', host({ M: m([act('ImportXML')]) })))
      .toMatchObject({ ok: false, failure: { code: 'unknownAction', action: 'ImportXML' } });
  });

  it('an invalid definition is badDefinition', async () => {
    expect(await runMacro('M', host({ M: m([act('Beep'), { k: 'if', branches: [{ cond: '', items: [] }] }]) })))
      .toMatchObject({ ok: false, failure: { code: 'badDefinition' } });
  });

  it('the SingleStep action turns single stepping on from the next action; MacroError has Arguments and Condition', async () => {
    const h = host({ M: m([act('Beep'), act('SingleStep'), act('Beep'), act('Beep')]) }, { step: async () => 'step' });
    expect(await runMacro('M', h)).toEqual({ ok: true });
    expect(h.steps.map((x) => x.action)).toEqual(['Beep', 'Beep']);   // not the first Beep
    const e = host({ M: m([act('OnError'), { k: 'if', branches: [{ cond: 'True', items: [act('OpenForm', { FormName: 'A' })] }] },
      act('MessageBox', { Message: '=[MacroError]![Arguments] & "|" & [MacroError]![Condition]' })]) }, { failOn: 'OpenForm' });
    await runMacro('M', e);
    expect(e.calls.at(-1)?.args.Message).toBe('A; ; ; ; |True');   // the arguments in the action's order, as stored, the unset ones empty (Access: "NoSuchForm; ; ; ; ; ")
  });

  it('single step: stopAll ends the run', async () => {
    const h = host({ M: m([act('Beep')]) }, { step: async () => 'stopAll' });
    expect(await runMacro('M', h, { singleStep: true })).toEqual({ ok: true }); expect(h.calls).toEqual([]);
    expect(h.steps).toEqual([{ macro: 'M', condition: null, action: 'Beep', args: {} }]);
  });

  it('single step: continue stops stepping; the condition is shown', async () => {
    const h = host({ M: m([{ k: 'if', branches: [{ cond: 'True', items: [act('Beep'), act('Quit')] }] }]) }, { step: async () => 'continue' });
    await runMacro('M', h, { singleStep: true });
    expect(names(h)).toEqual(['Beep', 'Quit']); expect(h.steps).toEqual([{ macro: 'M', condition: 'True', action: 'Beep', args: {} }]);
  });
});

describe('events', () => {
  const ev = (over: Partial<EventContext> = {}): EventContext => ({ object: { kind: 'form', name: 'FCommandes' }, event: 'BeforeUpdate',
    field: (n) => (n === 'Montant' ? num(5000) : fail('unknownField')), cancellable: true, cancelled: false, ...over });

  it('bare names read the event object; CancelEvent cancels', async () => {
    const e = ev();
    const h = host({ M: m([{ k: 'if', branches: [{ cond: '[Montant] > 1000', items: [act('MessageBox', { Message: 'Trop' }), act('CancelEvent')] }] }]) });
    expect(await runMacro('M', h, { event: e })).toEqual({ ok: true }); expect(e.cancelled).toBe(true);
    expect(h.calls).toEqual([expect.objectContaining({ action: 'MessageBox', event: e })]);
  });

  it('a bare name without an event is an unknown field', async () => {
    expect(await runMacro('M', host({ M: m([act('MessageBox', { Message: '=[Montant]' })]) })))
      .toMatchObject({ ok: false, failure: { code: 'expression', detail: 'unknownField' } });
  });

  it('CancelEvent in a non-cancellable event does nothing', async () => {
    const e = ev({ event: 'AfterUpdate', cancellable: false });
    expect(await runMacro('M', host({ M: m([act('CancelEvent')]) }), { event: e })).toEqual({ ok: true }); expect(e.cancelled).toBe(false);
  });

  it('[Forms]! goes to the host', async () => {
    const h = host({ M: m([act('MessageBox', { Message: '=[Forms]![FClients]![Nom]' })]) });
    h.objectMember = (p) => (p.join('!') === 'Forms!FClients!Nom' ? str('Dupont') : fail('unknownField'));
    await runMacro('M', h); expect(h.calls[0]!.args.Message).toBe('Dupont');
    expect(await runMacro('M', host({ M: m([act('MessageBox', { Message: '=[Reports]![R]![C]' })]) })))
      .toMatchObject({ ok: false, failure: { code: 'expression', detail: 'unknownField' } });   // no objectMember: unknownField
  });

  it('[Form]! and [Screen]! go to the host formMember, with the running event', async () => {
    const items: MacroItem[] = [{ k: 'if', branches: [{ cond: '[Form]![NewRecord]', items: [act('Beep')] }], else: [act('Quit')] }];
    const h = host({ M: m(items) });
    const seen: unknown[] = [];
    h.formMember = (p, e) => { seen.push([p, e?.event]); return { t: 'bool', v: true }; };
    await runMacro('M', h, { event: ev() }); expect(names(h)).toEqual(['Beep']); expect(seen).toEqual([[['Form', 'NewRecord'], 'BeforeUpdate']]);
    const h2 = host({ M: m(items) }); h2.formMember = () => ({ t: 'bool', v: false });
    await runMacro('M', h2); expect(names(h2)).toEqual(['Quit']);
    const h3 = host({ M: m([act('MessageBox', { Message: '=[Screen]![PreviousControl]![Name]' })]) });
    h3.formMember = (p) => str(p.join('!')); await runMacro('M', h3); expect(h3.calls[0]!.args.Message).toBe('Screen!PreviousControl!Name');
  });

  it('[Form]! without a host formMember is an unknown reference; OnError next goes on', async () => {
    expect(await runMacro('M', host({ M: m([{ k: 'if', branches: [{ cond: '[Form]![Dirty]', items: [act('Beep')] }] }]) })))
      .toMatchObject({ ok: false, failure: { code: 'expression', detail: 'unknownField' } });
    const h = host({ M: m([act('OnError', { GoTo: 'next' }), { k: 'if', branches: [{ cond: '[Form]![Dirty]', items: [act('Beep')] }] }, act('Quit')]) });
    expect(await runMacro('M', h)).toEqual({ ok: true }); expect(names(h)).toEqual(['Quit']);
  });

  it('an embedded definition runs with its label', async () => {
    expect(await runMacroDef(m([act('ImportXML')]), 'FClients : B : OnClick', host({})))
      .toMatchObject({ ok: false, failure: { macro: 'FClients : B : OnClick', code: 'unknownAction' } });
  });

  it('an embedded definition stops at its first submacro, which OnError MacroName reaches', async () => {
    const h = host({});
    const def = m([act('OnError', { GoTo: 'macroName', MacroName: 'Err' }), act('ImportXML'),
      { k: 'submacro', name: 'Err', items: [act('MessageBox', { Message: '=[MacroError]![MacroName]' })] }]);
    expect(await runMacroDef(def, 'FClients : B : OnClick', h, { event: ev() })).toEqual({ ok: true });
    expect(h.calls).toEqual([expect.objectContaining({ macro: 'FClients : B : OnClick.Err', args: expect.objectContaining({ Message: 'FClients : B : OnClick' }) })]);
  });

  it('RunMacro keeps the event', async () => {
    const e = ev();
    const h = host({ M: m([act('RunMacro', { MacroName: 'N' })]), N: m([act('MessageBox', { Message: '=[Montant]' }), act('CancelEvent')]) });
    expect(await runMacro('M', h, { event: e })).toEqual({ ok: true });
    expect(e.cancelled).toBe(true); expect(h.calls[0]).toMatchObject({ macro: 'N', event: e, args: { Message: '5000' } });
  });
});

describe('user functions in conditions (D3)', () => {
  it('a condition calls Python through host.callUser', async () => {
    setUserFunctions(['remise']);
    const h = host({ M: m([act('SetTempVar', { Name: 'x', Expression: '3' }), { k: 'if', branches: [{ cond: 'remise([TempVars]![x])>1', items: [act('Beep')] }] }]) });
    h.callUser = async (n, a) => num(n === 'remise' ? (a[0] as { v: number }).v : 0);
    expect(await runMacro('M', h)).toEqual({ ok: true }); expect(names(h)).toEqual(['Beep']);
    setUserFunctions([]);
  });
  it('a WHERE argument never calls Python: the macro is refused', async () => {
    setUserFunctions(['remise']);
    try {
      const h = host({ M: m([act('ApplyFilter', { WhereCondition: 'remise(1) > 0' })]) });
      h.callUser = async () => num(1);
      expect(await runMacro('M', h)).toMatchObject({ ok: false });
      expect(names(h)).toEqual([]);
    } finally { setUserFunctions([]); }
  });
});

describe('Python failures in macros (D3 R3)', () => {
  it('contentDisabled in a condition fails as blocked; another failure is an expression failure', async () => {
    setUserFunctions(['remise']);
    try {
      const mk = () => host({ M: m([act('SetTempVar', { Name: 'x', Expression: '3' }), { k: 'if', branches: [{ cond: 'remise([TempVars]![x])>1', items: [act('Beep')] }] }]) });
      const h = mk(); h.callUser = async () => { throw new ExprRuntimeError('contentDisabled', 'remise'); };
      expect(await runMacro('M', h)).toMatchObject({ ok: false, failure: { code: 'blocked' } });
      const h2 = mk(); h2.callUser = async () => { throw new ExprRuntimeError('pythonError', 'x'); };
      expect(await runMacro('M', h2)).toMatchObject({ ok: false, failure: { code: 'expression' } });
    } finally { setUserFunctions([]); }
  });
  it('an expression argument takes the Python value', async () => {
    setUserFunctions(['remise']);
    try {
      const h = host({ M: m([act('SetTempVar', { Name: 'x', Expression: 'remise(10)' }), { k: 'if', branches: [{ cond: '[TempVars]![x]=9', items: [act('Beep')] }] }]) });
      h.callUser = async () => num(9);
      expect(await runMacro('M', h)).toEqual({ ok: true }); expect(names(h)).toEqual(['Beep']);
    } finally { setUserFunctions([]); }
  });
});

describe('data macro actions (T2)', () => {
  it('a UI macro refuses them: they run only in a table event', async () => {
    const h = host({});
    for (const a of ['SetField', 'RaiseError', 'RunDataMacro', 'CreateRecord'])
      expect(await runMacroDef(m([act(a, { Name: 'x', Value: '1', MacroName: 'M', TableName: 'T' })]), 'M', h)).toMatchObject({ ok: false, failure: { code: 'unknownAction', action: a } });
    expect(h.calls).toEqual([]);
  });
});

describe('RunDataMacro from a user macro (batch 17)', () => {
  it('passes the evaluated parameters, then reads [ReturnVars]![x]; a failure of the data macro is the action\'s', async () => {
    const h = host({});
    const seen: { macro: string; params: Record<string, Value> }[] = [];
    h.runDataMacro = async (macro, params) => { seen.push({ macro, params }); return macro === 'Lines.Bad' ? { ok: false, number: -8084, message: 'Division by zero' } : { ok: true, returnVars: { Total: num(42) } }; };
    const ok = m([act('SetTempVar', { Name: 'q', Expression: '4' }), act('RunDataMacro', { MacroName: 'Lines.Sum', Parameters: 'n = [TempVars]![q] * 2\n[s] = "x"' }), act('SetTempVar', { Name: 'r', Expression: '[ReturnVars]![total] + 1' })]);
    expect(await runMacroDef(ok, 'M', h)).toEqual({ ok: true });
    expect(seen).toEqual([{ macro: 'Lines.Sum', params: { n: num(8), s: str('x') } }]);
    expect(h.tempVars.get('r')).toEqual(num(43));
    expect(await runMacroDef(m([act('RunDataMacro', { MacroName: 'Lines.Bad' })]), 'M', h)).toMatchObject({ ok: false, failure: { code: 'actionFailed', detail: 'Division by zero' } });
    expect(await runMacroDef(m([act('SetTempVar', { Name: 'r', Expression: '[ReturnVars]![nope]' })]), 'M', h)).toMatchObject({ ok: false });   // none was returned yet
  });
  it('waits for Enable Content: a blocked action reaches no data macro', async () => {
    const h = host({});
    let ran = 0;
    h.runDataMacro = async () => { ran++; return { ok: true, returnVars: {} }; };
    h.contentEnabled = () => false;
    expect(await runMacroDef(m([act('RunDataMacro', { MacroName: 'Lines.Sum' })]), 'M', h)).toMatchObject({ ok: false, failure: { code: 'blocked' } });
    expect(ran).toBe(0);
  });
  it('is unknownAction where the host cannot run data macros', async () => {
    expect(await runMacroDef(m([act('RunDataMacro', { MacroName: 'T.M' })]), 'M', host({}))).toMatchObject({ ok: false, failure: { code: 'unknownAction' } });
  });
});
