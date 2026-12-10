import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import fr from '../../shared/i18n/fr.json';
import en from '../../shared/i18n/en.json';
import {
  MODAL_SCOPE, RIBBON, SHELL_SCOPE, commandEnabled, commandState, commandsVersion, isCommandAvailable, openPopupOf, registerCommandStates, registerCommands, runCommand,
  setActiveCommandTab, setOpenPopup, setRibbonCustom,
  customizedTabs, quickAccessChoices, toolTabsForOptions, ribbonContextKey, setCommandContext, subscribeCommands, tabAfterContextChange, visibleTabs, type CommandId, type PlannedIn, type RibbonContext, type RibbonTabId,
} from './ribbon-model';
import { parseSql } from '../../shared/query/sql-parser';
import { NO_RIBBON_CUSTOM } from '../../shared/ribbon-custom';

const cleanups: (() => void)[] = [];
const reg = (tab: string, h: Parameters<typeof registerCommands>[1]) => { const u = registerCommands(tab, h); cleanups.push(u); return u; };
const writableSheet: RibbonContext = { hasBase: true, readOnly: false, mode: 'datasheet', isNew: false, kind: 'table' };
beforeEach(() => setCommandContext(writableSheet));
afterEach(() => { cleanups.splice(0).forEach((u) => u()); setActiveCommandTab(null); });

describe('Help tab', () => {
  it('opens a project page with no document and no base: enabled once the shell registers the handler', () => {
    const ids: CommandId[] = ['showClipboard', 'help', 'whatsNew', 'showTraining', 'contactSupport', 'feedback'];
    const h = vi.fn();
    reg(SHELL_SCOPE, Object.fromEntries(ids.map((id) => [id, h])));
    for (const id of ids) expect([id, commandEnabled(id, { hasBase: false, readOnly: false, mode: null, isNew: false, kind: null })]).toEqual([id, true]);
  });
});

