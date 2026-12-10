import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BasecraftApi } from '../../shared/api';
import { localeInfo } from '../../shared/locale-format';
import type { MacroDef, MacroItem } from '../../shared/macro/model';
import type { ModalApi } from '../shell/Modal';
import type { DocTab } from '../state/app-state';
import { ExprRuntimeError, type Value } from '../../shared/expr/ast';
import { bool, num, str } from '../../shared/expr/library';
import type { EventBinding } from '../../shared/design/events';
import { formCancelled, formReady, registerForm, type FormInstance } from '../form/form-instances';
import type { SectionEvent } from '../../shared/report/types';
import type { ActionCall, EventContext } from './engine';
import { topEvent } from '../python/event-stack';
import { parsePythonCall } from '../../shared/python/call-text';
import { registerWindow } from '../shell/window-ops';
import { DEFAULT_NAV_OPTIONS } from '../../shared/nav-view';
import { macroSession } from './temp-vars';

const runActionFlow = vi.fn(async (): Promise<string> => 'done');
vi.mock('../query/run-action', () => ({ runActionFlow }));
const outputSavedReport = vi.fn(async (..._: unknown[]) => false);
vi.mock('../report/ReportPreviewView', () => ({ outputSavedReport }));

const pythonCall = vi.fn(async (..._: unknown[]): Promise<unknown> => null);
vi.mock('../python/python-host', () => ({ PythonError: class extends Error { constructor(readonly info: { message: string }) { super(info.message); this.name = 'PythonError'; } }, pythonHost: () => ({ call: pythonCall, contentEnabled: () => enabled, state: () => 'running', subscribe: () => () => {}, parked: () => true }) }));   // parked: a call made inside a running one is its own work (nested)
vi.mock('../python/function-index', () => ({ resolveFunction: async (n: string) => ({ module: 'Calculs', fn: n, params: [] }) }));

const m = (items: MacroItem[]): MacroDef => ({ formatVersion: '1.0', items });
const act = (action: string, args: Record<string, string> = {}): MacroItem => ({ k: 'action', action, args });
let macros: Record<string, MacroDef> = {};
const objects: Record<string, string[]> = { form: ['FClients'], report: ['Factures par client'], query: ['QSel', 'QMaj'] };
const sql: Record<string, string> = { QSel: 'SELECT * FROM Clients;', QMaj: 'UPDATE Clients SET Ville = "x";' };
const beep = vi.fn(async () => {});
const exportExcelTo = vi.fn(async (..._: unknown[]): Promise<unknown> => ({ ok: true, rows: 1, warnings: { unmappable: 0, truncated: 0, ambiguous: 0 } }));
const exportExcel = vi.fn(async (..._: unknown[]): Promise<unknown> => ({ ok: true, rows: 1, warnings: { unmappable: 0, truncated: 0, ambiguous: 0 } }));
const objCopy = vi.fn(async (..._: unknown[]) => ({ ok: true })), objDelete = vi.fn(async (..._: unknown[]) => ({ ok: true })), tblCopy = vi.fn(async (..._: unknown[]) => ({ ok: true }));
let settings: Record<string, unknown> = { region: 'fr-FR', uiLanguage: 'fr' };
const plainDescribe = async () => ({ parameters: [] });
let describeNow: () => Promise<unknown> = plainDescribe; // the bridge keeps the function it was given: a test swaps this one
(globalThis as unknown as { window: { basecraft: Partial<BasecraftApi> } }).window = {
  basecraft: {
    app: { beep, getSettings: async () => settings } as unknown as BasecraftApi['app'],
    sources: { describe: () => describeNow() } as unknown as BasecraftApi['sources'],
    exchange: { exportExcelTo, exportExcel } as unknown as BasecraftApi['exchange'],
    tables: { list: async () => [{ name: 'Clients' }], copy: tblCopy } as unknown as BasecraftApi['tables'],
    objects: {
      copy: objCopy, delete: objDelete,
      list: async (kind?: string) => (kind === 'macro' ? Object.keys(macros) : objects[kind!] ?? []).map((name) => ({ name, kind })),
      get: async (kind: string, name: string) => {
        if (kind === 'macro' && macros[name]) return { name, definition: macros[name] };
        if (kind === 'query' && sql[name]) return { name, definition: { formatVersion: '1.0', sql: sql[name] } };
        throw new Error(`Error invoking remote method 'bc:objects:get': Error: bc:notFound`);
      },
    } as unknown as BasecraftApi['objects'],
  },
};
const { clearTempVars, currentShell, macroNamesWithSubs, MAX_EVENT_DEPTH, runEvent, runMacroByName, setMacroShell, shellHost } = await import('./macro-shell');
const { failureMessage } = await import('./MacroFailedDialog');
const { onContentBlocked } = await import('../shell/Banners');
const { reportShown } = await import('../report/report-events');
const { i18n } = await import('../i18n');

const tab = (id: string, kind: DocTab['kind'], name: string): DocTab => ({ id, kind, name, mode: 'run' }) as DocTab;
let enabled = true;
let shown: string[] = [];
const modal: ModalApi = { confirm: vi.fn(), prompt: vi.fn(), custom: vi.fn(async (_r, o) => { shown.push(o.titleKey); return true as never; }) };
const d = {
  dispatch: vi.fn(), modal, tabs: () => [tab('a', 'form', 'FClients'), tab('b', 'table', 'Clients')], active: () => tab('b', 'table', 'Clients'),
  contentEnabled: () => enabled, closeTab: vi.fn(async () => true), closeBase: vi.fn(async () => true), quit: vi.fn(async () => true),
  region: () => localeInfo('fr-FR'), lang: () => 'fr' as const, showError: vi.fn(async () => {}),
};
const call = (action: string, args: Record<string, string | Value>, extra: Partial<ActionCall> = {}): ActionCall =>
  ({ macro: 'M', action: action as ActionCall['action'], args, raw: args as Record<string, string>, ...extra });
const perform = (c: ActionCall) => shellHost(d, { singleStep: false }).perform(c);

/** A form instance recording its calls. */
type StubForm = FormInstance & { [K in 'setValue' | 'setProperty' | 'goToRecord' | 'goToControl' | 'applyFilter' | 'showAllRecords' | 'find' | 'requery'
  | 'saveRecord' | 'undoRecord' | 'deleteRecord' | 'refreshRecord' | 'selectRecord' | 'copyRecord' | 'pasteRecord']: ReturnType<typeof vi.fn> };
function stubForm(name: string, tabId = `t-${name}`): StubForm {
  return {
    name, tabId, newRecord: () => false, dirty: () => false, previousControl: () => null, value: () => str('x'), setValue: vi.fn(async () => {}), setProperty: vi.fn(), goToRecord: vi.fn(async () => {}),
    goToControl: vi.fn(), applyFilter: vi.fn(async () => {}), showAllRecords: vi.fn(async () => {}), find: vi.fn(async () => true), searchForRecord: vi.fn(async () => true),
    requery: vi.fn(async () => {}), saveRecord: vi.fn(async () => {}), undoRecord: vi.fn(), deleteRecord: vi.fn(async () => {}), refreshRecord: vi.fn(async () => {}),
    selectRecord: vi.fn(), copyRecord: vi.fn(), pasteRecord: vi.fn(async () => {}), printRecord: vi.fn(async () => {}), printAll: vi.fn(async () => {}),
  };
}
const offs: (() => void)[] = [];
const open = <F extends FormInstance>(f: F): F => { offs.push(registerForm(f)); formReady(f.name); return f; };
const ctx = (o: Partial<EventContext> = {}): EventContext =>
  ({ object: { kind: 'form', name: 'FCommandes' }, event: 'OnClick', field: () => null, cancellable: false, cancelled: false, ...o });
afterEach(() => { offs.splice(0).forEach((off) => off()); });

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true; shown = []; macros = {};
  clearTempVars();
  setMacroShell(d);
});

describe('macro shell actions', () => {
  it('OpenForm with a condition dispatches the open arguments', async () => {
    open(stubForm('FClients'));
    await perform(call('OpenForm', { FormName: 'FClients', View: 'form', WhereCondition: '[Ville] = "Lyon"', DataMode: '' }));
    expect(d.dispatch).toHaveBeenCalledWith({ type: 'open', kind: 'form', name: 'FClients', mode: 'run', args: { where: '[Ville] = "Lyon"' } });
    await perform(call('OpenForm', { FormName: 'fclients', View: 'datasheet', DataMode: 'readOnly' }));   // the stored spelling
    expect(d.dispatch).toHaveBeenLastCalledWith({ type: 'open', kind: 'form', name: 'FClients', mode: 'datasheet', args: { dataMode: 'readOnly' } });
  });

  it('OpenForm in Design view takes no arguments; an open the form refuses (its record kept) fails the action', async () => {
    open(stubForm('FClients'));
    await perform(call('OpenForm', { FormName: 'FClients', View: 'design', WhereCondition: '[Ville] = "Lyon"', DataMode: 'edit' }));
    expect(d.dispatch).toHaveBeenLastCalledWith({ type: 'open', kind: 'form', name: 'FClients', mode: 'design' });
    d.dispatch.mockResolvedValueOnce(false as never);
    await expect(perform(call('OpenForm', { FormName: 'FClients', View: 'form', WhereCondition: '[Ville] = "Lyon"' }))).rejects.toThrow('bc:actionCancelled');
  });

  it('unknown form fails the action', async () => {
    await expect(perform(call('OpenForm', { FormName: 'Absent', View: 'form' }))).rejects.toThrow('bc:notFound');
  });

  it('OpenReport: preview with its condition (waits for On Open / On No Data), print through outputSavedReport, design', async () => {
    const R = 'Factures par client';
    let done = false;
    const p = perform(call('OpenReport', { ReportName: R, View: 'preview', WhereCondition: '[Client] = "A"' })).then(() => { done = true; });
    await vi.waitFor(() => expect(d.dispatch).toHaveBeenLastCalledWith({ type: 'open', kind: 'report', name: R, mode: 'run', args: { where: '[Client] = "A"' } }));
    expect(done).toBe(false);   // the preview has not passed On Open yet
    reportShown(R, true);
    await p;
    const q = perform(call('OpenReport', { ReportName: R, View: 'preview' }));
    await vi.waitFor(() => expect(d.dispatch).toHaveBeenCalledTimes(2));
    reportShown(R, false);   // On Open or On No Data cancelled, or the preview closed first
    await expect(q).rejects.toThrow('bc:actionCancelled');
    await perform(call('OpenReport', { ReportName: R, View: 'print', WhereCondition: '[Client] = "A"' }));
    expect(outputSavedReport).toHaveBeenCalledWith(modal, R, 'printer', '[Client] = "A"');   // the Where Condition, as the preview
    outputSavedReport.mockResolvedValueOnce(true);   // its On Open cancelled
    await expect(perform(call('OpenReport', { ReportName: R, View: 'print' }))).rejects.toThrow('bc:actionCancelled');
    await perform(call('OpenReport', { ReportName: 'Factures par client', View: 'design' }));
    expect(d.dispatch).toHaveBeenLastCalledWith({ type: 'open', kind: 'report', name: 'Factures par client', mode: 'design' });
  });

  it('OpenQuery: a select query opens, an action query runs through runActionFlow', async () => {
    await perform(call('OpenQuery', { QueryName: 'QSel', View: 'datasheet' }));
    expect(d.dispatch).toHaveBeenLastCalledWith({ type: 'open', kind: 'query', name: 'QSel', mode: 'run' });
    await perform(call('OpenQuery', { QueryName: 'QMaj', View: 'datasheet' }));
    expect(runActionFlow).toHaveBeenCalledWith({ kind: 'query', name: 'QMaj' }, expect.objectContaining({ warnings: true }));
    await expect(perform(call('OpenTable', { TableName: 'Absent', View: 'datasheet' }))).rejects.toThrow('bc:notFound||Absent');
  });

  it('OpenQuery and OpenTable with DataMode readOnly open the datasheet read-only; without it, as before', async () => {
    await perform(call('OpenQuery', { QueryName: 'QSel', View: 'datasheet', DataMode: 'readOnly' }));
    expect(d.dispatch).toHaveBeenLastCalledWith({ type: 'open', kind: 'query', name: 'QSel', mode: 'run', args: { dataMode: 'readOnly' } });
    await perform(call('OpenQuery', { QueryName: 'QSel', View: 'datasheet', DataMode: '' }));
    expect(d.dispatch).toHaveBeenLastCalledWith({ type: 'open', kind: 'query', name: 'QSel', mode: 'run' });
    await perform(call('OpenTable', { TableName: 'clients', View: 'datasheet', DataMode: 'readOnly' }));
    expect(d.dispatch).toHaveBeenLastCalledWith({ type: 'open', kind: 'table', name: 'Clients', mode: 'datasheet', args: { dataMode: 'readOnly' } });
    await perform(call('OpenTable', { TableName: 'Clients', View: 'datasheet' }));
    expect(d.dispatch).toHaveBeenLastCalledWith({ type: 'open', kind: 'table', name: 'Clients', mode: 'datasheet' });
    await perform(call('OpenTable', { TableName: 'Clients', View: 'design', DataMode: 'readOnly' }));
    expect(d.dispatch).toHaveBeenLastCalledWith({ type: 'open', kind: 'table', name: 'Clients', mode: 'design' });
  });

  it('RunMenuCommand selects, copies and pastes on the event form; no form fails as the other form actions do', async () => {
    const f = open(stubForm('FCommandes'));
    const ev = { event: ctx() };
    await perform(call('RunMenuCommand', { Command: 'selectRecord' }, ev));
    await perform(call('RunMenuCommand', { Command: 'copy' }, ev));
    await perform(call('RunMenuCommand', { Command: 'paste' }, ev));
    await perform(call('RunMenuCommand', { Command: 'printSelection' }, ev));
    await perform(call('RunMenuCommand', { Command: 'print' }, ev));
    expect([f.selectRecord.mock.calls.length, f.copyRecord.mock.calls.length, f.pasteRecord.mock.calls.length, f.printRecord.mock.calls.length, f.printAll.mock.calls.length]).toEqual([1, 1, 1, 1, 1]);   // print: every record; printSelection: the current one
    await expect(perform(call('RunMenuCommand', { Command: 'cut' }, ev))).rejects.toThrow('bc:commandUnavailable');
    const active = vi.spyOn(d, 'active').mockReturnValue(undefined as never);
    await expect(perform(call('RunMenuCommand', { Command: 'copy' }))).rejects.toThrow('bc:noActiveForm');
    active.mockRestore();
  });

  it('describe: [MacroError]![Description] is the sentence of the Action Failed window (Access words for the numbered failures)', () => {
    const h = shellHost(d, { singleStep: false });
    const f = (code: 'actionFailed' | 'expression', detail?: string, action = 'RunMenuCommand') => ({ macro: 'M', action, raw: {}, code, number: 2004, detail });
    expect(h.describe!(f('actionFailed', 'bc:commandUnavailable'))).toBe(i18n.t('macro.error.notAvailable', { action: i18n.t('macro.action.RunMenuCommand') }));
    expect(h.describe!(f('actionFailed', 'bc:notFound||Nope', 'OpenForm'))).toBe(i18n.t('macro.error.notFoundForm', { name: 'Nope' }));   // not « bc:notFound||Nope » (macros-06)
    expect(h.describe!(f('actionFailed', 'bc:repeatCount', 'RunMacro'))).toBe(i18n.t('macro.error.repeatCount'));
    expect(h.describe!(f('expression', 'divByZero'))).toBe(i18n.t('macro.error.expr.divByZero'));
  });

  describe('formMember: [Form]! and [Screen]!', () => {
    const member = async (path: string[], event?: EventContext) => shellHost(d, { singleStep: false }).formMember!(path, event);
    const formWith = (o: { newRecord: boolean; dirty: boolean; previous: string | null; active: string | null }) =>
      open({ ...stubForm('FCommandes'), newRecord: () => o.newRecord, dirty: () => o.dirty, previousControl: () => o.previous, activeControl: () => o.active });
    it('reads the event form: the booleans and the control names', async () => {
      formWith({ newRecord: true, dirty: false, previous: 'Nom', active: 'Bouton' });
      expect(await member(['Form', 'NewRecord'], ctx())).toEqual(bool(true));
      expect(await member(['Form', 'dirty'], ctx())).toEqual(bool(false));
      expect(await member(['Screen', 'PreviousControl', 'Name'], ctx())).toEqual(str('Nom'));
      expect(await member(['Screen', 'ActiveControl', 'Name'], ctx())).toEqual(str('Bouton'));
    });
    it('[Screen]![ActiveControl] alone is the value of the active control; none: unknownField, never Null', async () => {
      const f = formWith({ newRecord: false, dirty: false, previous: null, active: 'Liste' });
      (f as { value: unknown }).value = (c: string) => { if (c === 'Liste') return num(7); throw new Error('bc:notFound'); };
      expect(await member(['Screen', 'ActiveControl'], ctx())).toEqual(num(7));
      formWith({ newRecord: false, dirty: false, previous: null, active: null });
      await expect(member(['Screen', 'ActiveControl'], ctx())).rejects.toMatchObject({ code: 'unknownField' });
      // a button or a label has no value of its own: FormInstance.value throws unknownField (envValue), a failure here, never Null
      const g = formWith({ newRecord: false, dirty: false, previous: null, active: 'Bouton' });
      (g as { value: unknown }).value = () => { throw new ExprRuntimeError('unknownField', 'Bouton'); };
      await expect(member(['Screen', 'ActiveControl'], ctx())).rejects.toMatchObject({ code: 'unknownField' });
      await expect(member(['Screen', 'PreviousControl'], ctx())).rejects.toMatchObject({ code: 'unknownField' });
    });
    it('another member, a control without name (no previous one), no form: unknownField, never a crash', async () => {
      formWith({ newRecord: false, dirty: false, previous: null, active: null });
      for (const p of [['Form', 'Other'], ['Screen', 'PreviousControl', 'Name'], ['Screen', 'ActiveControl', 'Name'], ['Screen', 'Other', 'Name'], ['Screen', 'PreviousControl', 'Tag']]) {
        await expect(member(p, ctx()), p.join('!')).rejects.toMatchObject({ code: 'unknownField' });
      }
      await expect(member(['Form', 'NewRecord'], ctx({ object: { kind: 'form', name: 'Absent' } }))).rejects.toMatchObject({ code: 'unknownField' });   // not open
      await expect(member(['Form', 'NewRecord'])).rejects.toMatchObject({ code: 'unknownField' });   // no event: the active tab is a table
    });
    it('without an event, the active form', async () => {
      const f = formWith({ newRecord: true, dirty: true, previous: null, active: null });
      const act = vi.spyOn(d, 'active').mockReturnValue(tab(f.tabId, 'form', 'FCommandes'));
      expect(await member(['Form', 'Dirty'])).toEqual(bool(true));
      act.mockRestore();
    });
    it('a report event: unknownField, even with a form as the active tab', async () => {
      const f = formWith({ newRecord: true, dirty: true, previous: null, active: null });
      const act = vi.spyOn(d, 'active').mockReturnValue(tab(f.tabId, 'form', 'FCommandes'));
      await expect(member(['Form', 'Dirty'], ctx({ object: { kind: 'report', name: 'R' } }))).rejects.toMatchObject({ code: 'unknownField' });
      act.mockRestore();
    });
  });

  it('RunSQL refuses a select', async () => {
    await expect(perform(call('RunSQL', { SQLStatement: 'SELECT * FROM Clients;' }))).rejects.toThrow(/runSqlSelect/);
    expect(runActionFlow).not.toHaveBeenCalled();
  });

  it('SetWarnings off reaches runActionFlow and resets after the run', async () => {
    macros = { W: m([act('SetWarnings', { WarningsOn: 'no' }), act('RunSQL', { SQLStatement: 'DELETE FROM Clients;' })]), R: m([act('RunSQL', { SQLStatement: 'DELETE FROM Clients;' })]) };
    expect(await runMacroByName('W')).toEqual({ ok: true });
    expect(runActionFlow).toHaveBeenLastCalledWith({ kind: 'sql', sql: 'DELETE FROM Clients;' }, expect.objectContaining({ warnings: false }));
    expect(await runMacroByName('R')).toEqual({ ok: true });
    expect(runActionFlow).toHaveBeenLastCalledWith({ kind: 'sql', sql: 'DELETE FROM Clients;' }, expect.objectContaining({ warnings: true }));
  });

  it('CloseWindow without arguments closes the active tab', async () => {
    await perform(call('CloseWindow', { ObjectType: '', ObjectName: '' }));
    expect(d.closeTab).toHaveBeenCalledWith(tab('b', 'table', 'Clients'));
    await perform(call('CloseWindow', { ObjectType: 'form', ObjectName: 'fclients' }));
    expect(d.closeTab).toHaveBeenLastCalledWith(tab('a', 'form', 'FClients'));
    await perform(call('CloseWindow', { ObjectType: 'report', ObjectName: 'Absent' }));   // not open: nothing
    expect(d.closeTab).toHaveBeenCalledTimes(2);
  });

  it('MessageBox beeps and shows its title, Beep beeps, Quit and CloseDatabase go through the shell', async () => {
    await perform(call('MessageBox', { Message: 'Bonjour', Beep: 'yes', Type: 'information', Title: '' }));
    expect(beep).toHaveBeenCalledTimes(1);
    expect(modal.custom).toHaveBeenCalledWith(expect.any(Function), { titleKey: 'macro.msgbox.title', titleParams: { title: 'BaseCraft' } });
    await perform(call('Beep', {}));
    await perform(call('Quit', {}));
    await perform(call('CloseDatabase', {}));
    expect(beep).toHaveBeenCalledTimes(2);
    expect(d.quit).toHaveBeenCalled();
    expect(d.closeBase).toHaveBeenCalled();
  });

  it('Single Step asks before each action: Step runs it, Continue stops asking, Stop All ends the run (ok); not asked without it', async () => {
    macros = { M: m([act('Beep'), act('Beep'), act('Beep')]) };
    const answers = ['step', 'continue'];
    vi.mocked(modal.custom).mockImplementation(async (_r, o) => { shown.push(o.titleKey); return (o.titleKey === 'macro.step.title' ? answers.shift() : true) as never; });
    expect(await runMacroByName('M', { singleStep: true })).toEqual({ ok: true });
    expect([shown, beep.mock.calls.length]).toEqual([['macro.step.title', 'macro.step.title'], 3]);
    shown = []; beep.mockClear();
    vi.mocked(modal.custom).mockImplementation(async (_r, o) => { shown.push(o.titleKey); return 'stopAll' as never; });
    expect(await runMacroByName('M', { singleStep: true })).toEqual({ ok: true });
    expect([shown, beep.mock.calls.length]).toEqual([['macro.step.title'], 0]);
    shown = [];
    expect(await runMacroByName('M')).toEqual({ ok: true });
    expect([shown, beep.mock.calls.length]).toEqual([[], 3]);
    vi.mocked(modal.custom).mockImplementation(async (_r, o) => { shown.push(o.titleKey); return true as never; });
  });

  it('an unsaved definition runs instead of the stored one (and answers for its own submacros); other macros stay the stored ones', async () => {
    macros = { M: m([act('Beep')]), N: m([act('Beep')]) };
    expect(await runMacroByName('M', { unsaved: m([act('Beep'), act('Beep')]) })).toEqual({ ok: true });
    expect(beep).toHaveBeenCalledTimes(2);
    beep.mockClear();
    expect(await runMacroByName('Nouvelle', { unsaved: m([act('Beep'), act('Beep'), act('Beep')]) })).toEqual({ ok: true });   // never saved: no notFound
    expect(beep).toHaveBeenCalledTimes(3);
  });

  it('a blocked action shows Action Failed and brings the security bar back; temporary variables live until cleared', async () => {
    enabled = false;
    macros = { M: m([act('SetTempVar', { Name: 'v', Expression: '1' }), act('RunSQL', { SQLStatement: 'DELETE FROM Clients;' })]), N: m([act('MessageBox', { Message: '=[TempVars]![v]' })]) };
    let bar = 0;
    const off = onContentBlocked(() => { bar++; });
    const r = await runMacroByName('M');
    off();
    expect(r).toMatchObject({ ok: false, failure: { code: 'blocked' } });
    expect(bar).toBe(1);
    expect(shown).toEqual(['macro.failed.title']);
    expect(runActionFlow).not.toHaveBeenCalled();
    const host = shellHost(d, { singleStep: false });
    expect(host.tempVars.get('v')).toMatchObject({ v: 1 });
    clearTempVars();
    expect(host.tempVars.size).toBe(0);
  });

  it('an action query answered No fails the action; OnError Next goes on; a blocked one stops the run', async () => {
    const sql = { SQLStatement: 'DELETE FROM Clients;' };
    macros = { M: m([act('RunSQL', sql), act('Beep')]), N: m([act('OnError', { GoTo: 'next' }), act('RunSQL', sql), act('Beep')]) };
    runActionFlow.mockResolvedValueOnce('cancelled');
    const r = await runMacroByName('M');
    expect(r).toMatchObject({ ok: false, failure: { code: 'actionFailed', action: 'RunSQL', detail: 'bc:actionCancelled' } });
    expect(beep).not.toHaveBeenCalled();
    if (r && !r.ok) expect(failureMessage(r.failure)).toBe(i18n.t('macro.error.actionCancelled', { action: i18n.t('macro.action.RunSQL') }));
    runActionFlow.mockResolvedValueOnce('failed');
    expect(await runMacroByName('N')).toEqual({ ok: true });
    expect(beep).toHaveBeenCalledTimes(1);
    runActionFlow.mockResolvedValueOnce('blocked');   // the content was disabled meanwhile: OnError does not go on
    expect(await runMacroByName('N')).toMatchObject({ ok: false, failure: { code: 'blocked' } });
    expect(beep).toHaveBeenCalledTimes(1);
  });

  it('a document kept open fails CloseWindow, Quit and CloseDatabase; once closed, the run ends there', async () => {
    d.closeTab.mockResolvedValueOnce(false);
    await expect(perform(call('CloseWindow', { ObjectType: '', ObjectName: '' }))).rejects.toThrow('bc:actionCancelled');
    for (const [action, fn] of [['Quit', d.quit], ['CloseDatabase', d.closeBase]] as const) {
      macros = { M: m([act(action), act('Beep')]) };
      expect(await runMacroByName('M')).toEqual({ ok: true });
      expect(fn).toHaveBeenCalledTimes(1);
      expect(beep).not.toHaveBeenCalled();
      fn.mockResolvedValueOnce(false);
      expect(await runMacroByName('M')).toMatchObject({ ok: false, failure: { action, detail: 'bc:actionCancelled' } });
      expect(beep).not.toHaveBeenCalled();
    }
  });

  it('one run at a time: a run asked during another is ignored with a beep', async () => {
    macros = { M: m([act('MessageBox', { Message: 'x', Beep: 'no' })]) };
    let release!: () => void;
    vi.mocked(modal.custom).mockImplementationOnce(() => new Promise((r) => { release = () => r(true as never); }));
    const first = runMacroByName('M');
    await vi.waitFor(() => expect(modal.custom).toHaveBeenCalledTimes(1));
    expect(await runMacroByName('M')).toBeNull();
    expect(beep).toHaveBeenCalledTimes(1);
    release();
    expect(await first).toEqual({ ok: true });
    expect(await runMacroByName('M')).toEqual({ ok: true });   // released at its end
    expect(modal.custom).toHaveBeenCalledTimes(2);
  });

  it('[Forms]! is read in a run outside an event (Navigation Pane, Run Macro, RunMacro inside them)', async () => {
    open(stubForm('FClients'));
    macros = { M: m([act('SetTempVar', { Name: 'v', Expression: '[Forms]![FClients]![Ville]' }), act('RunMacro', { MacroName: 'N' })]),
      N: m([act('SetTempVar', { Name: 'w', Expression: '[Forms]![FClients]![Ville]' })]) };
    expect(await runMacroByName('M')).toEqual({ ok: true });
    const host = shellHost(d, { singleStep: false });
    expect([host.tempVars.get('v'), host.tempVars.get('w')]).toEqual([str('x'), str('x')]);
  });

  it('names with submacros', async () => {
    macros = { N: m([act('Beep')]), M: m([act('Beep'), { k: 'submacro', name: 'S', items: [] }]) };
    expect(await macroNamesWithSubs()).toEqual(['M', 'M.S', 'N']);
  });
});