describe('command registry', () => {
  it('runs the active tab handler only', () => {
    const a = vi.fn(); const b = vi.fn();
    reg('t1', { save: a }); reg('t2', { save: b });
    setActiveCommandTab('t2');
    runCommand('save');
    expect(b).toHaveBeenCalledOnce(); expect(a).not.toHaveBeenCalled();
  });

  it('falls back to shell handlers; a tab handler wins', () => {
    const shell = vi.fn(); const tab = vi.fn();
    reg(SHELL_SCOPE, { createTableDesign: shell, viewDesign: shell });
    reg('t1', { viewDesign: tab });
    setActiveCommandTab('t1');
    runCommand('createTableDesign'); runCommand('viewDesign');
    expect(shell).toHaveBeenCalledOnce(); expect(tab).toHaveBeenCalledOnce();
  });

  it('refresh is enabled only when the active document registered a handler (no shell fallback)', () => {
    setActiveCommandTab('t1');
    expect(commandEnabled('refresh', writableSheet)).toBe(false);
    reg('t1', { refresh: vi.fn() });
    expect(commandEnabled('refresh', writableSheet)).toBe(true);
    setActiveCommandTab('t2');
    expect(commandEnabled('refresh', writableSheet)).toBe(false);
  });

  it('a command without handler is unavailable and does nothing', () => {
    const h = vi.fn();
    const off = reg('t1', { sortAsc: h });
    setActiveCommandTab('t1');
    expect(isCommandAvailable('sortAsc')).toBe(true);
    expect(isCommandAvailable('sortDesc')).toBe(false);
    off();
    expect(isCommandAvailable('sortAsc')).toBe(false);
    runCommand('sortAsc');
    expect(h).not.toHaveBeenCalled();
  });

  it('a stale unregistration keeps the newer registration', () => {
    const h = vi.fn();
    const old = reg('t1', { save: vi.fn() });
    reg('t1', { save: h });
    old();
    setActiveCommandTab('t1');
    runCommand('save');
    expect(h).toHaveBeenCalledOnce();
  });

  it('notifies subscribers and bumps the version', () => {
    const cb = vi.fn();
    const unsub = subscribeCommands(cb);
    const v = commandsVersion();
    reg('t1', { save: vi.fn() });
    setActiveCommandTab('t1');
    expect(cb).toHaveBeenCalledTimes(2);
    expect(commandsVersion()).toBeGreaterThan(v);
    unsub();
  });

  it('a command whose ribbon entry is disabled is not run (keyboard paths obey the ribbon gating)', () => {
    const save = vi.fn(); const create = vi.fn();
    reg(SHELL_SCOPE, { createTableDesign: create });
    reg('t1', { save });
    setActiveCommandTab('t1');
    setCommandContext({ ...writableSheet, readOnly: true });
    runCommand('save'); runCommand('createTableDesign');
    expect(save).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
    expect(commandEnabled('save', { ...writableSheet, readOnly: true })).toBe(false);
    setCommandContext(writableSheet);
    runCommand('save'); runCommand('createTableDesign');
    expect(save).toHaveBeenCalledOnce(); expect(create).toHaveBeenCalledOnce();
  });

  it('run mode runs only the commands of the ribbon it shows: Create, Relationships, Table Fields are refused (B3 Minor 6b)', () => {
    const run = vi.fn();
    reg(SHELL_SCOPE, { createTableDesign: run, createMacro: run, relationships: run, tableProperties: run, compactRepair: run, copy: run });
    reg('t1', { addShortText: run, save: run });
    setActiveCommandTab('t1');
    setCommandContext({ ...writableSheet, ribbon: 'simplified', runMode: true });
    for (const id of ['createTableDesign', 'createMacro', 'relationships', 'tableProperties', 'addShortText', 'compactRepair'] as const) expect(runCommand(id), id).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(runCommand('save')).toBe(true); expect(runCommand('copy')).toBe(true);   // Home's
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('runCommand tells whether the command ran (F4 prevents the default only then)', () => {
    reg('t1', { save: () => {} });
    setActiveCommandTab('t1');
    expect(runCommand('save')).toBe(true);
    expect(runCommand('propertySheet')).toBe(false);
    setCommandContext({ ...writableSheet, readOnly: true });
    expect(runCommand('save')).toBe(false);
  });

  it('a failing handler does not throw out of runCommand', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    reg('t1', { save: () => Promise.reject(new Error('x')) });
    setActiveCommandTab('t1');
    expect(() => runCommand('save')).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe('ribbon model', () => {
  const ids = (tab: string) => RIBBON.find((t) => t.id === tab)!.groups.flatMap((g) => g.commands.map((c) => c.id));
  const ctx = (o: Partial<RibbonContext>): RibbonContext => ({ hasBase: true, readOnly: false, mode: null, isNew: false, kind: null, ...o });
  const cmd = (id: CommandId) => RIBBON.flatMap((t) => t.groups.flatMap((g) => g.commands)).find((c) => c.id === id)!;

  it('has the brief tabs and commands', () => {
    expect(RIBBON.filter((t) => !t.contextual).map((t) => t.id)).toEqual(['home', 'create', 'externalData', 'databaseTools', 'help']);
    expect(ids('externalData')).toContain('importText');
    const importText = cmd('importText');
    // Relationships sits where Access puts it, in Database Tools (and in Table Design and Table as well)
    expect(RIBBON.find((t) => t.id === 'databaseTools')!.groups.find((g) => g.id === 'relationships')).toMatchObject({ labelKey: 'ribbon.group.relationships' });
    expect(ids('databaseTools')).toContain('relationships');
    expect(importText.enabled(ctx({ mode: null }))).toBe(true); // a base open, no document needed
    expect(importText.enabled(ctx({ readOnly: true }))).toBe(false);
    expect(importText.enabled(ctx({ hasBase: false, mode: null }))).toBe(false);
    expect(cmd('importExcel').enabled(ctx({ mode: null }))).toBe(true);
    expect(cmd('importExcel').enabled(ctx({ readOnly: true }))).toBe(false);
    // C1: External Data › BaseCraft or SQLite Database links tables of another file, on a writable base
    expect(cmd('linkBaseCraft').planned).toBeUndefined();
    expect(cmd('linkBaseCraft').enabled(ctx({ mode: null }))).toBe(true);
    expect(cmd('linkBaseCraft').enabled(ctx({ readOnly: true }))).toBe(false);
    // C2: External Data › Link Access Database, on a writable base; importing an Access file is importAccess (E1)
    expect(cmd('linkAccess').planned).toBeUndefined();
    expect(cmd('linkAccess').enabled(ctx({ mode: null }))).toBe(true);
    expect(cmd('linkAccess').enabled(ctx({ readOnly: true }))).toBe(false);
    expect(cmd('importAccess').planned).toBeUndefined(); // E1
    expect(cmd('importAccess').enabled(ctx({ mode: null }))).toBe(true);
    expect(cmd('importAccess').enabled(ctx({ readOnly: true }))).toBe(false);
    // C1: the Linked Table Manager is delivered (C11), on a writable base, last of the import group
    expect(cmd('linkedTableManager').planned).toBeUndefined();
    expect(cmd('linkedTableManager').enabled(ctx({ mode: null }))).toBe(true);
    expect(cmd('linkedTableManager').enabled(ctx({ readOnly: true }))).toBe(false);
    expect(cmd('linkedTableManager').enabled(ctx({ hasBase: false, mode: null }))).toBe(false);
    expect(RIBBON.find((t) => t.id === 'externalData')!.groups.find((g) => g.id === 'import')!.commands.at(-1)!.id).toBe('linkedTableManager');
    expect(cmd('compactRepair').planned).toBeUndefined(); // A6: Compact and Repair needs the write lock
    expect(cmd('compactRepair').enabled(ctx({ mode: null }))).toBe(true);
    expect(cmd('compactRepair').enabled(ctx({ readOnly: true }))).toBe(false);
    expect(cmd('compactRepair').enabled(ctx({ hasBase: false, mode: null }))).toBe(false);
    expect(ids('home')).toEqual(expect.arrayContaining(['viewDatasheet', 'viewDesign', 'newRecord', 'save', 'deleteRecord', 'sortAsc', 'sortDesc', 'sortClear']));
    expect(ids('create')).toContain('createTableDesign');
    expect(ids('design')).toEqual(expect.arrayContaining(['primaryKey', 'insertRows', 'deleteRows']));
    expect(RIBBON.find((t) => t.id === 'design')!.visible!(ctx({ mode: 'design', kind: 'table' }))).toBe(true);
    expect(RIBBON.find((t) => t.id === 'design')!.visible!(ctx({ mode: 'design', kind: 'form' }))).toBe(false); // the tables' tools only
    expect(RIBBON.find((t) => t.id === 'design')!.visible!(ctx({ mode: 'datasheet' }))).toBe(false);
  });

  it('enables commands by base, mode and read-only state', () => {
    expect(cmd('createTableDesign').enabled(ctx({}))).toBe(true);
    expect(cmd('createTableDesign').enabled(ctx({ readOnly: true }))).toBe(false);
    expect(cmd('createTableDesign').enabled(ctx({ hasBase: false }))).toBe(false);
    expect(cmd('newRecord').enabled(ctx({ mode: 'datasheet' }))).toBe(true);
    expect(cmd('newRecord').enabled(ctx({ mode: 'design' }))).toBe(false);
    expect(cmd('sortAsc').enabled(ctx({ mode: 'datasheet', readOnly: true }))).toBe(true);
    expect(cmd('primaryKey').enabled(ctx({ mode: 'design', readOnly: true }))).toBe(false);
    expect(cmd('viewDesign').enabled(ctx({ mode: 'datasheet' }))).toBe(true);
    expect(cmd('viewDesign').enabled(ctx({ mode: null }))).toBe(false);
    expect(cmd('viewDatasheet').enabled(ctx({ mode: 'design' }))).toBe(true);
    expect(cmd('viewDatasheet').enabled(ctx({ mode: 'design', isNew: true }))).toBe(false); // a table not saved yet has no data
    expect(cmd('viewDatasheet').enabled(ctx({ mode: 'design', kind: 'query', isNew: true }))).toBe(true); // a new query: the guard asks to save first
  });

  it("a linked table's Design view is read-only (C1 R8): its tools are off, the base's commands stay", () => {
    const linked = ctx({ mode: 'design', kind: 'table', linked: true });
    for (const id of ['save', 'primaryKey', 'builder', 'insertRows', 'deleteRows', 'testValidationRules'] as const) expect(cmd(id).enabled(linked)).toBe(false);
    for (const id of ['propertySheet', 'indexes', 'viewDatasheet', 'createTableDesign'] as const) expect(cmd(id).enabled(linked)).toBe(true);
  });

  it('refresh (Shift+F9): Home tab, Records group; on a datasheet or a Run view, never in Design view', () => {
    const records = RIBBON.find((t) => t.id === 'home')!.groups.find((g) => g.labelKey === 'ribbon.group.records')!;
    expect(records.commands.map((c) => c.id)).toContain('refresh');
    expect(cmd('refresh').enabled(ctx({ mode: 'datasheet', kind: 'table' }))).toBe(true);
    expect(cmd('refresh').enabled(ctx({ mode: 'run', kind: 'report', readOnly: true }))).toBe(true);
    expect(cmd('refresh').enabled(ctx({ mode: 'design', kind: 'table' }))).toBe(false);
    expect(cmd('refresh').enabled(ctx({ mode: null }))).toBe(false);
  });

  it('record and sort commands: a datasheet, or a query or form in Run view; no view switch for the Relations window', () => {
    for (const id of ['newRecord', 'deleteRecord', 'sortAsc', 'sortDesc', 'sortClear', 'filter', 'filterSelection', 'filterAdvanced', 'filterToggle'] as const) {
      expect(cmd(id).enabled(ctx({ mode: 'run', kind: 'query' })), id).toBe(true);
      expect(cmd(id).enabled(ctx({ mode: 'run', kind: 'form' })), id).toBe(true);
      expect(cmd(id).enabled(ctx({ mode: 'run', kind: 'report' })), id).toBe(false);
      expect(cmd(id).enabled(ctx({ mode: 'design', kind: 'form' })), id).toBe(false);
    }
    expect(cmd('newRecord').enabled(ctx({ mode: 'run', kind: 'form', readOnly: true }))).toBe(false);
    expect(cmd('sortAsc').enabled(ctx({ mode: 'run', kind: 'query', readOnly: true }))).toBe(true);
    for (const id of ['viewDatasheet', 'viewDesign'] as const) {
      expect(cmd(id).enabled(ctx({ mode: 'run', kind: 'relations' })), id).toBe(false);
      expect(cmd(id).enabled(ctx({ mode: 'run', kind: 'report' })), id).toBe(true);
    }
  });

  it('Relationship Design (A2-R16): shown for the Relations window only, with the foundation catalog ids in Access order', () => {
    const tab = RIBBON.find((t) => t.id === 'relationshipDesign')!;
    const relations = ctx({ kind: 'relations', mode: 'run' });
    expect(tab.contextual).toBe(true);
    expect(tab.visible!(relations)).toBe(true);
    expect(tab.visible!(ctx({ kind: 'table', mode: 'design' }))).toBe(false);
    expect(RIBBON.find((t) => t.id === 'design')!.visible!(relations)).toBe(false);
    expect(tab.groups.map((g) => [g.id, g.commands.map((c) => c.id)])).toEqual([
      ['tools', ['editRelationships', 'clearLayout', 'relationshipReport']],
      ['relationships', ['addTables', 'hideTable', 'directRelationships', 'allRelationships', 'closeRelationships']],
    ]);
    // Table Design opens the window too
    expect(RIBBON.find((t) => t.id === 'design')!.groups.at(-1)).toMatchObject({ id: 'relationships', labelKey: 'ribbon.group.relationships' });
    expect(ids('design')).toContain('relationships');
    expect(cmd('relationships').enabled(ctx({ kind: 'table', mode: 'design', readOnly: true }))).toBe(true);
    expect(cmd('relationships').enabled(ctx({ hasBase: false }))).toBe(false);
  });

  it('Relations window: the layout stays usable in read-only, relations do not; no view switch', () => {
    const relations = ctx({ kind: 'relations', mode: 'run' });
    const ro = { ...relations, readOnly: true };
    for (const id of ['clearLayout', 'addTables', 'hideTable', 'directRelationships', 'allRelationships', 'closeRelationships'] as const) {
      expect(cmd(id).enabled(ro), id).toBe(true);
      expect(cmd(id).enabled(ctx({ kind: 'table', mode: 'datasheet' })), id).toBe(false);
    }
    expect(cmd('editRelationships').enabled(relations)).toBe(true);
    expect(cmd('editRelationships').enabled(ro)).toBe(false);
    expect(cmd('viewDesign').enabled(relations)).toBe(false);
    expect(cmd('viewDatasheet').enabled(relations)).toBe(false);
  });
});

const FORMAT_DONE = ['objectList', 'selectAll', 'font', 'fontSize', 'bold', 'italic', 'underline', 'fontColor', 'backColor', 'alignLeft', 'alignCenter', 'alignRight',
  'format', 'currencyFormat', 'percentFormat', 'commaFormat', 'increaseDecimals', 'decreaseDecimals', 'shapeFill', 'shapeOutline'] as const;
const GALLERY_DONE = ['select', 'textBox', 'label', 'button', 'tabControl', 'optionGroup', 'insertPageBreak', 'comboBox', 'line', 'listBox', 'rectangle',
  'checkBox', 'optionButton', 'subform', 'image', 'toggleButton'] as const;
const HEADER_DONE = ['logo', 'title', 'dateTime'] as const;

describe('Arrange layout commands (L1 dispositions)', () => {
  const ctx = (o: Partial<RibbonContext>): RibbonContext => ({ hasBase: true, readOnly: false, mode: 'design', isNew: false, kind: 'form', ...o });
  const arrange = RIBBON.find((t) => t.id === 'arrange')!.groups.flatMap((g) => g.commands);
  const delivered = ['stacked', 'tabular', 'removeLayout', 'insertAbove', 'insertBelow', 'insertLeft', 'insertRight', 'selectLayout', 'selectColumn', 'selectRow', 'moveUp', 'moveDown', 'merge', 'splitVertically', 'splitHorizontally'];
  it('the 15 delivered commands are real and follow designerWritable', () => {
    for (const id of delivered) {
      const c = arrange.find((x) => x.id === id)!;
      expect(c, id).toBeDefined();
      expect(c.planned, id).toBeUndefined();
      expect(c.enabled(ctx({})), id).toBe(true);
      expect(c.enabled(ctx({ readOnly: true })), id).toBe(false);
      expect(c.enabled(ctx({ mode: 'datasheet' })), id).toBe(false);
    }
  });
  it('the four L4 popup commands are real, popup, follow designerWritable; nothing is planned in the arrange tab', () => {
    for (const id of ['layoutGridlines', 'controlMargins', 'controlPadding', 'anchoring']) {
      const c = arrange.find((x) => x.id === id)!;
      expect([c.planned, c.popup, c.enabled(ctx({})), c.enabled(ctx({ readOnly: true }))], id).toEqual([undefined, true, true, false]);
    }
    expect(arrange.filter((x) => x.planned)).toEqual([]);
  });
});

describe('Background Image command (F3)', () => {
  const ctx = (o: Partial<RibbonContext>): RibbonContext => ({ hasBase: true, readOnly: false, mode: 'design', isNew: false, kind: 'form', ...o });
  const bg = RIBBON.flatMap((t) => t.groups.flatMap((g) => g.commands)).find((x) => x.id === 'backgroundImage')!;
  it('is a real popup, enabled in Design and Layout views of forms and reports, also read-only', () => {
    expect([bg.planned, bg.popup]).toEqual([undefined, true]);
    for (const kind of ['form', 'report'] as const) for (const mode of ['design', 'layout'] as const) {
      expect(bg.enabled(ctx({ kind, mode })), `${kind} ${mode}`).toBe(true);
      expect(bg.enabled(ctx({ kind, mode, readOnly: true })), `${kind} ${mode} ro`).toBe(true);
    }
  });
});

describe('Themes command (F2)', () => {
  const ctx = (o: Partial<RibbonContext>): RibbonContext => ({ hasBase: true, readOnly: false, mode: 'design', isNew: false, kind: 'form', ...o });
  const themes = RIBBON.flatMap((t) => t.groups.flatMap((g) => g.commands)).find((x) => x.id === 'themes')!;
  it('is a real popup, enabled in Design and Layout views of forms and reports, also read-only', () => {
    expect([themes.planned, themes.popup]).toEqual([undefined, true]);
    for (const kind of ['form', 'report'] as const) for (const mode of ['design', 'layout'] as const) {
      expect(themes.enabled(ctx({ kind, mode })), `${kind} ${mode}`).toBe(true);
      expect(themes.enabled(ctx({ kind, mode, readOnly: true })), `${kind} ${mode} ro`).toBe(true);
    }
  });
  it('Colors is a real popup, enabled like Themes, also read-only', () => {
    const colors = RIBBON.flatMap((t) => t.groups.flatMap((g) => g.commands)).find((x) => x.id === 'themeColors')!;
    expect([colors.planned, colors.popup]).toEqual([undefined, true]);
    expect(colors.enabled(ctx({ readOnly: true }))).toBe(true);
    expect(colors.enabled(ctx({ mode: 'run' }))).toBe(false);
  });
  it('Fonts is a real popup, enabled like Themes, also read-only', () => {
    const fonts = RIBBON.flatMap((t) => t.groups.flatMap((g) => g.commands)).find((x) => x.id === 'themeFonts')!;
    expect([fonts.planned, fonts.popup]).toEqual([undefined, true]);
    expect(fonts.enabled(ctx({ readOnly: true }))).toBe(true);
    expect(fonts.enabled(ctx({ mode: 'run' }))).toBe(false);
  });
  it('is disabled in Form/Report views and with no document', () => {
    expect(themes.enabled(ctx({ mode: 'run' }))).toBe(false);
    expect(themes.enabled(ctx({ kind: 'report', mode: 'run' }))).toBe(false);
    expect(themes.enabled(ctx({ kind: null, mode: null }))).toBe(false);
  });
});

describe('ribbon catalog (C11: every Access tab, group and command; placeholders name their batch)', () => {
  const PLANNED: PlannedIn[] = ['A3', 'A4', 'A5', 'A6', 'B1', 'B2', 'B3', 'B4', 'B5', 'C', 'D', 'E', 'later']; // A2 is merged: nothing waits for it
  const get = (o: unknown, k: string) => k.split('.').reduce<unknown>((a, p) => (a as Record<string, unknown> | undefined)?.[p], o);
  const commands = RIBBON.flatMap((t) => t.groups.flatMap((g) => g.commands));
  const ctx = (o: Partial<RibbonContext>): RibbonContext => ({ hasBase: true, readOnly: false, mode: null, isNew: false, kind: null, ...o });
  const kinds = [null, 'table', 'query', 'form', 'report', 'relations', 'macro'] as const;
  const modes = [null, 'design', 'datasheet', 'run', 'layout'] as const;
  const contexts = kinds.flatMap((kind) => modes.map((mode) => ctx({ kind, mode })));

  it('A6 leaves no A6 placeholder', () => {
    expect(commands.filter((c) => c.planned === 'A6').map((c) => c.id)).toEqual([]);
  });

  it('B1 leaves no B1 placeholder', () => {
    expect(commands.filter((c) => c.planned === 'B1').map((c) => c.id)).toEqual([]);
  });

  it('B2 leaves no B2 placeholder; the Event tab is delivered in place', () => {
    expect(commands.filter((c) => c.planned === 'B2').map((c) => c.id)).toEqual([]);
    expect((fr.sheet as Record<string, unknown>).eventsLater).toBeUndefined();
    expect((en.sheet as Record<string, unknown>).eventsLater).toBeUndefined();
    const tag = (id: CommandId) => commands.find((c) => c.id === id)?.planned;
    expect([tag('crosstabQuery'), tag('createModule'), tag('viewCode')]).toEqual([undefined, undefined, undefined]);   // crosstabQuery in B4 Task 8, createModule in D1 Task 7, viewCode in D3 Task 6
  });

  it('B3 leaves no B3 placeholder', () => {
    expect(commands.filter((c) => c.planned === 'B3').map((c) => c.id)).toEqual([]);
    const tag = (id: CommandId) => commands.find((c) => c.id === id)?.planned;
    expect([tag('crosstabQuery'), tag('createModule'), tag('viewCode')]).toEqual([undefined, undefined, undefined]);   // crosstabQuery in B4 Task 8, createModule in D1 Task 7, viewCode in D3 Task 6
  });

  it('B4 leaves no B4 placeholder', () => {
    expect(commands.filter((c) => c.planned === 'B4').map((c) => c.id)).toEqual([]);
    expect(commands.find((c) => c.id === 'crosstabQuery')?.planned).toBeUndefined();
  });

  it('B5 leaves no B5 placeholder', () => {
    expect(commands.filter((c) => c.planned === 'B5').map((c) => c.id)).toEqual([]);
  });

  it('C1 delivers the linked-table placeholders, C3 the Split Database, C7 the server imports; ODBC is for later (G1)', () => {
    expect(commands.find((c) => c.id === 'linkedTableManager')?.planned).toBeUndefined();
    expect(commands.find((c) => c.id === 'splitDatabase')?.planned).toBeUndefined(); // C3
    expect(commands.filter((c) => c.planned === 'C').map((c) => c.id)).toEqual([]);
    expect(commands.find((c) => c.id === 'importOdbc')?.planned).toBeUndefined(); // backlog C4
    expect(commands.find((c) => c.id === 'passThroughQuery')).toMatchObject({ labelKey: 'ribbon.cmd.passThroughQuery', size: 'sm' }); // C6 R10
    expect(commands.find((c) => c.id === 'passThroughQuery')?.planned).toBeUndefined();
  });

  it('moveToServer is a design command; no planned C id is left', () => { // C7 R1
    const cmd = commands.find((c) => c.id === 'moveToServer')!;
    expect(cmd).toMatchObject({ labelKey: 'ribbon.cmd.moveToServer', size: 'sm' });
    expect(cmd.planned).toBeUndefined();
    expect(cmd.enabled(ctx({}))).toBe(true);
    expect(cmd.enabled(ctx({ readOnly: true }))).toBe(false);
    expect(cmd.enabled(ctx({ hasBase: false }))).toBe(false);
    expect(commands.filter((c) => c.planned === 'C').map((c) => c.id)).toEqual([]);
  });

  it('PostgreSQL links from External Data; the import is real (C7 R17)', () => { // C4 R18
    const cmd = (id: CommandId) => commands.find((c) => c.id === id)!;
    for (const id of ['importPostgreSql', 'importSqlServer'] as const) {
      expect(cmd(id)).toMatchObject({ labelKey: `ribbon.cmd.${id}`, size: 'sm' });
      expect(cmd(id).planned).toBeUndefined();
      expect(cmd(id).enabled(ctx({ readOnly: true }))).toBe(false);
      expect(cmd(id).enabled(ctx({ hasBase: false }))).toBe(false);
      expect(cmd(id).enabled(ctx({}))).toBe(true);
    }
    expect(cmd('linkPostgreSql').planned).toBeUndefined();
    expect(cmd('linkPostgreSql').enabled(ctx({ readOnly: true }))).toBe(false);
    expect(cmd('linkPostgreSql').enabled(ctx({ mode: null }))).toBe(true);
    expect(cmd('linkPostgreSql')).toMatchObject({ labelKey: 'ribbon.cmd.linkPostgreSql', size: 'sm' });
    expect(commands.filter((c) => c.planned === 'C').map((c) => c.id)).toEqual([]);
  });

  it('exports to Access from External Data, a read-only base too (as File > Save As)', () => {
    const cmd = commands.find((c) => c.id === 'exportAccess')!;
    expect(cmd.planned).toBeUndefined();
    expect(cmd.enabled(ctx({}))).toBe(true);
    expect(cmd.enabled(ctx({ readOnly: true }))).toBe(true);
    expect(cmd.enabled(ctx({ hasBase: false }))).toBe(false);
  });

  it('SQL Server links from External Data; the import is real (C7 R17)', () => { // C5 R17
    const cmd = (id: CommandId) => commands.find((c) => c.id === id)!;
    expect(cmd('linkSqlServer').planned).toBeUndefined();
    expect(cmd('linkSqlServer').enabled(ctx({ readOnly: true }))).toBe(false);
    expect(cmd('linkSqlServer').enabled(ctx({ mode: null }))).toBe(true);
    expect(cmd('linkSqlServer')).toMatchObject({ labelKey: 'ribbon.cmd.linkSqlServer', size: 'sm' });
    expect(commands.filter((c) => c.planned === 'C').map((c) => c.id)).toEqual([]);
  });

  it('A3\'s refusal of TRANSFORM is gone', () => expect(() => parseSql('TRANSFORM Count(*) SELECT a FROM T GROUP BY a PIVOT b')).not.toThrow());

  it('every tab, group and command has a French and an English label; every batch has its tooltip', () => {
    const keys = [
      ...RIBBON.map((t) => t.labelKey), ...RIBBON.flatMap((t) => t.groups.map((g) => g.labelKey)), ...commands.map((c) => c.labelKey),
      ...PLANNED.map((p) => `ribbon.planned.${p}`),
    ];
    for (const k of keys) for (const cat of [fr, en]) expect(typeof get(cat, k) === 'string' && get(cat, k) !== '', k).toBe(true);
    expect(fr.ribbon.planned.A3).toBe('Prévu dans le lot A3 — Requêtes');
    expect(en.ribbon.planned.A5).toBe('Planned for batch A5 — Reports');
    expect(en.ribbon.planned.later).toBe('Planned for later');
  });

  it('stage B placeholders name their batch', () => {
    const tag = (id: CommandId) => commands.find((c) => c.id === id)?.planned;
    expect(tag('createMacro')).toBeUndefined(); expect(tag('macroRun')).toBeUndefined(); expect(tag('crosstabQuery')).toBeUndefined();
    expect(tag('beforeChange')).toBeUndefined(); expect(commands.some((c) => (c.planned as string) === 'B')).toBe(false);
    expect(fr.ribbon.planned.B1).toBe('Prévu dans le lot B1 — Macros et sécurité');
  });

  it('a placeholder has a valid batch and is never enabled; the implemented commands are not placeholders', () => {
    const planned = commands.filter((c) => c.planned !== undefined);
    expect(planned.length).toBeGreaterThanOrEqual(10); // exact count: 10 after Alternate Row Color (form and report designers; the datasheet's own stays disabled); 12 after Export to Access; 13 after the backlog batch C5b (the report gallery Attachment); 14 after the backlog batches C4 (ODBC import) and C5 (Attachment); before: after merging main and Access import (E1) (18); 12 Arrange layout commands delivered (dispositions L1); Insert Image, Data Only (report designer), Replace, More (datasheet), the report's Subreport, the form's Insert Image, the datasheet's Totals and text formatting (bold, italic, underline, size, alignment, font, font colour, background colour, Datasheet Formatting), the five Help tab commands, the Clipboard launcher, Subform and Subreport in New Window, Format Painter since; Background Image and Conditional Formatting (E1, E2); the report gallery's Button, Tab Control, Option Group and List Box (D1); the Toggle Button of both galleries (D2); the Hyperlink of both galleries (D3); the form's Navigation Control (D4); Table Fields' Modify Lookups (T1); Spelling (C2); Import XML, Export XML, Saved Exports and Export More (the last one in two places) (F1, F4, F5); Query, Form and Report Wizards (H1, H2, H3); Labels (H4), Navigation and More Forms (H5); Relationship Report (K3); Object Dependencies (K2, three places); Database Documenter (K1); Analyze Performance (K4); the data macros' eight (five table events, Named Macro, Create Data Macros, Rename/Delete Macro) (T2); the rich text commands, Bullets, Numbering, the two indents, Text Direction and Text Highlight Color (A6); ODBC Database import (backlog C4)
    for (const c of planned) {
      expect(PLANNED, c.id).toContain(c.planned);
      for (const x of contexts) expect(c.enabled(x), c.id).toBe(false);
    }
    const done = ['save', 'viewDesign', 'viewDatasheet', 'createTableDesign', 'primaryKey', 'newRecord', 'deleteRecord', 'sortAsc', 'sortDesc',
      'sortClear', 'importText', 'refresh',
      // A2 (merged into the foundation, step 2)
      'filter', 'filterSelection', 'filterAdvanced', 'filterToggle', 'relationships', 'testValidationRules', 'editRelationships', 'clearLayout',
      'hideTable', 'directRelationships', 'allRelationships', 'closeRelationships',
      // foundation step 2
      'tableProperties',
      // A4
      'sizeSpace', 'align', 'bringToFront', 'sendToBack', 'viewForm', 'createFormDesign', 'addExistingFields', 'propertySheet', 'tabOrder',
      ...FORMAT_DONE, 'createBlankForm', ...GALLERY_DONE, ...HEADER_DONE, 'createForm',
      // A3 Task 8: the query designer
      'createQueryDesign', 'runQuery', 'selectQuery', 'makeTableQuery', 'appendQuery', 'updateQuery', 'deleteQuery', 'addTables',
      'insertColumns', 'deleteColumns', 'queryTotals', 'builder',
      // B4 Task 8
      'crosstabQuery',
      // A5 Task 12
      'viewPrintPreview', 'createReportDesign', 'createBlankReport', 'pageSize', 'margins', 'portrait', 'landscape', 'morePages',
      // A5 Task 13
      'groupSort', 'reportTotals', 'hideDetails', 'pageNumbers',
      // A6 Task 8
      'dataType', 'validation', 'required', 'unique', 'indexed', 'find', 'goTo', 'selectMenu',
      // B1 Task 9
      'createMacro',
      // L2 Task 3
      'viewLayout',
      // T1 (Table Fields; Table Design's stays a placeholder)
      'modifyLookups',
      // C2
      'spelling'];

    // the same ids stay other batches' placeholders in their own tabs (A6 Table Design and Table Fields, A3 Query Design, A5 Report Design)
    const elsewhere: Record<string, RibbonTabId[]> = { propertySheet: ['design', 'queryDesign', 'reportDesign'], addExistingFields: ['reportDesign'], modifyLookups: ['design'],
      ...Object.fromEntries([...GALLERY_DONE, ...HEADER_DONE].map((id) => [id, ['reportDesign']])) };
    const shownIn = (id: string) => RIBBON.filter((t) => !elsewhere[id]?.includes(t.id)).flatMap((t) => t.groups.flatMap((g) => g.commands)).filter((c) => c.id === id);
    for (const id of done) expect(shownIn(id).every((c) => c.planned === undefined), id).toBe(true);
    const tableProperties = RIBBON.find((t) => t.id === 'table')!.groups[0]!.commands[0]!;
    expect(tableProperties.id).toBe('tableProperties');
    expect(tableProperties.enabled(ctx({ kind: 'table', mode: 'datasheet' }))).toBe(true);
    expect(tableProperties.enabled(ctx({ kind: 'table', mode: 'datasheet', readOnly: true }))).toBe(true); // shown read-only
    expect(tableProperties.enabled(ctx({ kind: 'query', mode: 'run' }))).toBe(false);
    // builder and addTables: done in Table Design, the Relations window and (A3 Task 8) Query Design
    const inTab = (tab: RibbonTabId, id: CommandId) => RIBBON.find((t) => t.id === tab)!.groups.flatMap((g) => g.commands).filter((c) => c.id === id).map((c) => c.planned);
    expect(inTab('design', 'builder')).toEqual([undefined]);
    expect(inTab('relationshipDesign', 'addTables')).toEqual([undefined]);
    expect(inTab('queryDesign', 'builder')).toEqual([undefined]);
    expect(inTab('queryDesign', 'addTables')).toEqual([undefined]);
    expect(RIBBON.find((t) => t.id === 'create')!.groups.flatMap((g) => g.commands.map((c) => c.id))).toEqual(expect.arrayContaining(['createTableDesign', 'createQueryDesign']));
    const created = RIBBON.find((t) => t.id === 'create')!.groups.flatMap((g) => g.commands).find((c) => c.id === 'createQueryDesign')!;
    expect(created.enabled(ctx({}))).toBe(true);
    expect(created.enabled(ctx({ readOnly: true }))).toBe(false);
    // Query Design: the grid commands in a writable design, Run, SQL View and Table Names in any design (Task 9: no A3
    // placeholder left)
    const qd = RIBBON.find((t) => t.id === 'queryDesign')!.groups.flatMap((g) => g.commands);
    for (const id of ['selectQuery', 'makeTableQuery', 'appendQuery', 'updateQuery', 'crosstabQuery', 'deleteQuery', 'addTables', 'insertColumns', 'deleteColumns', 'queryTotals', 'builder',
      'unionQuery', 'insertRows', 'deleteRows', 'returnValues', 'parameters', 'propertySheet']) {
      const c = qd.find((x) => x.id === id)!;
      expect(c.enabled(ctx({ kind: 'query', mode: 'design' })), id).toBe(true);
      expect(c.enabled(ctx({ kind: 'query', mode: 'design', readOnly: true })), id).toBe(false);
    }
    expect(qd.find((x) => x.id === 'runQuery')!.enabled(ctx({ kind: 'query', mode: 'design', readOnly: true }))).toBe(true);
    for (const id of ['viewSql', 'tableNames']) expect(qd.find((x) => x.id === id)!.enabled(ctx({ kind: 'query', mode: 'design', readOnly: true })), id).toBe(true);
    expect(qd.find((x) => x.id === 'viewSql')!.enabled(ctx({ kind: 'query', mode: 'run' }))).toBe(true); // the datasheet's status bar
    expect(RIBBON.flatMap((t) => t.groups.flatMap((g) => g.commands)).filter((c) => c.planned === 'A3').map((c) => c.id)).toEqual([]);
    const sqlQuery = RIBBON.find((t) => t.id === 'create')!.groups.flatMap((g) => g.commands).find((c) => c.id === 'createSqlQuery')!;
    expect([sqlQuery.planned, sqlQuery.enabled(ctx({})), sqlQuery.enabled(ctx({ readOnly: true }))]).toEqual([undefined, true, false]);
    // insertRows / deleteRows: Table Design's rows and (Task 9) Query Design's criteria rows
    const design = RIBBON.find((t) => t.id === 'design')!.groups.flatMap((g) => g.commands);
    expect(design.filter((c) => c.id === 'insertRows' || c.id === 'deleteRows').map((c) => c.planned)).toEqual([undefined, undefined]);
  });

  it('A5 Task 8: the Print Preview tab, only for a report in run mode, delivers zoom, pages, page setup and close; print and PDF (Task 9)', () => {
    const tab = RIBBON.find((t) => t.id === 'printPreview')!;
    const run: RibbonContext = { hasBase: true, readOnly: false, mode: 'run', isNew: false, kind: 'report' };
    expect(tab.visible!(run)).toBe(true);
    expect(tab.visible!({ ...run, kind: 'form' })).toBe(false);
    expect(tab.visible!({ ...run, mode: 'design' })).toBe(false);
    const cmd = (id: CommandId) => tab.groups.flatMap((g) => g.commands).find((c) => c.id === id)!;
    for (const id of ['previewZoom', 'onePage', 'twoPages', 'pageSetupDialog', 'closePreview'] as CommandId[]) {
      expect(cmd(id).planned, id).toBeUndefined();
      expect(cmd(id).enabled(run), id).toBe(true);
    }
    expect(cmd('pageSetupDialog').enabled({ ...run, readOnly: true })).toBe(false); // the definition cannot be saved
    expect(cmd('closePreview').enabled({ ...run, readOnly: true })).toBe(true);
    // Task 9: print and PDF export, also on a read-only base (they write nothing into it)
    for (const id of ['print', 'exportPdf'] as CommandId[]) {
      expect(cmd(id).planned, id).toBeUndefined();
      expect(cmd(id).enabled({ ...run, readOnly: true }), id).toBe(true);
    }
    // record and sort commands stay off for a report (C3)
    for (const id of ['newRecord', 'deleteRecord', 'sortAsc', 'sortDesc', 'sortClear'] as CommandId[]) {
      const home = RIBBON.find((t) => t.id === 'home')!.groups.flatMap((g) => g.commands).find((c) => c.id === id)!;
      expect(home.enabled(run), id).toBe(false);
    }
  });

  it('report design: viewPrintPreview, activated controls, later re-tags', () => {
    const inTab = (tab: RibbonTabId, id: CommandId) => RIBBON.find((t) => t.id === tab)!.groups.flatMap((g) => g.commands).filter((c) => c.id === id).map((c) => c.planned);
    const entry = (tab: RibbonTabId, id: CommandId) => RIBBON.find((t) => t.id === tab)!.groups.flatMap((g) => g.commands).find((c) => c.id === id)!;
    expect(inTab('reportDesign', 'viewDatasheet')).toEqual([]);
    expect(inTab('reportDesign', 'viewPrintPreview')).toEqual([undefined]);
    expect(inTab('reportDesign', 'textBox')).toEqual([undefined]);
    expect(inTab('reportDesign', 'button')).toEqual([undefined]);
    expect(inTab('pageSetup', 'showMargins')).toEqual([undefined]);
    expect(inTab('printPreview', 'portrait')).toEqual([undefined]);
    expect(inTab('relationshipDesign', 'relationshipReport')).toEqual([undefined]);
    for (const id of ['select', 'label', 'insertPageBreak', 'comboBox', 'line', 'rectangle', 'checkBox', 'optionButton', 'subform', 'image', 'tabControl', 'optionGroup', 'listBox', 'toggleButton', 'hyperlink', 'addExistingFields', 'propertySheet'] as CommandId[]) {
      expect(inTab('reportDesign', id), id).toEqual([undefined]);
    }
    expect(inTab('formDesign', 'textBox')).toEqual([undefined]); // A4's own entry (delivered by A4)
    const design = ctx({ kind: 'report', mode: 'design' }), ro = { ...design, readOnly: true };
    expect(entry('reportDesign', 'textBox').enabled(design)).toBe(true);
    expect(entry('reportDesign', 'textBox').enabled(ro)).toBe(false);
    expect(entry('reportDesign', 'propertySheet').enabled(ro)).toBe(true); // shown read-only
    const preview = entry('reportDesign', 'viewPrintPreview');
    expect(preview.enabled(design)).toBe(true);
    expect(preview.enabled(ro)).toBe(true);
    expect(preview.enabled({ ...design, isNew: true })).toBe(true); // a new report runs unsaved (as a query)
    expect(preview.active!(ctx({ kind: 'report', mode: 'run' }))).toBe(true);
    expect(preview.active!(design)).toBe(false);
    for (const tab of ['pageSetup', 'printPreview'] as RibbonTabId[]) {
      for (const id of ['pageSize', 'margins', 'portrait', 'landscape'] as CommandId[]) expect(entry(tab, id).enabled(ro), id).toBe(false);
      expect(entry(tab, 'margins').popup).toBe(true);
      expect(entry(tab, 'pageSize').popup).toBe(true);
    }
    expect(entry('printPreview', 'morePages')).toMatchObject({ popup: true });
    expect(entry('printPreview', 'morePages').enabled({ ...ctx({ kind: 'report', mode: 'run' }), readOnly: true })).toBe(true);
    expect(entry('create', 'createReportDesign').enabled(ctx({}))).toBe(true);
    expect(entry('create', 'createBlankReport').enabled(ctx({ readOnly: true }))).toBe(false);
  });

  it('report design (A5 Task 13): grouping, totals, header/footer items; no A5 placeholder left in the report tabs', () => {
    const tab = (id: RibbonTabId) => RIBBON.find((t) => t.id === id)!.groups.flatMap((g) => g.commands);
    const entry = (id: CommandId) => tab('reportDesign').find((c) => c.id === id)!;
    const design = ctx({ kind: 'report', mode: 'design' }), ro = { ...design, readOnly: true };
    for (const id of ['groupSort', 'reportTotals', 'hideDetails', 'pageNumbers', 'logo', 'title', 'dateTime'] as CommandId[]) {
      expect(entry(id).planned, id).toBeUndefined();
      expect(entry(id).enabled(design), id).toBe(true);
      expect(entry(id).enabled(ro), id).toBe(id === 'groupSort');   // the pane opens read-only
      expect(entry(id).enabled(ctx({ kind: 'form', mode: 'design' })), id).toBe(false);
    }
    expect(entry('reportTotals').popup).toBe(true);
    for (const id of ['reportDesign', 'pageSetup'] as RibbonTabId[]) expect(tab(id).filter((c) => c.planned === 'A5').map((c) => c.id), id).toEqual([]);
    expect(tab('formDesign').filter((c) => ['logo', 'title', 'dateTime'].includes(c.id)).map((c) => c.planned)).toEqual([undefined, undefined, undefined]); // delivered by A4
  });

  it('creates no item marked "never"', () => {
    const never = ['dataverse', 'dataverseExport', 'sharePointLists', 'moveToSharePoint', 'memoSettings', 'quickStyles',
      'changeShape', 'shapeEffects', 'applicationParts', 'classModule', 'createClassModule', 'addIns', 'exportEmail', 'wordMerge',
      'dataDefinitionQuery', 'dataDefinition', 'edgeBrowser'];
    const ids = new Set(commands.map((c) => c.id as string));
    for (const id of never) expect(ids.has(id), id).toBe(false);
    expect(RIBBON.find((t) => t.id === 'reportDesign')!.groups.flatMap((g) => g.commands.map((c) => c.id))).not.toContain('tabOrder');
    expect(RIBBON.flatMap((t) => t.groups.map((g) => g.id))).not.toContain('addIns');
  });

  it('within one context, a command id has one batch and one enable rule', () => {
    for (const x of contexts) {
      const seen = new Map<string, { planned?: PlannedIn; enabled: unknown }>();
      for (const c of visibleTabs(x).flatMap((t) => t.groups.flatMap((g) => g.commands))) {
        const first = seen.get(c.id);
        if (!first) { seen.set(c.id, c); continue; }
        expect(c.planned, `${c.id} in ${x.kind}/${x.mode}`).toBe(first.planned);
        expect(c.enabled, `${c.id} in ${x.kind}/${x.mode}`).toBe(first.enabled);
      }
    }
  });

  it('the Query Builder: only Home and its contextual tabs, its Close group; its scope never falls back on the shell', () => {
    const builder = ctx({ kind: 'query', mode: 'design', builder: true });
    expect(visibleTabs(builder).map((t) => t.id)).toEqual(['home', 'queryDesign']);
    const groups = (c: RibbonContext) => RIBBON.find((t) => t.id === 'queryDesign')!.groups.filter((g) => !g.visible || g.visible(c)).map((g) => g.id);
    expect(groups(builder)).toContain('builderClose');
    expect(groups(ctx({ kind: 'query', mode: 'design' }))).not.toContain('builderClose');
    const shell = vi.fn(), own = vi.fn();
    reg(SHELL_SCOPE, { viewDesign: shell, save: shell });
    reg(MODAL_SCOPE, { viewDesign: own });
    setCommandContext(ctx({ kind: 'query', mode: 'run', builder: true }));
    setActiveCommandTab(`${MODAL_SCOPE}builder-run`);
    expect(runCommand('viewDesign')).toBe(true);
    expect(runCommand('save')).toBe(false);   // the shell would save the form behind
    expect(own).toHaveBeenCalledTimes(1);
    expect(shell).not.toHaveBeenCalled();
    setActiveCommandTab(null);
  });

  it('group ids and command ids are unique within a tab (one tab is rendered at a time: DOM ids rtip-<id>, test ids cmd-<id>)', () => {
    for (const t of RIBBON) {
      expect(new Set(t.groups.map((g) => g.id)).size, t.id).toBe(t.groups.length);
      const ids = t.groups.flatMap((g) => g.commands.map((c) => c.id));
      expect(new Set(ids).size, t.id).toBe(ids.length);
    }
  });

  it('the controls and header/footer galleries keep their owner per tab (A4 delivers the form ones without touching the report ones)', () => {
    const owners = (tab: RibbonTabId, group: string) =>
      new Set(RIBBON.find((t) => t.id === tab)!.groups.filter((g) => g.id === group).flatMap((g) => g.commands.map((c) => c.planned)));
    expect(owners('formDesign', 'controls')).toEqual(new Set([undefined, 'later']));
    expect(owners('reportDesign', 'controls')).toEqual(new Set([undefined, 'later']));
    expect(owners('formDesign', 'headerFooter')).toEqual(new Set([undefined]));
    expect(owners('reportDesign', 'headerFooter')).toEqual(new Set([undefined]));
  });

  it('Arrange › Sizing & Ordering is delivered (A4): a writable form or report in Design view', () => {
    const cmd = (id: CommandId) => commands.find((c) => c.id === id)!;
    for (const id of ['sizeSpace', 'align', 'bringToFront', 'sendToBack'] as const) {
      expect(cmd(id).planned, id).toBeUndefined();
      expect(cmd(id).enabled(ctx({ mode: 'design', kind: 'form' })), id).toBe(true);
      expect(cmd(id).enabled(ctx({ mode: 'design', kind: 'report' })), id).toBe(true);
      expect(cmd(id).enabled(ctx({ mode: 'design', kind: 'form', readOnly: true })), id).toBe(false);
    }
    expect(['sizeSpace', 'align', 'bringToFront', 'sendToBack'].map((id) => cmd(id as CommandId).popup)).toEqual([true, true, undefined, undefined]); });

  it('Macro Design (B1): the eight commands delivered, enabled in Design view of a macro (read-only too); Expand / Collapse Actions need a selection', () => {
    const ids: CommandId[] = ['macroRun', 'singleStep', 'expandActions', 'collapseActions', 'expandAll', 'collapseAll', 'actionCatalog', 'showAllActions'];
    const tab = RIBBON.find((t) => t.id === 'macroDesign')!.groups.flatMap((g) => g.commands);
    const handlers = Object.fromEntries(ids.map((id) => [id, () => {}]));
    reg('m1', handlers);
    setActiveCommandTab('m1');
    const offStates = registerCommandStates('m1', { expandActions: { enabled: false }, collapseActions: { enabled: false } });
    for (const ro of [false, true]) {
      const c = ctx({ kind: 'macro', mode: 'design', readOnly: ro });
      expect(ids.filter((id) => commandEnabled(id, c)), String(ro)).toEqual(ids.filter((id) => id !== 'expandActions' && id !== 'collapseActions'));
    }
    expect(tab.filter((c) => c.planned !== undefined).map((c) => c.id)).toEqual([]);
    expect(tab.filter((c) => c.active).map((c) => c.id)).toEqual(['singleStep', 'actionCatalog', 'showAllActions']);
    expect(tab.every((c) => !c.enabled(ctx({ kind: 'form', mode: 'design' })))).toBe(true);
    offStates();   // the view's effect registers its new states after its cleanup (a selection made)
    cleanups.push(registerCommandStates('m1', {}));
    expect(commandEnabled('expandActions', ctx({ kind: 'macro', mode: 'design' }))).toBe(true);
    // an embedded macro (R16): no Run, no Single Step, the rest as usual
    expect(ids.filter((id) => commandEnabled(id, ctx({ kind: 'macro', mode: 'design', embedded: true })))).toEqual(ids.filter((id) => id !== 'macroRun' && id !== 'singleStep'));
  });

  it('Module tab › Convert VBA to Python: a module in the editor of a writable base; the editor command state says whether its text is untouched imported VBA', () => {
    const tab = RIBBON.find((t) => t.id === 'moduleDesign')!
    const c = tab.groups.flatMap((g) => g.commands).find((x) => x.id === 'convertVba')!
    expect(c.planned).toBeUndefined()
    expect(c.enabled(ctx({ kind: 'module', mode: 'design' }))).toBe(true)
    expect(c.enabled(ctx({ kind: 'module', mode: 'design', readOnly: true }))).toBe(false)
    expect(c.enabled(ctx({ kind: 'macro', mode: 'design' }))).toBe(false)
    expect(tab.passive).toBe(true)
    expect(visibleTabs(ctx({ kind: 'module', mode: 'design' })).map((t) => t.id)).toContain('moduleDesign')
    expect(visibleTabs(ctx({ kind: 'macro', mode: 'design' })).map((t) => t.id)).not.toContain('moduleDesign')
    // the editor's state turns it off (an edited module) and says why
    const off = registerCommandStates('t1', { convertVba: { enabled: false, tip: 'edited' } })
    setActiveCommandTab('t1')
    const offReg = registerCommands('t1', { convertVba: () => {} })
    expect(commandEnabled('convertVba', ctx({ kind: 'module', mode: 'design' }))).toBe(false)
    expect(commandState('convertVba')?.tip).toBe('edited')
    off()
    expect(commandEnabled('convertVba', ctx({ kind: 'module', mode: 'design' }))).toBe(true)
    offReg(); setActiveCommandTab(null)
  })

  it('Macro Design › Convert Macros to Python (D4): a named macro in Design view of a writable base only', () => {
    const c = RIBBON.find((t) => t.id === 'macroDesign')!.groups.find((g) => g.id === 'tools')!.commands.find((x) => x.id === 'convertMacros')!;
    expect(c.planned).toBeUndefined();
    expect(c.enabled(ctx({ kind: 'macro', mode: 'design' }))).toBe(true);
    expect(c.enabled(ctx({ kind: 'macro', mode: 'design', embedded: true }))).toBe(false);
    expect(c.enabled(ctx({ kind: 'macro', mode: 'design', readOnly: true }))).toBe(false);
    expect(c.enabled(ctx({ kind: 'form', mode: 'design' }))).toBe(false);
    expect(c.enabled(ctx({ kind: 'macro', mode: null }))).toBe(false);
  });

  it('View › Form View (A4): a saved form, in Design or Datasheet view; active in Form view', () => {
    const v = commands.find((c) => c.id === 'viewForm')!;
    expect(v.enabled(ctx({ kind: 'form', mode: 'design' }))).toBe(true); expect(v.enabled(ctx({ kind: 'form', mode: 'design', isNew: true }))).toBe(true);
    expect(v.enabled(ctx({ kind: 'table', mode: 'datasheet' }))).toBe(false);
    expect(v.active!(ctx({ kind: 'form', mode: 'run' }))).toBe(true); expect(v.active!(ctx({ kind: 'form', mode: 'design' }))).toBe(false); });

  it('a form tells Form view from Datasheet view', () => {
    const ds = RIBBON.find((t) => t.id === 'home')!.groups[0]!.commands.find((c) => c.id === 'viewDatasheet')!;
    expect(ds.active!(ctx({ kind: 'form', mode: 'datasheet' }))).toBe(true); expect(ds.active!(ctx({ kind: 'form', mode: 'run' }))).toBe(false);
    expect(ds.active!(ctx({ kind: 'query', mode: 'run' }))).toBe(true); expect(ds.active!(ctx({ kind: 'table', mode: 'datasheet' }))).toBe(true);
    expect(ds.active!(ctx({ kind: 'report', mode: 'run' }))).toBe(false); });   // a report's Print Preview is no datasheet

  it('Home › View shows the views of the active object only (Access): Form View only for a form, Print Preview only for a report', () => {
    const view = RIBBON.find((t) => t.id === 'home')!.groups[0]!.commands;
    const shown = (o: Partial<RibbonContext>) => view.filter((c) => !c.visible || c.visible(ctx(o))).map((c) => c.id);
    expect(shown({ kind: 'form', mode: 'run' })).toEqual(['viewForm', 'viewDatasheet', 'viewLayout', 'viewDesign']);
    expect(shown({ kind: 'table', mode: 'datasheet' })).toEqual(['viewDatasheet', 'viewDesign']);
    expect(shown({ kind: 'query', mode: 'design' })).toEqual(['viewDatasheet', 'viewSql', 'viewDesign']);
    expect(shown({})).toEqual(['viewDatasheet', 'viewDesign']);   // no document: disabled
    expect(shown({ kind: 'report', mode: 'run' })).toEqual(['viewState', 'viewPrintPreview', 'viewLayout', 'viewDesign']);   // a report has no datasheet (Access's order, L3)
    expect(shown({ kind: 'macro', mode: 'design' })).toEqual(['viewDesign']);   // nor a macro
    expect(view.find((c) => c.id === 'viewDatasheet')!.enabled(ctx({ kind: 'macro', mode: 'design' }))).toBe(false);
  });

  it('L2: View › Layout View, a saved form only, pressed in Layout view; Design View stays enabled there', () => {
    const view = RIBBON.find((t) => t.id === 'home')!.groups[0]!.commands;
    const v = view.find((c) => c.id === 'viewLayout')!;
    const d = view.find((c) => c.id === 'viewDesign')!;
    const state = (o: Partial<RibbonContext>) => [!v.visible || v.visible(ctx(o)), v.enabled(ctx(o)), v.active!(ctx(o))];
    expect(state({ kind: 'form', mode: 'design' })).toEqual([true, true, false]);
    expect(state({ kind: 'form', mode: 'layout' })).toEqual([true, true, true]);
    expect(state({ kind: 'form', mode: 'run' })).toEqual([true, true, false]);
    expect(state({ kind: 'form', mode: 'datasheet' })).toEqual([true, true, false]);
    expect(state({ kind: 'form', mode: 'design', readOnly: true })).toEqual([true, true, false]);   // opens read-only
    expect(state({ kind: 'form', mode: 'design', isNew: true })).toEqual([true, false, false]);     // Form view runs it unsaved; Layout view needs the save
    expect(state({ kind: 'report', mode: 'design' })).toEqual([true, true, false]);                 // reports: L3
    expect(state({ kind: 'report', mode: 'layout' })).toEqual([true, true, true]);
    expect(state({ kind: 'report', mode: 'run' })).toEqual([true, true, false]);
    expect(state({ kind: 'report', mode: 'design', isNew: true })).toEqual([true, false, false]);
    expect(state({ kind: 'report', mode: 'run', runMode: true })[0]).toBe(false);
    for (const kind of ['table', 'query', 'macro'] as const) expect(state({ kind, mode: 'design' }), kind).toEqual([false, false, false]);
    expect(state({ kind: 'form', mode: 'run', runMode: true })[0]).toBe(false);                     // run mode: no Layout view
    expect([d.enabled(ctx({ kind: 'form', mode: 'layout' })), d.active!(ctx({ kind: 'form', mode: 'layout' }))]).toEqual([true, false]);
    const fd = RIBBON.find((t) => t.id === 'formDesign')!.groups[0]!.commands.map((c) => c.id);
    expect(fd).toEqual(['viewForm', 'viewDatasheet', 'viewLayout', 'viewDesign']);
  });

  it('L2: Layout View needs its handler and the form\'s leave (AllowLayoutView: the view\'s command state)', () => {
    const x = ctx({ kind: 'form', mode: 'design' });
    setCommandContext(x);
    setActiveCommandTab('f1');
    expect(commandEnabled('viewLayout', x)).toBe(false);   // no handler
    reg(SHELL_SCOPE, { viewLayout: vi.fn() });
    expect(commandEnabled('viewLayout', x)).toBe(true);
    cleanups.push(registerCommandStates('f1', { viewLayout: { enabled: false } }));
    expect(commandEnabled('viewLayout', x)).toBe(false);
  });

  it('L2/L2b: a form in Layout view keeps the design tabs and the gallery; no Tab Order nor code there', () => {
    const tabs = (mode: RibbonContext['mode']) => visibleTabs(ctx({ kind: 'form', mode })).map((t) => t.id);
    expect(tabs('layout')).toEqual(tabs('design'));
    const lay = ctx({ kind: 'form', mode: 'layout' });
    const fd = RIBBON.find((t) => t.id === 'formDesign')!.groups.flatMap((g) => g.commands);
    const on = (id: CommandId, c = lay) => fd.find((x) => x.id === id)!.enabled(c);
    // L2b: the 15 gallery controls (and the Toggle Button, D2) are placed in Layout view as in Design view (Access), never in a read-only base
    for (const id of ['select', 'textBox', 'label', 'button', 'tabControl', 'optionGroup', 'insertPageBreak', 'comboBox', 'line', 'listBox',
      'rectangle', 'checkBox', 'optionButton', 'subform', 'image', 'toggleButton'] as const) {
      expect(on(id), id).toBe(true);
      expect(on(id, ctx({ kind: 'form', mode: 'design' })), id).toBe(true);
      expect(on(id, { ...lay, readOnly: true }), id).toBe(false);
      expect(on(id, ctx({ kind: 'form', mode: 'design', readOnly: true })), id).toBe(false);
      expect(on(id, ctx({ kind: 'form', mode: 'run' })), id).toBe(false);
    }
    expect(on('tabOrder')).toBe(false);
    expect(on('tabOrder', ctx({ kind: 'form', mode: 'design' }))).toBe(true);
    expect(on('viewCode')).toBe(true);
    for (const id of ['addExistingFields', 'propertySheet', 'logo', 'title', 'dateTime'] as const) expect(on(id), id).toBe(true);
    const all = RIBBON.flatMap((t) => t.groups.flatMap((g) => g.commands));
    for (const id of ['bold', 'selectAll', 'stacked', 'tabular'] as const) expect(all.find((c) => c.id === id)!.enabled(lay), id).toBe(true);
    expect(all.find((c) => c.id === 'bold')!.enabled({ ...lay, readOnly: true })).toBe(false);
    // Design <-> Layout is no change of context: the tab chosen (Arrange, Format) stays; Form view is one
    expect(ribbonContextKey(lay)).toBe(ribbonContextKey(ctx({ kind: 'form', mode: 'design' })));
    expect(ribbonContextKey(lay)).not.toBe(ribbonContextKey(ctx({ kind: 'form', mode: 'run' })));
    expect(ribbonContextKey(ctx({ kind: 'report', mode: 'design' }))).not.toBe(ribbonContextKey(lay));
  });

  it('L3: a report in Layout view keeps its design tabs and the tab chosen; the gallery there; no grouping nor field list', () => {
    const tabs = (mode: RibbonContext['mode']) => visibleTabs(ctx({ kind: 'report', mode })).map((t) => t.id);
    expect(tabs('layout')).toEqual(tabs('design'));
    expect(RIBBON.find((t) => t.id === 'reportDesign')!.groups[0]!.commands.map((c) => c.id)).toEqual(['viewState', 'viewPrintPreview', 'viewLayout', 'viewDesign']);
    const lay = ctx({ kind: 'report', mode: 'layout' }), design = ctx({ kind: 'report', mode: 'design' });
    const rd = RIBBON.find((t) => t.id === 'reportDesign')!.groups.flatMap((g) => g.commands);
    const on = (id: CommandId, c = lay) => rd.find((x) => x.id === id)!.enabled(c);
    // la galerie de contrôles : aussi en mode Page, jamais en lecture seule ni hors éditeur
    for (const id of ['select', 'textBox', 'label', 'insertPageBreak', 'comboBox', 'line', 'rectangle', 'checkBox', 'optionButton', 'image'] as const) {
      expect(on(id), id).toBe(true);
      expect(on(id, design), id).toBe(true);
      expect(on(id, { ...lay, readOnly: true }), id).toBe(false);
      expect(on(id, { ...lay, mode: 'run' }), id).toBe(false);
    }
    for (const id of ['groupSort', 'hideDetails', 'addExistingFields'] as const) {
      expect(on(id), id).toBe(false);
      expect(on(id, design), id).toBe(true);
    }
    expect(on('viewCode')).toBe(true);
    expect(on('viewCode', { ...lay, mode: 'run' })).toBe(false);
    // Totaux : aussi en mode Page, pas en lecture seule ni hors d'un état
    expect(on('reportTotals')).toBe(true);
    expect(on('reportTotals', design)).toBe(true);
    expect(on('reportTotals', { ...lay, readOnly: true })).toBe(false);
    expect(on('reportTotals', ctx({ kind: 'form', mode: 'layout' }))).toBe(false);
    // L3c : les éléments d'en-tête et de pied modifient les sections du document, pas le canevas : aussi en mode Page
    for (const id of ['pageNumbers', 'logo', 'title', 'dateTime'] as const) {
      expect(on(id), id).toBe(true);
      expect(on(id, { ...lay, readOnly: true }), id).toBe(false);
      expect(on(id, { ...lay, mode: 'run' }), id).toBe(false);
      expect(on(id, ctx({ kind: 'form', mode: 'layout' })), id).toBe(false);
    }
    expect(on('propertySheet')).toBe(true);
    expect(on('propertySheet', { ...lay, readOnly: true })).toBe(true);   // shown read-only
    const all = RIBBON.flatMap((t) => t.groups.flatMap((g) => g.commands));
    for (const id of ['bold', 'selectAll', 'stacked', 'tabular', 'moveUp', 'sizeSpace', 'pageSize', 'margins', 'portrait'] as const) {
      expect(all.find((c) => c.id === id)!.enabled(lay), id).toBe(true);
    }
    expect(all.find((c) => c.id === 'bold')!.enabled({ ...lay, readOnly: true })).toBe(false);
    expect(ribbonContextKey(lay)).toBe(ribbonContextKey(design));
    expect(ribbonContextKey(lay)).not.toBe(ribbonContextKey(ctx({ kind: 'report', mode: 'run' })));
    expect(ribbonContextKey(lay)).not.toBe(ribbonContextKey(ctx({ kind: 'form', mode: 'layout' })));
  });

  it('Create › Form is delivered (A4)', () => {
    const cmd = (id: CommandId) => commands.find((c) => c.id === id)!;
    expect(cmd('createForm').planned).toBeUndefined(); expect(cmd('createForm').enabled(ctx({}))).toBe(true);
    expect(cmd('createForm').enabled(ctx({ readOnly: true }))).toBe(false); expect(cmd('createForm').enabled(ctx({ hasBase: false }))).toBe(false);
  });

  it('Create › Macro is delivered (B1), in the same group and slot', () => {
    const create = RIBBON.find((t) => t.id === 'create')!;
    const macros = create.groups.find((g) => g.id === 'macrosCode')!.commands;
    const cmd = macros.find((c) => c.id === 'createMacro')!;
    expect(macros.map((c) => c.id)).toEqual(['createMacro', 'createModule', 'pythonEditor']);
    expect(cmd.planned).toBeUndefined(); expect(cmd.enabled(ctx({}))).toBe(true);
    expect(cmd.enabled(ctx({ readOnly: true }))).toBe(false); expect(cmd.enabled(ctx({ hasBase: false }))).toBe(false);
    const py = macros.find((c) => c.id === 'pythonEditor')!;   // D1 Task 9: the Immediate window
    expect(py.planned).toBeUndefined(); expect(py.enabled(ctx({}))).toBe(true); expect(py.enabled(ctx({ hasBase: false }))).toBe(false);
    const mod = macros.find((c) => c.id === 'createModule')!;   // D1 Task 7
    expect(mod.planned).toBeUndefined(); expect(mod.enabled(ctx({}))).toBe(true); expect(mod.enabled(ctx({ readOnly: true }))).toBe(false);
  });

  it('Create › Form Design and the Form Design tools are delivered (A4); the tools open read-only too', () => {
    const inTab = (tab: RibbonTabId, id: CommandId) => RIBBON.find((t) => t.id === tab)!.groups.flatMap((g) => g.commands).find((c) => c.id === id)!;
    expect(inTab('create', 'createFormDesign').enabled(ctx({}))).toBe(true);
    expect(inTab('create', 'createFormDesign').enabled(ctx({ readOnly: true }))).toBe(false);
    for (const id of ['addExistingFields', 'propertySheet', 'tabOrder'] as const) {
      const c = inTab('formDesign', id);
      expect(c.planned, id).toBeUndefined();
      expect(c.enabled(ctx({ kind: 'form', mode: 'design', readOnly: true })), id).toBe(true);
      expect(c.enabled(ctx({ kind: 'report', mode: 'design' })), id).toBe(false);
    }
    expect(inTab('reportDesign', 'propertySheet').planned).toBeUndefined();   // the report's own entry, delivered by A5
  });

  it('Format and Create › Blank Form are delivered (A4); Subform in New Window is later', () => {
    const inTab = (tab: RibbonTabId, id: CommandId) => RIBBON.find((t) => t.id === tab)!.groups.flatMap((g) => g.commands).filter((c) => c.id === id).map((c) => c.planned);
    for (const id of FORMAT_DONE) expect(inTab('format', id), id).toEqual([undefined]);
    expect(inTab('tableFields', 'format')).toEqual([undefined]);   // delivered in Table Fields too (A6 Task 8)
    expect(inTab('create', 'createBlankForm')).toEqual([undefined]); expect(inTab('formDesign', 'subformInNewWindow')).toEqual([undefined]);
    const bold = RIBBON.find((t) => t.id === 'format')!.groups.flatMap((g) => g.commands).find((c) => c.id === 'bold')!;
    expect(bold.enabled(ctx({ mode: 'design', kind: 'form' }))).toBe(true); expect(bold.enabled(ctx({ mode: 'design', kind: 'form', readOnly: true }))).toBe(false);
    const selectAll = commands.find((c) => c.id === 'selectAll')!;
    expect(selectAll.enabled(ctx({ mode: 'design', kind: 'report', readOnly: true }))).toBe(true);   // selecting works read-only
    const blank = commands.find((c) => c.id === 'createBlankForm')!;
    expect(blank.enabled(ctx({}))).toBe(true); expect(blank.enabled(ctx({ readOnly: true }))).toBe(false); expect(blank.enabled(ctx({ hasBase: false }))).toBe(false);
    const textBox = RIBBON.find((t) => t.id === 'formDesign')!.groups.flatMap((g) => g.commands).find((c) => c.id === 'textBox')!;
    expect(textBox.enabled(ctx({ mode: 'design', kind: 'form' }))).toBe(true); expect(textBox.enabled(ctx({ mode: 'design', kind: 'form', readOnly: true }))).toBe(false);
    expect(RIBBON.find((t) => t.id === 'format')!.groups.flatMap((g) => g.commands).filter((c) => c.popup).map((c) => c.id))
      .toEqual(['objectList', 'font', 'fontSize', 'fontColor', 'backColor', 'format', 'backgroundImage', 'alternateRowColor', 'shapeFill', 'shapeOutline']);
    // a font field or colour choices are no menu items: those open a dialog (aria-haspopup="dialog")
    expect(RIBBON.find((t) => t.id === 'format')!.groups.flatMap((g) => g.commands).filter((c) => c.popup === 'dialog').map((c) => c.id))
      .toEqual(['font', 'fontColor', 'backColor', 'alternateRowColor', 'shapeFill', 'shapeOutline']);
  });

  it('the open ribbon menu is known (its button shows aria-expanded) and a change notifies the ribbon', () => {
    const v = commandsVersion();
    setOpenPopup('sizeSpace'); expect(openPopupOf()).toBe('sizeSpace'); expect(commandsVersion()).toBe(v + 1);
    setOpenPopup('sizeSpace'); expect(commandsVersion()).toBe(v + 1);
    setOpenPopup(null); expect(openPopupOf()).toBeNull(); });

  it('contextual tabs by object kind and mode, in Access order', () => {
    const shown = (kind: RibbonContext['kind'], mode: RibbonContext['mode']) => visibleTabs(ctx({ kind, mode })).filter((t) => t.contextual).map((t) => t.id);
    expect(shown(null, null)).toEqual([]);
    expect(shown('table', 'design')).toEqual(['design']);
    expect(shown('table', 'datasheet')).toEqual(['tableFields', 'table']);
    expect(shown('relations', 'run')).toEqual(['relationshipDesign']);
    expect(shown('query', 'design')).toEqual(['queryDesign']);
    expect(shown('query', 'run')).toEqual([]);
    expect(shown('form', 'design')).toEqual(['formDesign', 'arrange', 'format']);
    expect(shown('form', 'run')).toEqual([]);
    expect(shown('report', 'design')).toEqual(['reportDesign', 'arrange', 'format', 'pageSetup']);
    expect(shown('report', 'layout')).toEqual(['reportDesign', 'arrange', 'format', 'pageSetup']);
    expect(shown('report', 'run')).toEqual(['printPreview']);
    expect(shown('macro', 'design')).toEqual(['macroDesign']);
  });

  it('datasheet design off hides Table Fields only (O1 R9)', () => {
    const shown = visibleTabs(ctx({ kind: 'table', mode: 'datasheet', datasheetDesign: false })).filter((t) => t.contextual).map((t) => t.id);
    expect(shown).toEqual(['table']);
  });

  it('the simplified ribbon keeps Home and Print Preview', () => {
    const base: RibbonContext = { hasBase: true, readOnly: false, mode: 'design', isNew: false, kind: 'form' };
    expect(visibleTabs({ ...base, ribbon: 'simplified' }).map((t) => t.id)).toEqual(['home']);
    expect(visibleTabs({ ...base, mode: 'run', kind: 'report', ribbon: 'simplified' }).map((t) => t.id)).toEqual(['home', 'printPreview']);
    expect(visibleTabs(base).map((t) => t.id)).toContain('formDesign');
  });

  it('the Query Builder under the simplified ribbon and run mode keeps its own tabs, and has no Design View either', () => {
    const builder: RibbonContext = { hasBase: true, readOnly: false, mode: 'design', isNew: false, kind: 'query', builder: true };
    expect(visibleTabs({ ...builder, ribbon: 'simplified', runMode: true }).map((t) => t.id)).toEqual(['home', 'queryDesign']);   // Close and Save As stay
    const home = (c: RibbonContext) => visibleTabs(c).find((t) => t.id === 'home')!.groups[0]!.commands.filter((x) => !x.visible || x.visible(c)).map((x) => x.id);
    expect(home({ ...builder, ribbon: 'simplified', runMode: true })).not.toContain('viewDesign');
    expect(home(builder)).toContain('viewDesign');
  });

  it('run mode hides Design View', () => {
    const home = (c: RibbonContext) => visibleTabs(c).find((t) => t.id === 'home')!.groups[0]!.commands.filter((x) => !x.visible || x.visible(c)).map((x) => x.id);
    expect(home({ hasBase: true, readOnly: false, mode: 'run', isNew: false, kind: 'form', ribbon: 'simplified', runMode: true })).toEqual(['viewForm', 'viewDatasheet']);
    expect(home({ hasBase: true, readOnly: false, mode: 'run', isNew: false, kind: 'form' })).toEqual(['viewForm', 'viewDatasheet', 'viewLayout', 'viewDesign']);   // full: unchanged
  });

  it('C10: entering a context selects its first contextual tab, leaving restores the tab selected before', () => {
    const at = (kind: RibbonContext['kind'], mode: RibbonContext['mode']) => visibleTabs(ctx({ kind, mode }));
    let s: { selected: RibbonTabId; before: RibbonTabId } = { selected: 'create', before: 'home' };
    s = tabAfterContextChange(at('table', 'design'), s);
    expect(s).toEqual({ selected: 'design', before: 'create' });
    s = tabAfterContextChange(at('query', 'design'), s); // from one contextual tab to another: the tab to restore stays
    expect(s).toEqual({ selected: 'queryDesign', before: 'create' });
    expect(tabAfterContextChange(at(null, null), s).selected).toBe('create');
    // a table's datasheet shows Table Fields and Table without taking the ribbon away from Home (as in Access)
    expect(tabAfterContextChange(at('table', 'datasheet'), { selected: 'home', before: 'home' }).selected).toBe('home');
    // a tab the user picked in the datasheet comes back after a trip to Design view
    s = tabAfterContextChange(at('table', 'design'), { selected: 'tableFields', before: 'home' });
    expect(s).toEqual({ selected: 'design', before: 'tableFields' });
    expect(tabAfterContextChange(at('table', 'datasheet'), s).selected).toBe('tableFields');
    // the tab to restore is gone: Home
    expect(tabAfterContextChange(at(null, null), { selected: 'design', before: 'tableFields' }).selected).toBe('home');
    expect(tabAfterContextChange(at('form', 'design'), { selected: 'help', before: 'home' })).toEqual({ selected: 'formDesign', before: 'help' });
    expect(tabAfterContextChange(at('report', 'design'), { selected: 'arrange', before: 'help' })).toEqual({ selected: 'reportDesign', before: 'help' });
  });

  it('A6 Tasks 1-2: Export › Text File and Excel are live in External Data and Print Preview, on a read-only base too', () => {
    for (const id of ['exportText', 'exportExcel'] as const) {
      const h = vi.fn();
      reg('t1', { [id]: h });
      setActiveCommandTab('t1');
      for (const tab of ['externalData', 'printPreview'] as const) {
        const cmd = RIBBON.find((t) => t.id === tab)!.groups.flatMap((g) => g.commands).find((c) => c.id === id)!;
        expect(cmd.planned).toBeUndefined();
      }
      setCommandContext(ctx({ readOnly: true, kind: 'report', mode: 'run' }));
      expect(runCommand(id)).toBe(true);
      expect(h).toHaveBeenCalledOnce();
      expect(commandEnabled(id, ctx({ hasBase: false }))).toBe(false);
    }
  });

  it('A6 Task 4: Home > Cut, Copy, Paste are live; a read-only base keeps Copy only', () => {
    const home = RIBBON.find((t) => t.id === 'home')!.groups.find((g) => g.id === 'clipboard')!.commands;
    for (const id of ['cut', 'copy', 'paste'] as const) expect(home.find((c) => c.id === id)!.planned).toBeUndefined();
    const on = (id: 'cut' | 'copy' | 'paste', o: Partial<RibbonContext>) => home.find((c) => c.id === id)!.enabled(ctx(o));
    expect(on('copy', { readOnly: true })).toBe(true);
    expect(on('cut', { readOnly: true })).toBe(false);
    expect(on('paste', { readOnly: true })).toBe(false);
    expect(on('paste', {})).toBe(true);
    expect(on('copy', { hasBase: false })).toBe(false);
  });

  it('A6 Task 7: Table Fields Add & Delete and Properties are live on a writable datasheet; Create > Table needs a writable base', () => {
    const ids: CommandId[] = ['addShortText', 'addNumber', 'addCurrency', 'addDateTime', 'addYesNo', 'moreFields', 'deleteField', 'nameCaption', 'defaultValue', 'fieldSize'];
    const entries = RIBBON.find((x) => x.id === 'tableFields')!.groups.flatMap((g) => g.commands);
    for (const id of ids) {
      const c = entries.find((x) => x.id === id)!;
      expect(c.planned, id).toBeUndefined();
      expect(c.enabled(ctx({ kind: 'table', mode: 'datasheet' })), id).toBe(true);
      expect(c.enabled(ctx({ kind: 'table', mode: 'datasheet', readOnly: true })), id).toBe(false);
    }
    expect(entries.find((x) => x.id === 'moreFields')!.popup).toBe(true);
    const create = RIBBON.find((x) => x.id === 'create')!.groups.flatMap((g) => g.commands).find((x) => x.id === 'createTable')!;
    expect(create.planned).toBeUndefined();
    expect(create.enabled(ctx({ readOnly: true }))).toBe(false);
  });

  it('A6 Task 8: Table Fields formatting and validation, and Home > Find, Go To, Select are live; Replace waits', () => {
    const ids: CommandId[] = ['dataType', 'format', 'currencyFormat', 'percentFormat', 'commaFormat', 'increaseDecimals', 'decreaseDecimals', 'required', 'unique', 'indexed', 'validation'];
    const entries = RIBBON.find((x) => x.id === 'tableFields')!.groups.flatMap((g) => g.commands);
    for (const id of ids) {
      const c = entries.find((x) => x.id === id)!;
      expect(c.planned, id).toBeUndefined();
      expect(c.enabled(ctx({ kind: 'table', mode: 'datasheet' })), id).toBe(true);
      expect(c.enabled(ctx({ kind: 'table', mode: 'datasheet', readOnly: true })), id).toBe(false);
    }
    expect(['dataType', 'format', 'validation'].every((id) => entries.find((x) => x.id === id)!.popup)).toBe(true);
    const home = RIBBON.find((x) => x.id === 'home')!.groups.flatMap((g) => g.commands);
    for (const id of ['find', 'goTo', 'selectMenu'] as const) {
      const c = home.find((x) => x.id === id)!;
      expect(c.planned, id).toBeUndefined();
      expect(c.enabled(ctx({ kind: 'table', mode: 'datasheet', readOnly: true })), id).toBe(true);
      expect(c.enabled(ctx({ kind: 'report', mode: 'design' })), id).toBe(false);
    }
    expect(home.find((x) => x.id === 'replace')!.planned).toBeUndefined();   // Replace is live in the datasheet (Find's Replace tab)
    expect(home.find((x) => x.id === 'moreRecords')).toMatchObject({ popup: true });   // More: Row Height, Field Width
    expect(home.find((x) => x.id === 'moreRecords')!.planned).toBeUndefined();
  });

  it('Table Design Property Sheet is active (A6), read-only base included, as in Query Design', () => {
    const h = vi.fn();
    reg('t1', { propertySheet: h });
    setActiveCommandTab('t1');
    expect(commandEnabled('propertySheet', ctx({ kind: 'query', mode: 'design' }))).toBe(true);
    expect(commandEnabled('propertySheet', ctx({ kind: 'table', mode: 'design' }))).toBe(true);
    expect(commandEnabled('propertySheet', ctx({ kind: 'table', mode: 'design', readOnly: true }))).toBe(true); // shown, its fields disabled
    expect(RIBBON.find((x) => x.id === 'design')!.groups.flatMap((g) => g.commands).find((c) => c.id === 'propertySheet')!.planned).toBeUndefined();
    setCommandContext(ctx({ kind: 'table', mode: 'design' }));
    runCommand('propertySheet');
    expect(h).toHaveBeenCalledOnce();
  });

  it('Table Design Indexes is active (A6), read-only base included (the dialog is then shown only)', () => {
    const h = vi.fn();
    reg('t1', { indexes: h });
    setActiveCommandTab('t1');
    expect(commandEnabled('indexes', ctx({ kind: 'table', mode: 'design' }))).toBe(true);
    expect(commandEnabled('indexes', ctx({ kind: 'table', mode: 'design', readOnly: true }))).toBe(true);
    expect(RIBBON.find((x) => x.id === 'design')!.groups.flatMap((g) => g.commands).find((c) => c.id === 'indexes')!.planned).toBeUndefined();
    setCommandContext(ctx({ kind: 'table', mode: 'design' }));
    runCommand('indexes');
    expect(h).toHaveBeenCalledOnce();
  });

  it('a document state of a command: off despite its handler, pressed or not past its entry rule (A3 SQL view)', () => {
    const h = vi.fn();
    reg('t1', { viewDesign: h });
    setActiveCommandTab('t1');
    const x = ctx({ kind: 'query', mode: 'design' });
    setCommandContext(x);
    const off = registerCommandStates('t1', { viewDesign: { enabled: false, active: false }, viewSql: { active: true } });
    expect(commandEnabled('viewDesign', x)).toBe(false);
    runCommand('viewDesign');
    expect(h).not.toHaveBeenCalled();
    expect([commandState('viewDesign')?.active, commandState('viewSql')?.active]).toEqual([false, true]);
    setActiveCommandTab('t2'); // another document: its own states
    expect(commandState('viewSql')).toBeUndefined();
    setActiveCommandTab('t1');
    off();
    expect(commandEnabled('viewDesign', x)).toBe(true);
    runCommand('viewDesign');
    expect(h).toHaveBeenCalledOnce();
  });

  it('Arrange in Layout view: no Remove Layout, no Sizing & Ordering (Access S4g); Design view keeps both', () => {
    for (const kind of ['form', 'report'] as const) {
      const tab = RIBBON.find((t) => t.id === 'arrange')!;
      const shown = (mode: RibbonContext['mode']) => {
        const c = ctx({ kind, mode });
        return tab.groups.filter((g) => !g.visible || g.visible(c)).map((g) => `${g.id}: ${g.commands.filter((x) => !x.visible || x.visible(c)).map((x) => x.id).join(' ')}`);
      };
      const design = shown('design'), layout = shown('layout');
      expect(design[0]).toBe('layoutTable: layoutGridlines stacked tabular removeLayout');
      expect(design).toContain('sizingOrdering: sizeSpace align bringToFront sendToBack');
      expect(layout[0]).toBe('layoutTable: layoutGridlines stacked tabular');
      expect(layout.map((g) => g.split(':')[0])).toEqual(['layoutTable', 'rowsColumns', 'mergeSplit', 'move', 'position']);
    }
  });

  it('keeps Access order in every tab', () => {
    const order = Object.fromEntries(RIBBON.map((t) => [t.id, t.groups.map((g) => `${g.id}: ${g.commands.map((c) => c.id).join(' ')}`)]));
    expect(order).toMatchInlineSnapshot(`
      {
        "arrange": [
          "layoutTable: layoutGridlines stacked tabular removeLayout",
          "rowsColumns: insertAbove insertBelow insertLeft insertRight selectLayout selectColumn selectRow",
          "mergeSplit: merge splitVertically splitHorizontally",
          "move: moveUp moveDown",
          "position: controlMargins controlPadding anchoring",
          "sizingOrdering: sizeSpace align bringToFront sendToBack",
        ],
        "create": [
          "tables: createTable createTableDesign",
          "queries: queryWizard createQueryDesign createSqlQuery",
          "forms: createForm createFormDesign createBlankForm formWizard navigationForm moreForms",
          "reports: createReport createReportDesign createBlankReport reportWizard labels",
          "macrosCode: createMacro createModule pythonEditor",
        ],
        "databaseTools": [
          "tools: compactRepair",
          "macro: pythonEditor runMacro",
          "relationships: relationships objectDependencies",
          "analyze: databaseDocumenter analyzePerformance analyzeTable",
          "moveData: splitDatabase moveToServer",
        ],
        "design": [
          "view: viewDatasheet",
          "tools: primaryKey builder testValidationRules insertRows deleteRows modifyLookups",
          "showHide: propertySheet indexes",
          "tableEvents: createDataMacros renameDeleteMacro",
          "relationships: relationships objectDependencies",
        ],
        "externalData": [
          "import: importExcel importXml importText linkBaseCraft linkAccess linkPostgreSql linkSqlServer importAccess importBaseCraft importSqlServer importPostgreSql importOdbc newDataSource savedImports linkedTableManager",
          "export: savedExports exportExcel exportText exportPdf exportAccess exportMerge exportXml exportMore",
        ],
        "formDesign": [
          "view: viewForm viewDatasheet viewLayout viewDesign",
          "themes: themes themeColors themeFonts",
          "controls: select textBox label button tabControl hyperlink navigationControl optionGroup insertPageBreak comboBox line toggleButton listBox rectangle checkBox unboundObjectFrame attachment optionButton subform boundObjectFrame image webBrowser chart insertImage insertModernChart",
          "headerFooter: logo title dateTime",
          "tools: addExistingFields propertySheet tabOrder chartSettings subformInNewWindow viewCode convertMacros",
        ],
        "format": [
          "selection: objectList selectAll",
          "font: font fontSize formatPainter bold italic underline fontColor backColor alignLeft alignCenter alignRight",
          "number: format currencyFormat percentFormat commaFormat increaseDecimals decreaseDecimals",
          "background: backgroundImage alternateRowColor",
          "controlFormatting: conditionalFormatting shapeFill shapeOutline",
        ],
        "help": [
          "help: help contactSupport feedback showTraining whatsNew",
        ],
        "home": [
          "view: viewForm viewState viewPrintPreview viewDatasheet viewLayout viewSql viewDesign",
          "clipboard: paste pasteAppend cut copy formatPainter showClipboard",
          "sort: filter sortAsc sortDesc sortClear filterSelection filterAdvanced filterToggle",
          "records: refresh newRecord save deleteRecord recordsTotals spelling moreRecords",
          "find: find replace goTo selectMenu",
          "window: sizeToFit switchWindows",
          "textFormatting: textFont textFontSize bullets numbering indentIncrease indentDecrease textDirection textBold textItalic textUnderline textFontColor textHighlight textBackColor textAlignLeft textAlignCenter textAlignRight datasheetGridlines alternateRowColor datasheetFormatting",
          "zoom: zoom",
        ],
        "macroDesign": [
          "tools: macroRun singleStep convertMacros",
          "expandCollapse: expandActions collapseActions expandAll collapseAll",
          "showHide: actionCatalog showAllActions",
        ],
        "moduleDesign": [
          "tools: moduleRun moduleStop moduleCompile moduleFind convertVba",
        ],
        "pageSetup": [
          "pageSize: pageSize margins showMargins printDataOnly",
          "pageLayout: portrait landscape columns pageSetupDialog",
        ],
        "printPreview": [
          "view: viewState viewPrintPreview viewLayout viewDesign",
          "print: print",
          "pageSize: pageSize margins printDataOnly",
          "pageLayout: portrait landscape columns pageSetupDialog",
          "zoom: previewZoom onePage twoPages morePages",
          "data: refresh exportExcel exportText exportPdf exportMore",
          "closePreview: closePreview",
        ],
        "queryDesign": [
          "results: viewDatasheet viewSql runQuery",
          "queryType: selectQuery makeTableQuery appendQuery updateQuery crosstabQuery deleteQuery unionQuery passThroughQuery",
          "querySetup: addTables insertRows deleteRows builder insertColumns deleteColumns returnValues",
          "showHide: queryTotals parameters propertySheet tableNames",
          "builderClose: builderSaveAs builderClose",
        ],
        "relationshipDesign": [
          "tools: editRelationships clearLayout relationshipReport",
          "relationships: addTables hideTable directRelationships allRelationships closeRelationships",
        ],
        "reportDesign": [
          "view: viewState viewPrintPreview viewLayout viewDesign",
          "themes: themes themeColors themeFonts",
          "groupingTotals: groupSort reportTotals hideDetails",
          "controls: select textBox label button tabControl hyperlink optionGroup insertPageBreak comboBox line toggleButton listBox rectangle checkBox unboundObjectFrame attachment optionButton subform boundObjectFrame image webBrowser chart insertImage insertModernChart",
          "headerFooter: pageNumbers logo title dateTime",
          "tools: addExistingFields propertySheet chartSettings subreportInNewWindow viewCode convertMacros",
        ],
        "table": [
          "properties: tableProperties",
          "beforeEvents: beforeChange beforeDelete",
          "afterEvents: afterInsert afterUpdate afterDelete",
          "namedMacros: namedMacro",
          "relationships: relationships objectDependencies",
        ],
        "tableFields": [
          "view: viewDesign",
          "addDelete: addShortText addNumber addCurrency addDateTime addYesNo moreFields deleteField",
          "properties: nameCaption defaultValue fieldSize modifyLookups modifyExpression",
          "formatting: dataType format currencyFormat percentFormat commaFormat increaseDecimals decreaseDecimals",
          "fieldValidation: required unique indexed validation",
        ],
      }
    `);
  });
});

describe('Insert Image command (F3)', () => {
  const ctx = (o: Partial<RibbonContext>): RibbonContext => ({ hasBase: true, readOnly: false, mode: 'design', isNew: false, kind: 'form', ...o });
  const cmd = RIBBON.flatMap((t) => t.groups.flatMap((g) => g.commands)).filter((x) => x.id === 'insertImage');
  it('is a real popup in the controls gallery of the form and report Design tabs, enabled in Design and Layout views, also read-only', () => {
    expect(cmd.length).toBe(2);
    for (const c of cmd) {
      expect([c.planned, c.popup]).toEqual([undefined, true]);
      for (const kind of ['form', 'report'] as const) for (const mode of ['design', 'layout'] as const) {
        expect(c.enabled(ctx({ kind, mode })), `${kind} ${mode}`).toBe(true);
        expect(c.enabled(ctx({ kind, mode, readOnly: true })), `${kind} ${mode} ro`).toBe(true);
      }
      expect(c.enabled(ctx({ mode: 'run' }))).toBe(false);
      expect(c.enabled(ctx({ kind: 'report', mode: 'run' }))).toBe(false);
      expect(c.enabled(ctx({ kind: null, mode: null }))).toBe(false);
    }
  });
});

describe('Insert Modern Chart and Chart Settings commands (F4)', () => {
  const ctx = (o: Partial<RibbonContext>): RibbonContext => ({ hasBase: true, readOnly: false, mode: 'design', isNew: false, kind: 'form', ...o });
  const all = RIBBON.flatMap((t) => t.groups.flatMap((g) => g.commands));
  it('Insert Modern Chart is a delivered popup, enabled in the Design view of a writable form or report only', () => {
    const cmd = all.filter((x) => x.id === 'insertModernChart');
    expect(cmd.length).toBe(2);
    for (const c of cmd) {
      expect([c.planned, c.popup]).toEqual([undefined, true]);
      for (const kind of ['form', 'report'] as const) {
        expect(c.enabled(ctx({ kind })), kind).toBe(true);
        expect(c.enabled(ctx({ kind, readOnly: true })), `${kind} ro`).toBe(false);
        expect(c.enabled(ctx({ kind, mode: 'run' })), `${kind} run`).toBe(false);
      }
    }
  });
  it('Chart Settings is delivered in both Design tabs (the views register its handler only with a chart selected)', () => {
    const cmd = all.filter((x) => x.id === 'chartSettings');
    expect(cmd.length).toBe(2);
    for (const c of cmd) { expect(c.planned).toBeUndefined(); expect(c.enabled(ctx({ kind: 'report' }))).toBe(true); expect(c.enabled(ctx({ mode: 'run' }))).toBe(false); }
  });
});

describe('command states of one tab from several views', () => {
  it('merge (a form\'s run view and the design behind it each register their own); each unregisters only its own', () => {
    setActiveCommandTab('t3');
    const a = registerCommandStates('t3', { viewLayout: { enabled: false } });
    const b = registerCommandStates('t3', { undo: { enabled: true } });
    expect([commandState('viewLayout')?.enabled, commandState('undo')?.enabled]).toEqual([false, true]);
    a();
    expect([commandState('viewLayout'), commandState('undo')?.enabled]).toEqual([undefined, true]);
    b();
    expect(commandState('undo')).toBeUndefined();
  });
});

describe('Quick Access Toolbar choices', () => {
  it('Save, Undo, Redo and delivered commands; each has its label', () => {
    const c = quickAccessChoices();
    for (const id of ['save', 'undo', 'redo', 'find']) expect(c.has(id), id).toBe(true);
    const at = (k: string) => k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], en);
    for (const [id, x] of c) expect(typeof at(x.labelKey), id).toBe('string');
  });
});

describe('Customize Ribbon (model)', () => {
  const base: RibbonContext = { hasBase: true, readOnly: false, mode: null, isNew: false, kind: null };
  afterEach(() => setRibbonCustom(NO_RIBBON_CUSTOM));
  it('hides, renames and reorders the main tabs; Home is never hidden', () => {
    setRibbonCustom({ ...NO_RIBBON_CUSTOM, hidden: ['home', 'help'], names: { create: 'Make' }, order: ['create', 'home'] });
    const tabs = visibleTabs(base);
    expect(tabs.map((t) => t.id)).toEqual(['create', 'home', 'externalData', 'databaseTools']);
    expect(tabs[0]!.label).toBe('Make');
  });
  it('builds custom tabs from delivered commands, menu ones included; an unknown one is left out', () => {
    setRibbonCustom({ ...NO_RIBBON_CUSTOM, tabs: [{ id: 'c1', label: 'Mine', groups: [
      { id: 'g1', label: 'Find', commands: ['find', 'moreRecords', 'nope'] }, { id: 'g2', label: 'Empty', commands: ['nope'] }] }] });
    const mine = visibleTabs(base).find((t) => t.id === ('c1' as RibbonTabId))!;
    expect(mine.label).toBe('Mine');
    expect(mine.groups.map((g) => [g.label, g.commands.map((c) => c.id)])).toEqual([['Find', ['find', 'moreRecords']]]);
    expect(visibleTabs({ ...base, ribbon: 'simplified' }).map((t) => t.id)).toEqual(['home']);   // the simplified ribbon is the base's own
  });
  it('custom groups inside built-in and contextual tabs, renamed built-in groups and tabs', () => {
    setRibbonCustom({ ...NO_RIBBON_CUSTOM, names: { formDesign: 'Mise en forme' }, groupNames: { 'create.tables': 'Mes tables' },
      groups: { create: [{ id: 'g1', label: 'Plus', commands: ['find'] }], formDesign: [{ id: 'g2', label: 'Extra', commands: ['find'] }] } });
    const tabs = customizedTabs();
    const create = tabs.find((t) => t.id === 'create')!;
    expect(create.groups.map((g) => g.label ?? g.labelKey).slice(-1)).toEqual(['Plus']);
    expect(create.groups.some((g) => g.label === 'Mes tables')).toBe(true);
    const fd = tabs.find((t) => t.id === 'formDesign')!;
    expect([fd.label, fd.groups.at(-1)!.label]).toEqual(['Mise en forme', 'Extra']);
    expect(toolTabsForOptions({ ...NO_RIBBON_CUSTOM, names: { formDesign: 'X' } }).find((t) => t.id === 'formDesign')!.label).toBe('X');
  });
});

describe('Format tab boxes', () => {
  it('a box command put in a custom group is a plain button with its menu; the built-in group keeps its boxes and rows', () => {
    const tabs = customizedTabs({ ...NO_RIBBON_CUSTOM, groups: { format: [{ id: 'mine', label: 'Mine', commands: ['font', 'objectList', 'bold'] }] } });
    const format = tabs.find((t) => t.id === 'format')!;
    const mine = format.groups.find((g) => g.id === 'mine')!;
    expect(mine.commands.map((c) => [c.id, c.box, !!c.popup])).toEqual([['font', undefined, true], ['objectList', undefined, true], ['bold', undefined, false]]);
    expect(format.groups.find((g) => g.id === 'font')!.commands.filter((c) => c.box).map((c) => c.id)).toEqual(['font', 'fontSize']);
    expect(format.groups.find((g) => g.id === 'font')!.rows).toBeDefined();
  });
  it('every row names commands of its group, each once', () => {
    for (const g of RIBBON.find((t) => t.id === 'format')!.groups.filter((x) => x.rows)) {
      const ids = g.rows!.flat().filter((x) => x !== '|');
      expect([...ids].sort()).toEqual(g.commands.map((c) => c.id as string).sort());
    }
  });
});