describe('events and form actions', () => {
  it('runEvent: CancelEvent cancels; none does nothing', async () => {
    expect(await runEvent({ kind: 'none' }, ctx())).toBe(false);
    expect(await runEvent({ kind: 'other', text: '[Event Procedure]' }, ctx())).toBe(false);
    expect(await runEvent({ kind: 'embedded', def: m([act('CancelEvent')]) }, ctx({ event: 'BeforeUpdate', cancellable: true }))).toBe(true);
    expect(await runEvent({ kind: 'embedded', def: m([act('CancelEvent')]) }, ctx())).toBe(false);   // not cancellable
    setMacroShell(null);
    expect(await runEvent({ kind: 'embedded', def: m([act('CancelEvent')]) }, ctx({ cancellable: true }))).toBe(false);   // no base
  });

  it('a failing guard cancels and is shown once; a failure in a non-cancellable event does not cancel', async () => {
    expect(await runEvent({ kind: 'macro', name: 'Absent' }, ctx({ cancellable: true }))).toBe(true);
    expect(shown).toEqual(['macro.failed.title']);
    expect(await runEvent({ kind: 'macro', name: 'Absent' }, ctx())).toBe(false);
  });

  it('a blocked action in an event brings the security bar back and cancels the guard', async () => {
    enabled = false;
    let bar = 0;
    const off = onContentBlocked(() => { bar++; });
    const r = await runEvent({ kind: 'embedded', def: m([act('SetValue', { Item: '[Nom]', Expression: '1' })]) }, ctx({ cancellable: true }));
    off();
    expect([r, bar, shown]).toEqual([true, 1, ['macro.failed.title']]);
  });

  it('events bypass the one-run-at-a-time rule of manual runs (R6)', async () => {
    const f = open(stubForm('FCommandes'));
    macros = { M: m([act('GoToRecord', { Record: 'next' })]) };
    f.goToRecord.mockImplementationOnce(async () => {
      expect(await runEvent({ kind: 'embedded', def: m([act('Beep')]) }, ctx({ event: 'OnCurrent' }))).toBe(false);
    });
    const active = vi.spyOn(d, 'active').mockReturnValue(tab('t-FCommandes', 'form', 'FCommandes'));
    expect(await runMacroByName('M')).toEqual({ ok: true });
    active.mockRestore();
    expect(beep).toHaveBeenCalledTimes(1);
  });

  it('nesting stops at 20', async () => {
    const f = open(stubForm('FCommandes'));
    const binding: EventBinding = { kind: 'embedded', def: m([act('Beep'), act('GoToRecord', { Record: 'next' })]) };
    f.goToRecord.mockImplementation(async () => { await runEvent(binding, ctx({ event: 'OnCurrent' })); });   // On Current raises On Current
    expect(await runEvent(binding, ctx({ event: 'OnCurrent' }))).toBe(false);
    expect(beep).toHaveBeenCalledTimes(MAX_EVENT_DEPTH);
    expect(shown).toEqual(['macro.failed.title']);
    const render = vi.mocked(modal.custom).mock.calls[0]![0] as unknown as (close: () => void) => { props: { f: { code: string } } };
    const failure = render(() => {}).props.f as Parameters<typeof failureMessage>[0];
    expect(failure.code).toBe('tooDeep');
    expect(failureMessage(failure)).toBe(i18n.t('macro.error.eventTooDeep'));
    expect(await runEvent({ kind: 'embedded', def: m([act('Beep')]) }, ctx())).toBe(false);   // the counter came back down
    expect(beep).toHaveBeenCalledTimes(MAX_EVENT_DEPTH + 1);
  });

  it('ExportWithFormatting writes at OutputFile, or asks where with no file; cancel, too many rows and unknown objects fail', async () => {
    exportExcelTo.mockClear(); exportExcel.mockClear();
    const path = 'C:/out/Ventes.xlsx';
    await perform(call('ExportWithFormatting', { ObjectType: 'query', ObjectName: 'qsel', OutputFormat: 'excel', OutputFile: path }));
    expect(exportExcelTo).toHaveBeenCalledWith({ ref: { kind: 'query', name: 'QSel' } }, path);   // the stored spelling
    await perform(call('ExportWithFormatting', { ObjectType: 'table', ObjectName: 'clients', OutputFormat: 'excel', OutputFile: path }));
    expect(exportExcelTo).toHaveBeenLastCalledWith({ ref: { kind: 'table', name: 'Clients' } }, path);
    expect(exportExcel).not.toHaveBeenCalled();
    await perform(call('ExportWithFormatting', { ObjectType: 'table', ObjectName: 'Clients', OutputFormat: 'excel', OutputFile: '  ' }));   // the dialog, the object's name proposed
    expect(exportExcel).toHaveBeenCalledWith({ ref: { kind: 'table', name: 'Clients' } }, 'Clients');
    exportExcel.mockResolvedValueOnce({ ok: false, reason: 'cancelled' });
    await expect(perform(call('ExportWithFormatting', { ObjectType: 'table', ObjectName: 'Clients', OutputFile: '' }))).rejects.toThrow('bc:actionCancelled');
    exportExcelTo.mockResolvedValueOnce({ ok: false, reason: 'tooManyRows', limit: 1048575 });
    await expect(perform(call('ExportWithFormatting', { ObjectType: 'table', ObjectName: 'Clients', OutputFile: path }))).rejects.toThrow('bc:tooManyRows||1048575');
    exportExcelTo.mockRejectedValueOnce(new Error('bc:folderMissing'));
    await expect(perform(call('ExportWithFormatting', { ObjectType: 'table', ObjectName: 'Clients', OutputFile: path }))).rejects.toThrow('bc:folderMissing');
    await expect(perform(call('ExportWithFormatting', { ObjectType: 'query', ObjectName: 'Absent', OutputFile: path }))).rejects.toThrow('bc:notFound');
    expect(exportExcelTo).toHaveBeenCalledTimes(4);
  });

  it('ExportWithFormatting is refused while content is not enabled, as RunSQL is; its failures read in the user language', async () => {
    macros = { M: m([act('ExportWithFormatting', { ObjectType: 'table', ObjectName: 'Clients', OutputFormat: 'excel', OutputFile: 'C:/out/a.xlsx' })]) };
    exportExcelTo.mockClear();
    enabled = false;
    expect(await runMacroByName('M')).toMatchObject({ ok: false, failure: { code: 'blocked', action: 'ExportWithFormatting' } });
    expect(exportExcelTo).not.toHaveBeenCalled();
    enabled = true;
    const f = (detail: string) => ({ macro: 'M', action: 'ExportWithFormatting', raw: {}, code: 'actionFailed' as const, number: 2501, detail });
    expect(failureMessage(f('bc:folderMissing'))).toContain(i18n.t('macro.error.folderMissing'));
    expect(failureMessage(f('bc:tooManyRows||1048575'))).toContain('Excel');
  });

  it('EMailDatabaseObject lays the report out for a mail draft with the fields as given; an unknown report and a cancelled On Open fail; refused while content is not enabled', async () => {
    outputSavedReport.mockClear();
    const R = 'Factures par client';
    await perform(call('EMailDatabaseObject', { ObjectType: 'report', ObjectName: 'factures PAR client', OutputFormat: 'pdf', To: 'a@example.com; b@example.com', Subject: 'Mensuel & co', MessageText: 'l1\r\nl2' }));
    expect(outputSavedReport).toHaveBeenCalledWith(modal, R, { mail: { to: 'a@example.com; b@example.com', cc: '', bcc: '', subject: 'Mensuel & co', body: 'l1\r\nl2' } });   // the stored spelling
    outputSavedReport.mockResolvedValueOnce(true);
    await expect(perform(call('EMailDatabaseObject', { ObjectName: R }))).rejects.toThrow('bc:actionCancelled');
    await expect(perform(call('EMailDatabaseObject', { ObjectName: 'Absent' }))).rejects.toThrow('bc:notFound');
    outputSavedReport.mockClear();
    macros = { M: m([act('EMailDatabaseObject', { ObjectType: 'report', ObjectName: R, OutputFormat: 'pdf', To: 'a@example.com' })]) };
    enabled = false;
    expect(await runMacroByName('M')).toMatchObject({ ok: false, failure: { code: 'blocked', action: 'EMailDatabaseObject' } });
    expect(outputSavedReport).not.toHaveBeenCalled();
    enabled = true;
    const f = (detail: string) => ({ macro: 'M', action: 'EMailDatabaseObject', raw: {}, code: 'actionFailed' as const, number: 2501, detail });
    expect(failureMessage(f('bc:mailUnavailable'))).toContain(i18n.t('macro.error.mailUnavailable'));
    expect(failureMessage(f('bc:writeFailed'))).toContain(i18n.t('macro.error.writeFailed'));
  });

  it('SearchForRecord asks the form of the event (or the named one) for the condition and the record', async () => {
    const f = open(stubForm('FCommandes')), g = open(stubForm('FClients', 'a'));
    const ev = { event: ctx({ object: { kind: 'form', name: 'FCommandes' } }) };
    await perform(call('SearchForRecord', { ObjectType: '', Record: 'first', WhereCondition: '[Id] = 3' }, ev));
    expect(f.searchForRecord).toHaveBeenCalledWith('[Id] = 3', 'first');
    f.searchForRecord.mockResolvedValueOnce(false);
    await expect(perform(call('SearchForRecord', { ObjectType: '', Record: 'next', WhereCondition: '[Id] = 4' }, ev))).resolves.toBeUndefined();   // no match: no failure
    await perform(call('SearchForRecord', { ObjectType: 'form', ObjectName: 'fclients', Record: 'last', WhereCondition: '[Id] = 5' }, ev));
    expect(g.searchForRecord).toHaveBeenCalledWith('[Id] = 5', 'last');
    f.searchForRecord.mockRejectedValueOnce(new Error('bc:saveRefused'));
    await expect(perform(call('SearchForRecord', { ObjectType: '', Record: 'first', WhereCondition: '[Id] = 3' }, ev))).rejects.toThrow('bc:saveRefused');
  });

  it('form actions reach the event\'s form, else the active tab\'s; none fails', async () => {
    const f = open(stubForm('FCommandes')), g = open(stubForm('FClients', 'a'));
    const ev = { event: ctx({ object: { kind: 'form', name: 'FCommandes' } }) };
    await perform(call('GoToRecord', { ObjectType: '', Record: 'goTo', Offset: '3' }, ev));
    expect(f.goToRecord).toHaveBeenCalledWith('goTo', 3);
    await perform(call('GoToRecord', { ObjectType: '', Record: 'next' }, ev));
    expect(f.goToRecord).toHaveBeenLastCalledWith('next', 1);
    await perform(call('GoToRecord', { ObjectType: '', Record: 'first' }, ev));
    expect(f.goToRecord).toHaveBeenLastCalledWith('first');
    await perform(call('GoToRecord', { ObjectType: 'form', ObjectName: 'fclients', Record: 'previous', Offset: '2' }, ev));
    expect(g.goToRecord).toHaveBeenCalledWith('previous', 2);
    await expect(perform(call('GoToRecord', { ObjectType: '', Record: 'goTo', Offset: 'x' }, ev))).rejects.toThrow(/cantGoToRecord/);
    await expect(perform(call('GoToRecord', { ObjectType: '', Record: 'next', Offset: '0' }, ev))).rejects.toThrow(/cantGoToRecord/);
    await expect(perform(call('GoToRecord', { ObjectType: '', Record: 'goTo', Offset: '0' }, ev))).rejects.toThrow(/cantGoToRecord/);
    await perform(call('GoToControl', { ControlName: 'Nom' }, ev));
    await perform(call('ApplyFilter', { WhereCondition: '[Ville] = "Lyon"' }, ev));
    await perform(call('ShowAllRecords', {}, ev));
    await perform(call('Requery', {}, ev));
    await perform(call('Requery', { ControlName: 'Liste' }, ev));
    await perform(call('SaveRecord', {}, ev));
    await perform(call('UndoRecord', {}, ev));
    await perform(call('RefreshRecord', {}, ev));
    expect([f.goToControl.mock.calls, f.applyFilter.mock.calls, f.showAllRecords.mock.calls.length, f.requery.mock.calls, f.saveRecord.mock.calls.length,
      f.undoRecord.mock.calls.length, f.refreshRecord.mock.calls.length]).toEqual([[['Nom']], [['[Ville] = "Lyon"']], 1, [[undefined], ['Liste']], 1, 1, 1]);
    const active = vi.spyOn(d, 'active').mockReturnValue(tab('a', 'form', 'FClients'));   // no event: the active tab's form (a dialog when one is open)
    await perform(call('SaveRecord', {}));
    expect(g.saveRecord).toHaveBeenCalledTimes(1);
    active.mockReturnValue(tab('b', 'table', 'Clients'));
    await expect(perform(call('SaveRecord', {}))).rejects.toThrow('bc:noActiveForm');
    active.mockRestore();
  });

  it('DeleteRecord follows the run\'s SetWarnings', async () => {
    const f = open(stubForm('FCommandes'));
    expect(await runEvent({ kind: 'embedded', def: m([act('SetWarnings', { WarningsOn: 'no' }), act('DeleteRecord')]) }, ctx())).toBe(false);
    expect(await runEvent({ kind: 'embedded', def: m([act('DeleteRecord')]) }, ctx())).toBe(false);
    expect(f.deleteRecord.mock.calls).toEqual([[false], [true]]);
  });

  it('SetProperty parses its value', async () => {
    const f = open(stubForm('FCommandes'));
    const ev = { event: ctx({ control: 'Bouton' }) };
    const set = async (Property: string, Value: string, ControlName = 'Total') => {
      await perform(call('SetProperty', { ControlName, Property, Value }, ev));
      return f.setProperty.mock.lastCall;
    };
    expect(await set('visible', 'Non')).toEqual(['Total', 'visible', bool(false)]);
    expect(await set('enabled', 'VRAI')).toEqual(['Total', 'enabled', bool(true)]);
    expect(await set('locked', '-1')).toEqual(['Total', 'locked', bool(true)]);
    await expect(set('locked', 'peut-être')).rejects.toThrow(/badValue/);
    expect(await set('width', '2,5')).toEqual(['Total', 'width', num(1418)]);
    expect(await set('top', '1 cm')).toEqual(['Total', 'top', num(567)]);
    await expect(set('left', 'loin')).rejects.toThrow(/badValue/);
    expect(await set('foreColor', '#FF8000')).toEqual(['Total', 'foreColor', str('#ff8000')]);
    expect(await set('backColor', '255')).toEqual(['Total', 'backColor', str('#ff0000')]);   // BGR: 255 is red
    expect(await set('backColor', '16711680')).toEqual(['Total', 'backColor', str('#0000ff')]);
    await expect(set('backColor', 'rouge')).rejects.toThrow(/badValue/);
    expect(await set('caption', 'Total HT')).toEqual(['Total', 'caption', str('Total HT')]);
    expect(await set('value', '12.5')).toEqual(['Total', 'value', { t: 'num', v: 12.5, d: '12.5' }]); // a Decimal
    expect(await set('value', '"a"')).toEqual(['Total', 'value', str('a')]);
    expect(await set('value', 'Dupont et fils')).toEqual(['Total', 'value', str('Dupont et fils')]);
    expect(await set('visible', 'non', '')).toEqual(['Bouton', 'visible', bool(false)]);   // no control: the event's
    await expect(perform(call('SetProperty', { ControlName: 'T', Property: 'visible', Value: 'non' },
      { event: ctx({ object: { kind: 'report', name: 'R' }, event: 'OnOpen' }) }))).rejects.toThrow(/propertyNotSupported/);   // no band
    expect(f.setProperty).toHaveBeenCalledTimes(13);
  });

  it('SetProperty in On Format acts on the band (R9, R10)', async () => {
    const e: SectionEvent = { section: 'groupHeader', groupLevel: 0, formatCount: 1, page: 1, values: { Client: str('A') }, visible: { Client: true, Etiquette: true },
      sectionVisible: true, cancel: false, height: 454, field: () => null };
    const set = (ControlName: string, Property: string, Value: string) =>
      perform(call('SetProperty', { ControlName, Property, Value }, { event: ctx({ object: { kind: 'report', name: 'R' }, event: 'OnFormat', report: e }) }));
    await set('client', 'visible', 'Non'); await set('Etiquette', 'value', '12'); await set('groupheader0', 'height', '1'); await set('GroupHeader0', 'visible', 'Non');
    expect(e).toMatchObject({ visible: { Client: false, Etiquette: true }, values: { Client: str('A'), Etiquette: num(12) }, height: 567, sectionVisible: false });
    await expect(set('Client', 'enabled', 'Non')).rejects.toThrow(/propertyNotSupported/);
    await expect(set('GroupHeader0', 'value', '1')).rejects.toThrow(/propertyNotSupported/);
    await set('Detail', 'visible', 'Non'); await set('Montant', 'value', '1');   // not in the band being formatted: nothing (R9)
    expect(e).toMatchObject({ visible: { Client: false, Etiquette: true }, values: { Client: str('A'), Etiquette: num(12) }, sectionVisible: false });
    expect(Object.keys(e.values)).toEqual(['Client', 'Etiquette']);
  });

  it('SetValue reaches [Forms]![F]![C] or the current form\'s control; anything else is a bad reference', async () => {
    const f = open(stubForm('FCommandes')), g = open(stubForm('FClients', 'a'));
    const ev = { event: ctx() };
    await perform(call('SetValue', { Item: '[Forms]![FClients]![Ville]', Expression: str('Lyon') }, ev));
    expect(g.setValue).toHaveBeenCalledWith('Ville', str('Lyon'));
    await perform(call('SetValue', { Item: '[Total]', Expression: num(3) }, ev));
    expect(f.setValue).toHaveBeenCalledWith('Total', num(3));
    await expect(perform(call('SetValue', { Item: '[Forms]![Ferme]![X]', Expression: num(1) }, ev))).rejects.toThrow(/notOpen/);
    await expect(perform(call('SetValue', { Item: '[Reports]![R]![X]', Expression: num(1) }, ev))).rejects.toThrow(/badReference/);
    await expect(perform(call('SetValue', { Item: '[a] + 1', Expression: num(1) }, ev))).rejects.toThrow(/badReference/);
  });

  it('SetValue sets a property of the runtime table: of a control (path of four), of the form, never a control of that name', async () => {
    const g = open({ ...stubForm('FClients', 'a'), setNamedProp: vi.fn(), property: vi.fn((c: string) => { if (c === 'KeyPreview') throw new Error('bc:notFound||KeyPreview'); return bool(true); }) } as unknown as FormInstance) as unknown as { setNamedProp: ReturnType<typeof vi.fn>; setValue: ReturnType<typeof vi.fn> };
    const ev = { event: ctx() };
    await perform(call('SetValue', { Item: '[Forms]![FClients]![Liste].[ListRows]', Expression: num(30) }, ev));
    expect(g.setNamedProp).toHaveBeenLastCalledWith('Liste', 'ListRows', num(30));
    await perform(call('SetValue', { Item: '[Forms]![FClients].[TimerInterval]', Expression: num(500) }, ev));
    expect(g.setNamedProp).toHaveBeenLastCalledWith(null, 'TimerInterval', num(500));
    await perform(call('SetValue', { Item: '[KeyPreview]', Expression: bool(true) }, { event: ctx({ object: { kind: 'form', name: 'FClients' } }) }));
    expect(g.setNamedProp).toHaveBeenLastCalledWith(null, 'KeyPreview', bool(true));
    await perform(call('SetValue', { Item: '[Forms]![FClients]![Ville]', Expression: str('x') }, ev));
    expect(g.setValue).toHaveBeenCalledWith('Ville', str('x'));
  });

  it('an instance gone fails with notOpen', async () => {
    await expect(perform(call('GoToControl', { ControlName: 'Nom' }, { event: ctx({ object: { kind: 'form', name: 'Ferme' } }) }))).rejects.toThrow(/notOpen/);
    await expect(perform(call('GoToRecord', { ObjectType: 'form', ObjectName: 'Ferme', Record: 'next' }))).rejects.toThrow('bc:notOpen||Ferme');
  });

  it('OpenForm waits for the form to be open; a cancelled On Open fails it; Dialog waits for its close', async () => {
    objects.form = ['FClients', 'F'];
    let done = false;
    const p = perform(call('OpenForm', { FormName: 'F', View: 'form' })).then(() => { done = true; });
    await vi.waitFor(() => expect(d.dispatch).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(done).toBe(false);
    open(stubForm('F'));
    await p;
    offs.splice(0).forEach((off) => off());
    const q = perform(call('OpenForm', { FormName: 'F', View: 'form' }));
    await vi.waitFor(() => expect(d.dispatch).toHaveBeenCalledTimes(2));
    formCancelled('F');
    await expect(q).rejects.toThrow('bc:actionCancelled');
    let release!: () => void;
    const whenClosed = vi.fn((_id: string) => new Promise<void>((r) => { release = r; }));
    const host = shellHost({ ...d, whenClosed, tabs: () => [{ ...tab('dlg', 'form', 'F'), dialog: true }] }, { singleStep: false });
    done = false;
    const r = host.perform(call('OpenForm', { FormName: 'F', View: 'form', WindowMode: 'dialog' })).then(() => { done = true; });
    await vi.waitFor(() => expect(d.dispatch).toHaveBeenCalledTimes(3));
    open(stubForm('F', 'dlg'));
    await vi.waitFor(() => expect(whenClosed).toHaveBeenCalledWith('dlg'));
    expect(done).toBe(false);
    release();
    await r;
    await host.perform(call('OpenForm', { FormName: 'F', View: 'form', WindowMode: 'dialog' }));   // already open: only activated
    expect(whenClosed).toHaveBeenCalledTimes(1);
    objects.form = ['FClients'];
  });

  it('OpenForm in Dialog mode of a form open in Design view: it opens in its tab, the action waits for it to be open, not closed', async () => {
    objects.form = ['FClients', 'F'];
    const whenClosed = vi.fn(async (_id: string) => {});
    const host = shellHost({ ...d, whenClosed, tabs: () => [{ ...tab('t1', 'form', 'F'), mode: 'design' }] }, { singleStep: false });
    const p = host.perform(call('OpenForm', { FormName: 'F', View: 'form', WindowMode: 'dialog' }));
    await vi.waitFor(() => expect(d.dispatch).toHaveBeenCalledWith({ type: 'open', kind: 'form', name: 'F', mode: 'run', args: { windowMode: 'dialog' } }));
    open(stubForm('F', 't1'));   // its tab now in Form view (the reducer)
    await p;
    expect(whenClosed).not.toHaveBeenCalled();
    objects.form = ['FClients'];
  });

  it('the base closed or switched: a macro waiting for a form or a preview fails instead of hanging', async () => {
    objects.form = ['FClients', 'F'];
    const f = perform(call('OpenForm', { FormName: 'F', View: 'form' }));
    const r = perform(call('OpenReport', { ReportName: 'Factures par client', View: 'preview' }));
    await vi.waitFor(() => expect(d.dispatch).toHaveBeenCalledTimes(2));
    formCancelled(); reportShown(null, false);   // App, when the base's path changes
    await expect(f).rejects.toThrow('bc:actionCancelled');
    await expect(r).rejects.toThrow('bc:actionCancelled');
    objects.form = ['FClients'];
  });

  it('Quit, CloseDatabase or StopAllMacros in a nested run (the OK macro of a dialog) stops every run in progress, with no Action Failed', async () => {
    objects.form = ['FClients', 'F'];
    for (const stop of ['CloseDatabase', 'Quit', 'StopAllMacros']) {
      for (const after of ['resolves', 'throws']) {
        macros = { M: m([act('OpenForm', { FormName: 'F', View: 'form', WindowMode: 'dialog' }), act('Beep')]) };
        // the dialog's OK button: its macro stops everything, then the dialog goes (or the base gone, the wait fails)
        const whenClosed = vi.fn(async (_id: string) => {
          await runEvent({ kind: 'embedded', def: m([act(stop), act('Beep')]) }, ctx({ object: { kind: 'form', name: 'F' } }));
          if (after === 'throws') throw new Error('bc:noBase');
        });
        setMacroShell({ ...d, whenClosed, tabs: () => [{ ...tab('dlg', 'form', 'F'), dialog: true }] });
        d.dispatch.mockImplementationOnce((() => { open(stubForm('F', 'dlg')); }) as never);
        expect(await runMacroByName('M')).toEqual({ ok: true });
        expect([beep.mock.calls.length, shown, stop]).toEqual([0, [], stop]);
        offs.splice(0).forEach((off) => off());
      }
    }
    objects.form = ['FClients'];
  });

  it('OpenForm of a form whose own open is under way (its On Open, On Load, first On Current; A and B opening each other) does not wait for it', async () => {
    objects.form = ['FClients', 'F'];
    offs.push(registerForm(stubForm('F')));   // registered, not ready: its open events are running up the chain
    await perform(call('OpenForm', { FormName: 'F', View: 'form' }, { event: ctx({ object: { kind: 'form', name: 'F' }, event: 'OnOpen' }) }));
    await perform(call('OpenForm', { FormName: 'F', View: 'form', WindowMode: 'dialog' }, { event: ctx({ object: { kind: 'form', name: 'G' }, event: 'OnOpen' }) }));
    expect(d.dispatch).toHaveBeenCalledTimes(2);
    objects.form = ['FClients'];
  });

  it('OpenForm: an On Open cancelled before the dispatch resolves still fails the action (no wait forever)', async () => {
    objects.form = ['FClients', 'F'];
    d.dispatch.mockImplementationOnce((() => { formCancelled('F'); }) as never);   // the form mounts and cancels inside the dispatch
    await expect(perform(call('OpenForm', { FormName: 'F', View: 'form' }))).rejects.toThrow('bc:actionCancelled');
    d.dispatch.mockResolvedValueOnce(false as never);   // a refused dispatch: its own failure, no unhandled rejection
    await expect(perform(call('OpenForm', { FormName: 'F', View: 'form' }))).rejects.toThrow('bc:actionCancelled');
    objects.form = ['FClients'];
  });

  it('FindRecord not found shows a message, not a failure; FindWhat is at most 255 characters', async () => {
    const f = open(stubForm('FCommandes'));
    const ev = { event: ctx() };
    f.find.mockResolvedValueOnce(false);
    await perform(call('FindRecord', { FindWhat: 'Lyon', Match: 'whole', MatchCase: 'no', Search: 'all', OnlyCurrentField: 'yes', FindFirst: 'yes' }, ev));
    expect(f.find).toHaveBeenCalledWith({ what: 'Lyon', match: 'whole', matchCase: false, search: 'all', onlyCurrentField: true, findFirst: true });
    expect(shown).toEqual(['macro.msgbox.title']);
    await perform(call('FindRecord', { FindWhat: 'x'.repeat(255), Match: 'start', MatchCase: 'yes', Search: 'down', OnlyCurrentField: 'no', FindFirst: 'no' }, ev));
    expect(f.find).toHaveBeenLastCalledWith({ what: 'x'.repeat(255), match: 'start', matchCase: true, search: 'down', onlyCurrentField: false, findFirst: false });
    await expect(perform(call('FindRecord', { FindWhat: 'x'.repeat(256) }, ev))).rejects.toThrow(/findWhatTooLong/);
    expect(f.find).toHaveBeenCalledTimes(2);
  });

  it('the new refusals have their own words', () => {
    const f = (detail: string) => failureMessage({ macro: 'M', action: 'GoToControl', raw: {}, code: 'actionFailed', number: 2004, detail });
    const na = i18n.t('macro.error.notAvailable', { action: i18n.t('macro.action.GoToControl') });   // Access 2046
    expect(f('bc:notOpen||Ferme')).toBe(na);
    expect(f('bc:noActiveForm')).toBe(na);
    expect(f('bc:cantFocus')).toBe(i18n.t('macro.error.cantFocus'));
  });
});

describe('failureMessage', () => {
  const f = (o: object) => ({ macro: 'M', action: 'OpenForm', raw: { FormName: 'Absent' }, code: 'actionFailed' as const, number: 2004, ...o });
  it('names the missing object, the blocked action, the select given to RunSQL', () => {
    expect(failureMessage(f({ detail: 'bc:notFound||Absent' }))).toBe(i18n.t('macro.error.notFoundForm', { name: 'Absent' }));
    expect(failureMessage(f({ action: 'OpenQuery', detail: 'bc:notFound||Absent' }))).toBe(i18n.t('macro.error.notFound', { name: 'Absent' }));
    expect(failureMessage(f({ action: 'RunSQL', code: 'blocked', number: 2003 }))).toBe(i18n.t('macro.error.blocked', { action: i18n.t('macro.action.RunSQL') }));
    expect(failureMessage(f({ action: 'RunSQL', detail: 'bc:runSqlSelect' }))).toBe(i18n.t('macro.error.runSqlSelect'));
    expect(failureMessage({ macro: 'Absent', action: '', raw: {}, code: 'notFound', number: 2002, detail: 'bc:notFound' })).toContain('Absent');
  });
});

describe('RunCode (D2)', () => {
  it('shellHost.runCode calls the Python function and propagates its failure; currentShell is the set shell', async () => {
    expect(currentShell()).toBe(d);
    const host = shellHost(d, { singleStep: false });
    await host.runCode!('f', [num(1)]);
    expect(pythonCall).toHaveBeenCalledWith('Calculs', 'f', [1], { quiet: false });
    pythonCall.mockRejectedValueOnce(new Error('py'));
    await expect(host.runCode!('f', [])).rejects.toThrow('py');
  });
  it('hands the event context to the Python function (topEvent during the call)', async () => {
    const host = shellHost(d, { singleStep: false });
    const event = { cancelled: false } as unknown as EventContext;
    let seen: unknown;
    pythonCall.mockImplementationOnce(async () => { seen = topEvent(); return null; });
    await host.runCode!('f', [], event);
    expect(seen).toBe(event);
    expect(topEvent()).toBeNull();
  });
});

describe('Python events (D2 R3)', () => {
  const py = (text: string): EventBinding => { const c = parsePythonCall(text)!; return { kind: 'python', name: c.name, args: c.args, text }; };
  it('calls the function with the evaluated arguments; returns false when it succeeds', async () => {
    expect(await runEvent(py('=f([Prix])'), ctx({ field: (n) => (n === 'Prix' ? num(5) : null), cancellable: true }))).toBe(false);
    expect(pythonCall).toHaveBeenCalledWith('Calculs', 'f', [5], { quiet: false });   // On Key Down and On Dirty: quiet (run-function.ts TYPING)
  });
  it('cancel_event (cancelled set on the event) cancels; a failure cancels only a cancellable event', async () => {
    const c = ctx({ cancellable: true });
    pythonCall.mockImplementationOnce(async () => { c.cancelled = true; return null; });
    expect(await runEvent(py('=f()'), c)).toBe(true);
    pythonCall.mockRejectedValueOnce(new Error('py'));
    expect(await runEvent(py('=f()'), ctx({ cancellable: true }))).toBe(true);
    expect(d.showError).toHaveBeenCalledTimes(1);
    pythonCall.mockRejectedValueOnce(new Error('py'));
    expect(await runEvent(py('=f()'), ctx())).toBe(false);
    pythonCall.mockRejectedValueOnce(new Error('bc:pythonRestarted'));
    expect(await runEvent(py('=f()'), ctx({ cancellable: true }))).toBe(true);
    expect(d.showError).toHaveBeenCalledTimes(2);   // the restart is not shown again
  });
  it('a failure after the base was closed (halt) shows no dialog but still cancels', async () => {
    pythonCall.mockImplementationOnce(async () => { shellHost(d, { singleStep: false }).stopAll(); throw new Error('py'); });
    expect(await runEvent(py('=f()'), ctx({ cancellable: true }))).toBe(true);
    expect(d.showError).not.toHaveBeenCalled();
  });
  it('content disabled: the bar comes back, nothing runs, no cancel', async () => {
    enabled = false;
    const blocked = vi.fn(); const off = onContentBlocked(blocked);
    expect(await runEvent(py('=f()'), ctx({ cancellable: true }))).toBe(false);
    off();
    expect(blocked).toHaveBeenCalled();
    expect(pythonCall).not.toHaveBeenCalled();
  });
  it('an argument error shows an expression failure and cancels', async () => {
    expect(await runEvent(py('=f([Absent])'), ctx({ cancellable: true, field: () => { throw new Error('unknownField'); } }))).toBe(true);
    expect(shown).toEqual(['macro.failed.title']);
    expect(pythonCall).not.toHaveBeenCalled();
  });
  it('the 21st nested event is too deep', async () => {
    pythonCall.mockImplementation(async () => { await runEvent(py('=f()'), ctx()); return null; });
    await runEvent(py('=f()'), ctx());
    pythonCall.mockImplementation(async () => null);
    expect(pythonCall).toHaveBeenCalledTimes(MAX_EVENT_DEPTH);
    expect(shown).toEqual(['macro.failed.title']);
  });
});

describe('callUser in the shell host (D3 R3)', () => {
  it('shellHost.callUser calls the Python function quietly; disabled content gives contentDisabled', async () => {
    const host = shellHost(d, { singleStep: false });
    pythonCall.mockResolvedValueOnce(4.5);
    expect(await host.callUser!('remise', [num(5)])).toEqual(num(4.5));
    expect(pythonCall).toHaveBeenCalledWith('Calculs', 'remise', [5], { quiet: true });
    enabled = false;
    await expect(host.callUser!('remise', [num(5)])).rejects.toMatchObject({ code: 'contentDisabled' });
  });
});

describe('actions of batch 16 (macros-01)', () => {
  it('window actions reach the window of the active document; a tab has none and nothing happens', async () => {
    const patch = vi.fn();
    const off = registerWindow('b', { patch });
    try {
      await perform(call('MaximizeWindow', {}));
      await perform(call('MinimizeWindow', {}));
      await perform(call('RestoreWindow', {}));
      await perform(call('MoveAndSizeWindow', { Right: '1,5 cm', Down: '2 cm', Width: '10 cm', Height: '' }));   // the unit's sign or the region's unit (fr-FR: centimetres)
      await perform(call('MoveAndSizeWindow', { Right: '1"', Width: '2in' }));
      await perform(call('MoveAndSizeWindow', { Right: '100', Width: '200' }));   // a bare number: the region's unit (cm here)
      await expect(perform(call('MoveAndSizeWindow', {}))).rejects.toThrow('bc:atLeastOneValue');   // at least one value
      await expect(perform(call('MoveAndSizeWindow', { Right: 'abc' }))).rejects.toThrow('bc:badValue||abc');
      // from code (DoCmd.MoveSize, Python) the values are twips
      await shellHost(d, { singleStep: false }).perform(call('MoveAndSizeWindow', { Right: '1440', Down: '720' }, { macro: '(Python)' }));
    } finally { off(); }
    expect(patch.mock.calls.map((c) => c[0])).toEqual([{ max: true, min: false }, { min: true }, { max: false, min: false },
      { max: false, min: false, x: 57, y: 76, w: 378 }, { max: false, min: false, x: 96, w: 192 }, { max: false, min: false, x: 3780, w: 7559 }, { max: false, min: false, x: 96, y: 48 }]);
    await perform(call('MaximizeWindow', {}));   // no handle: a tab
  });

  it('SetFilter / SetOrderBy / RemoveFilterSort act on the form, or on the subform control named', async () => {
    const f = open(stubForm('FClients', 'b')), setFormProp = vi.fn(async () => {});
    Object.assign(f, { setFormProp, recordsRequest: () => null, subform: (c: string) => (c === 'Sub' ? Object.assign(stubForm('Sub'), { applyFilter: f.applyFilter, recordsRequest: () => null }) : null) });
    await perform(call('SetFilter', { WhereCondition: '[Ville] = "Lyon"' }));
    expect(f.applyFilter).toHaveBeenLastCalledWith('[Ville] = "Lyon"');
    await perform(call('SetFilter', { WhereCondition: '[Ville] = "Nice"', ControlName: 'Sub' }));
    expect(f.applyFilter).toHaveBeenLastCalledWith('[Ville] = "Nice"');
    await expect(perform(call('SetFilter', { WhereCondition: '[X] = 1', ControlName: 'Absent' }))).rejects.toThrow('bc:notFound||Absent');
    await perform(call('SetOrderBy', { OrderBy: '[Nom] DESC' }));
    expect(setFormProp.mock.calls).toEqual([['orderBy', str('[Nom] DESC')], ['orderByOn', bool(true)]]);
    await perform(call('RemoveFilterSort', {}));
    expect(f.showAllRecords).toHaveBeenCalled();
    expect(setFormProp).toHaveBeenLastCalledWith('orderByOn', bool(false));
  });

  it('a filter on a field the form does not have is refused with the field named (macros-08, Access 3070), not as a record that cannot be saved', async () => {
    const f = open(stubForm('FClients', 'b'));
    Object.assign(f, { recordsRequest: () => ({ ref: { kind: 'table', name: 'Clients' } }) });
    describeNow = async () => ({ fields: [{ name: 'Ville' }], parameters: [] });
    try {
      await perform(call('ApplyFilter', { WhereCondition: '[Ville] = "Lyon"' }));
      await expect(perform(call('ApplyFilter', { WhereCondition: '[NoField] = 1' }))).rejects.toThrow('bc:unknownFilterField||NoField');
    } finally { describeNow = plainDescribe; }
    expect(f.applyFilter).toHaveBeenCalledTimes(1);
  });

  it('FindNextRecord repeats the last FindRecord from the current record; with none it is not available', async () => {
    const f = open(stubForm('FClients', 'b'));
    await perform(call('FindRecord', { FindWhat: 'Lyon', Match: 'whole', MatchCase: 'no', Search: 'all', OnlyCurrentField: 'yes', FindFirst: 'yes' }));
    await perform(call('FindNextRecord', {}));
    expect(f.find).toHaveBeenLastCalledWith(expect.objectContaining({ what: 'Lyon', findFirst: false }));
  });

  it('RunMenuCommand: the commands that are an action of their own', async () => {
    const f = open(stubForm('FClients', 'b'));
    await perform(call('RunMenuCommand', { Command: 'goToFirst' }));
    expect(f.goToRecord).toHaveBeenLastCalledWith('first');
    await perform(call('RunMenuCommand', { Command: 'saveRecord' }));
    expect(f.saveRecord).toHaveBeenCalled();
    await perform(call('RunMenuCommand', { Command: 'undo' }));
    expect(f.undoRecord).toHaveBeenCalled();
  });

  it('NavigateTo names a category and a group as the pane shows them; LockNavigationPane locks Rename and Delete', async () => {
    const setNav = vi.fn();
    const dn = { ...d, nav: () => DEFAULT_NAV_OPTIONS, setNav };
    const run = (c: ActionCall) => shellHost(dn, { singleStep: false }).perform(c);
    await i18n.changeLanguage('en');
    await run(call('NavigateTo', { Category: 'Object Type', Group: 'Forms' }));
    expect(setNav).toHaveBeenLastCalledWith({ category: 'type', filterGroup: 'form' });
    await run(call('NavigateTo', { Category: 'object type', Group: 'All Access Objects' }));
    expect(setNav).toHaveBeenLastCalledWith({ category: 'type', filterGroup: null });
    await expect(run(call('NavigateTo', { Category: 'Nope', Group: '' }))).rejects.toThrow('bc:notFound||Nope');
    await perform(call('LockNavigationPane', { Lock: 'yes' }));
    expect(macroSession.navLocked).toBe(true);
    await perform(call('LockNavigationPane', { Lock: 'no' }));
    expect(macroSession.navLocked).toBe(false);
  });

  it('SetDisplayedCategories hides and shows categories of the pane; the last one cannot be hidden', async () => {
    const setNav = vi.fn();
    let opts = { ...DEFAULT_NAV_OPTIONS };
    const dn = { ...d, nav: () => opts, setNav: (p: Partial<typeof opts>) => { setNav(p); opts = { ...opts, ...p }; } };
    const run = (c: ActionCall) => shellHost(dn, { singleStep: false }).perform(c);
    await i18n.changeLanguage('en');
    await run(call('SetDisplayedCategories', { Show: 'no', Category: 'Created Date' }));
    expect(setNav).toHaveBeenLastCalledWith({ hiddenCategories: ['created'] });
    await run(call('SetDisplayedCategories', { Show: 'no', Category: 'Modified Date' }));
    await run(call('SetDisplayedCategories', { Show: 'yes', Category: 'Created Date' }));
    expect(opts.hiddenCategories).toEqual(['modified']);
    await run(call('SetDisplayedCategories', { Show: 'yes', Category: '' }));
    expect(opts.hiddenCategories).toEqual([]);
    await expect(run(call('SetDisplayedCategories', { Show: 'no', Category: '' }))).rejects.toThrow('bc:commandUnavailable');   // every category hidden
    await expect(run(call('SetDisplayedCategories', { Show: 'no', Category: 'Nope' }))).rejects.toThrow('bc:notFound||Nope');
  });

  it('SelectObject activates an open object, fails for one that is not open (Access 2489)', async () => {
    await perform(call('SelectObject', { ObjectType: 'form', ObjectName: 'fclients', InDatabaseWindow: 'no' }));
    expect(d.dispatch).toHaveBeenLastCalledWith({ type: 'activate', id: 'a' });
    await expect(perform(call('SelectObject', { ObjectType: 'report', ObjectName: 'Factures par client', InDatabaseWindow: 'no' }))).rejects.toThrow('bc:objectNotOpen||Factures par client');
    await expect(perform(call('SelectObject', { ObjectType: 'form', ObjectName: 'Absent' }))).rejects.toThrow('bc:notFound||Absent');
  });

  it('CopyObject copies inside the database; another database is refused; DeleteObject asks unless warnings are off', async () => {
    const copy = objCopy, del = objDelete, tcopy = tblCopy;
    await perform(call('CopyObject', { SourceObjectType: 'form', SourceObjectName: 'FClients', NewName: 'FClients2', DestinationDatabase: '' }));
    expect(copy).toHaveBeenCalledWith('form', 'FClients', 'FClients2');
    expect(d.dispatch).toHaveBeenLastCalledWith({ type: 'objectSaved', kind: 'form', name: 'FClients2' });
    await perform(call('CopyObject', { SourceObjectType: 'table', SourceObjectName: 'Clients', NewName: 'Clients2' }));
    expect(tcopy).toHaveBeenCalledWith('Clients', 'Clients2', 'data');
    await expect(perform(call('CopyObject', { SourceObjectType: 'form', SourceObjectName: 'FClients', NewName: 'X', DestinationDatabase: 'C:\\other.basecraft' }))).rejects.toThrow('bc:commandUnavailable');
    await expect(perform(call('CopyObject', { SourceObjectType: 'form', SourceObjectName: 'FClients', NewName: 'bad.name' }))).rejects.toThrow('bc:opRefused||nameInvalid');
    settings = { region: 'fr-FR', uiLanguage: 'fr', confirmDocumentDeletions: true };
    (modal.confirm as ReturnType<typeof vi.fn>).mockResolvedValueOnce('no');
    await expect(perform(call('DeleteObject', { ObjectType: 'query', ObjectName: 'QSel' }))).rejects.toThrow('bc:actionCancelled');
    expect(del).not.toHaveBeenCalled();
    (modal.confirm as ReturnType<typeof vi.fn>).mockResolvedValueOnce('yes');
    await perform(call('DeleteObject', { ObjectType: 'query', ObjectName: 'QSel' }));
    expect(del).toHaveBeenCalledWith('query', 'QSel');
    // SetWarnings No: no question
    const h = shellHost(d, { singleStep: false });
    await h.perform(call('SetWarnings', { WarningsOn: 'no' }));
    await h.perform(call('DeleteObject', { ObjectType: 'query', ObjectName: 'QMaj' }));
    expect(del).toHaveBeenLastCalledWith('query', 'QMaj');
    expect(modal.confirm).toHaveBeenCalledTimes(2);
    settings = { region: 'fr-FR', uiLanguage: 'fr' };
  });

  it('a blank CopyObject, DeleteObject or RenameObject acts on the object selected in the Navigation Pane, never on the active document (Access)', async () => {
    let sel: { kind: string; name: string } | null = { kind: 'query', name: 'QSel' };
    const selectNav = vi.fn();
    const dn = { ...d, navSelected: () => sel, selectNav };
    const run = (c: ActionCall) => shellHost(dn, { singleStep: false }).perform(c);
    objCopy.mockClear(); objDelete.mockClear();
    await run(call('CopyObject', { NewName: 'QCopy' }));
    expect(objCopy).toHaveBeenCalledWith('query', 'QSel', 'QCopy');
    await run(call('DeleteObject', {}));   // no question: Access's DeleteObject on the selected object
    expect(objDelete).toHaveBeenCalledWith('query', 'QSel');
    expect(modal.confirm).not.toHaveBeenCalled();
    sel = null;
    for (const c of [call('DeleteObject', {}), call('RenameObject', { NewName: 'X' }), call('CopyObject', { NewName: 'X' })]) await expect(run(c)).rejects.toThrow('bc:commandUnavailable');
    expect(objDelete).toHaveBeenCalledTimes(1);   // the active table (Clients) was not touched
    // SelectObject In Navigation Pane selects it there and shows the pane
    await run(call('SelectObject', { ObjectType: 'query', ObjectName: 'qmaj', InDatabaseWindow: 'yes' }));
    expect(selectNav).toHaveBeenCalledWith('query', 'QMaj');
    expect(d.dispatch).toHaveBeenCalledWith({ type: 'setNav', visible: true, strip: true });
  });

  it('DeleteObject and RenameObject of an open object are refused as Access does (2008, 2009); a copy of it is fine', async () => {
    objDelete.mockClear(); objCopy.mockClear();
    await expect(perform(call('DeleteObject', { ObjectType: 'form', ObjectName: 'fclients' }))).rejects.toThrow('bc:objectInUse||FClients');
    await expect(perform(call('RenameObject', { ObjectType: 'form', OldName: 'FClients', NewName: 'Other' }))).rejects.toThrow('bc:objectInUse||FClients');
    expect(objDelete).not.toHaveBeenCalled();
    await perform(call('CopyObject', { SourceObjectType: 'form', SourceObjectName: 'FClients', NewName: 'FCopy' }));
    expect(objCopy).toHaveBeenCalledWith('form', 'FClients', 'FCopy');
    const { accessNumber } = await import('../../shared/macro/access-errors');
    expect(accessNumber('actionFailed', 'DeleteObject', 'bc:objectInUse||F')).toBe(2008);
    expect(accessNumber('actionFailed', 'RenameObject', 'bc:objectInUse||F')).toBe(2009);
    expect(failureMessage({ macro: 'M', action: 'DeleteObject', raw: {}, code: 'actionFailed', number: 2008, detail: 'bc:objectInUse||F' })).toBe(i18n.t('macro.error.objectInUseDelete', { name: 'F' }));
  });

  it('a read-only base: Copy, Delete and Rename are refused with the reason, nothing is announced as done', async () => {
    const ro = { ok: false, reason: 'readOnly' };
    objCopy.mockResolvedValueOnce(ro); objDelete.mockResolvedValueOnce(ro);
    d.dispatch.mockClear();
    await expect(perform(call('CopyObject', { SourceObjectType: 'form', SourceObjectName: 'FClients', NewName: 'Z' }))).rejects.toThrow('bc:opRefused||readOnly');
    settings = { region: 'fr-FR', uiLanguage: 'fr' };
    await expect(perform(call('DeleteObject', { ObjectType: 'query', ObjectName: 'QSel' }))).rejects.toThrow('bc:opRefused||readOnly');
    expect(d.dispatch).not.toHaveBeenCalled();
    expect(failureMessage({ macro: 'M', action: 'DeleteObject', raw: {}, code: 'actionFailed', number: 2004, detail: 'bc:opRefused||readOnly' })).toBe(i18n.t('dialog.op.readOnly', { name: '', table: '', view: '' }));
  });

  it('describe: the new refusals read in Access words', () => {
    const h = shellHost(d, { singleStep: false });
    expect(h.describe!({ macro: 'M', action: 'SelectObject', raw: {}, code: 'actionFailed', number: 2489, detail: 'bc:objectNotOpen||F' })).toBe(i18n.t('macro.error.objectNotOpen', { name: 'F' }));
  });
});
