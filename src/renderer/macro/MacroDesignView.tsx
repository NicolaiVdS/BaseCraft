// Macro en mode Création : les blocs (ActionBlock), l'enregistrement (validateMacro, puis api.objects.save, le nom demandé pour une
// nouvelle macro), la question à la fermeture d'une macro modifiée, les commandes du ruban Création de macro (Exécuter, Pas à pas,
// Réduire/développer, Catalogue d'actions, Afficher toutes les actions). Une macro incorporée (R16, tab.embedded) se lit dans sa session
// et s'enregistre dans le formulaire ou l'état ouvert, sans nom ni fichier ; ni Exécuter ni Pas à pas.
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DisplayContext } from '../../shared/expr/localize';
import { localeInfo } from '../../shared/locale-format';
import { dataMacroProblem, dataProblemText } from '../../shared/macro/data-macro';
import { sameName } from '../../shared/field-types';
import { emptyMacro, parseMacroDef, validateMacro, type MacroDef, type MacroItem } from '../../shared/macro/model';
import { convertedModuleName, convertMacro } from '../../shared/macro/to-python';
import type { ModuleExport } from '../../shared/python/bridge';
import { api } from '../bridge';
import { functionClashes, listFunctions } from '../python/function-index';
import { pythonHost } from '../python/python-host';
import type { DocViewProps } from '../shell/DocumentTabs';
import { useSaveGate } from '../shell/save-gate';
import { errorMessage, useErrorDialog, useModal } from '../shell/Modal';
import { nameErrorKey } from '../shell/nav-menu-items';
import { registerCommandStates, registerCommands, registerModeGuard } from '../shell/ribbon-model';
import { ActionCatalog } from './ActionCatalog';
import { askConvertOptions } from './ConvertMacrosDialog';
import { ItemList, type BlockCtx } from './ActionBlock';
import type { ObjectLists } from './ArgEditor';
import { dropEmbedded, embeddedSession } from './embedded';
import { initialEdit, itemAt, macroEdit, pathKey, type DataScope, type ItemPath } from './macro-edit';
import { copyBlocks, pasteBlocks } from './macro-clipboard';
import { MacroXmlError, MAX_PASTED_BLOCKS } from '../../shared/macro/macro-xml';
import { macroNamesWithSubs, runMacroByName } from './macro-shell';
import './macro.css';

const NO_LISTS: ObjectLists = { table: [], query: [], form: [], report: [], macro: [] };

/** Loads the definition (a new macro starts empty), then the designer. */
export function MacroDesignView(p: DocViewProps) {
  const { t } = useTranslation();
  const emb = p.tab.embedded;
  const [def, setDef] = useState<MacroDef | { error: string } | null>(() => (p.tab.isNew ? emptyMacro()
    : emb ? embeddedSession(emb)?.def ?? { error: t('macro.embedded.ownerGone') } : null));
  useEffect(() => (emb ? () => dropEmbedded(emb) : undefined), [emb]);   // its tab closed: the session goes
  useEffect(() => {
    if (p.tab.isNew || emb) return;
    let current = true;
    api.objects.get('macro', p.tab.name).then((r) => { if (current) setDef(parseMacroDef(r.definition)); }).catch((e) => {
      if (!current) return;
      if (e instanceof Error && e.message === 'bc:invalidDefinition') { setDef({ error: t('dialog.error.corruptObject') }); return; }
      const m = errorMessage(e);
      setDef({ error: t(m.key, m.params) });
    });
    return () => { current = false; };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps -- read once: a save renames the tab, it does not reload
  if (def && 'error' in def) return <div className="doc-empty muted" role="alert" data-testid="macro-load-error">{def.error}</div>;
  return def ? <MacroEditor {...p} def={def} /> : <div className="macro-design" />;
}

function MacroEditor({ tab, readOnly, dispatch, def }: DocViewProps & { def: MacroDef }) {
  const { t, i18n } = useTranslation();
  const modal = useModal();
  const showError = useErrorDialog();
  // the Action Catalog is shown for a new macro, as Access
  const [state, send] = useReducer(macroEdit, def, (d) => ({ ...initialEdit(d, tab.embedded ? embeddedSession(tab.embedded)?.data ?? null : null), catalog: !!tab.isNew }));
  const [singleStep, setSingleStep] = useState(false);   // Single Step: the next Run asks before each action
  const [region, setRegion] = useState<string | null>(null);
  const [lists, setLists] = useState<ObjectLists>(NO_LISTS);
  const root = useRef<HTMLDivElement>(null);
  const savedDef = useRef<unknown>(null);   // the macro last saved: still shown, nothing to save (before the render says so)

  useEffect(() => { void api.app.getSettings().then((s) => setRegion(s.region), () => setRegion('en-US')); }, []);
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const display = useMemo<DisplayContext>(() => ({ lang, region: localeInfo(region ?? 'en-US') }), [lang, region]);

  // the objects the name arguments offer (free text stays allowed: an object created later)
  useEffect(() => {
    let current = true;
    Promise.all([api.tables.list(), api.objects.list(), macroNamesWithSubs()]).then(([ts, os, macros]) => {
      if (!current) return;
      const of = (k: string) => os.filter((o) => o.kind === k).map((o) => o.name);
      setLists({ table: ts.map((x) => x.name), query: of('query'), form: of('form'), report: of('report'), macro: macros });
    }, () => { /* a base closed meanwhile: empty lists */ });
    return () => { current = false; };
  }, [tab.reloadToken]);

  const live = useRef({ state, readOnly, tab, singleStep });
  live.current = { state, readOnly, tab, singleStep };

  useEffect(() => { dispatch({ type: 'setDirty', id: tab.id, dirty: state.dirty }); }, [state.dirty, tab.id, dispatch]);
  useEffect(() => () => { void dispatch({ type: 'setDirty', id: tab.id, dirty: false }); }, [tab.id, dispatch]);

  /** A field being typed is committed when it loses the focus: it reaches the definition before the save. */
  const flush = async () => {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement) || !root.current?.contains(el)) return;
    el.blur();
    await new Promise((r) => setTimeout(r));
  };
  const message = (messageKey: string, params?: object) => modal.confirm({ titleKey: 'dialog.errorTitle', messageKey, params, buttons: ['ok'] });
  const askName = (initial: string) => modal.prompt({ titleKey: 'designer.saveAsTitle', labelKey: 'macro.nameLabel', initial,
    validate: (v) => { const k = nameErrorKey(v); return k && t(k); } });

  /** The name saved under, or null (nothing saved). */
  const saveNow = async (): Promise<string | null> => {
    if (live.current.readOnly) { await message('dialog.op.readOnly'); return null; }
    try {
      await flush();
      const data = live.current.state.data;   // a data macro (T2): its own checks (actions allowed for the event, no Python)
      const issues = validateMacro(live.current.state.def, { data: !!data });
      const dataIssue = data && issues.length === 0 ? dataMacroProblem(live.current.state.def, data === 'named' ? undefined : data) : null;
      if (issues.length || dataIssue) {
        await message('macro.issues', { list: dataIssue ? dataProblemText(dataIssue, t) : issues.map((x) => t(`macro.issue.${x.code}`, { path: x.path })).join('\n') });
        return null;
      }
      const doc = live.current.tab;
      if (doc.embedded) {   // into its design (R16): the design becomes dirty, nothing is written to the file
        const session = embeddedSession(doc.embedded);
        const written = live.current.state.def;
        if (!(await session?.save(written))) { await message('macro.embedded.ownerGone'); return null; }
        savedDef.current = written;
        send({ type: 'saved', def: written });
        return doc.name;
      }
      let name = doc.isNew ? await askName(doc.name) : doc.name;
      for (;;) {
        if (name === null) return null;
        const def = live.current.state.def;
        const r = await api.objects.save('macro', name, def, doc.isNew ? null : doc.name);
        if (r.ok) {
          savedDef.current = def;
          send({ type: 'saved', def });
          dispatch(doc.isNew ? { type: 'objectSaved', kind: 'macro', name, tabId: doc.id } : { type: 'objectSaved', kind: 'macro', name });
          return name;
        }
        await message(`dialog.op.${r.reason}`);
        if (!doc.isNew || (r.reason !== 'nameExists' && r.reason !== 'nameInvalid')) return null;
        name = await askName(name);
      }
    } catch (e) {
      await showError(e);   // bc:invalidArgument past 8 M characters: the designer stays modified
      return null;
    }
  };
  /** One save at a time; leaving waits for the one under way (Access's save is over before the next action). */
  const { busy, save, settled } = useSaveGate(saveNow, null);

  /** Before the view goes: Yes saves, No drops the changes, Cancel keeps the macro open. */
  const leave = async (): Promise<boolean> => {
    await settled();   // closed or switched while Ctrl+S is saving: once saved (Access)
    await flush();
    const { state: s, tab: doc } = live.current;
    if (!s.dirty || s.def === savedDef.current) return true;
    const r = await modal.confirm({ titleKey: 'macro.saveFirstTitle', messageKey: 'macro.saveFirst', params: { name: doc.name }, buttons: ['yes', 'no', 'cancel'] });
    return r === 'no' || (r === 'yes' && (await save()) !== null);
  };

  /** Run: the definition as it stands in the designer, unsaved (nothing is saved, the macro stays modified); stepped while Single Step is on. */
  const run = async () => {
    if (busy.current) return;
    await flush();
    const { state: s, tab: doc } = live.current;
    try { await runMacroByName(doc.name, { singleStep: live.current.singleStep, ...(s.dirty || doc.isNew ? { unsaved: s.def } : {}) }); } catch (e) { await showError(e); }
  };

  /** Convert Macros to Python (D4): the saved macro becomes the module "Converted_Macro_<name>"; the macro is not touched, nothing is opened. */
  const convert = async () => {
    if (busy.current) return;
    await flush();
    const { state: s, tab: doc } = live.current;
    if (live.current.readOnly) { await message('dialog.op.readOnly'); return; }
    let name: string | null = doc.name;
    if (s.dirty || doc.isNew) {
      const r = await modal.confirm({ titleKey: 'macro.saveFirstTitle', messageKey: 'macro.convert.saveFirst', buttons: ['yes', 'no'] });
      name = r === 'yes' ? await save() : null;
    }
    if (name === null) return;
    const options = await askConvertOptions(modal);
    if (!options) return;
    try {
      const [mods, fns] = await Promise.all([api.objects.list('module'), listFunctions()]);
      const out = convertMacro(name, live.current.state.def, options, { moduleOf: (f) => { const x = fns.find((y) => sameName(y.fn, f)); return x ? { module: x.module, fn: x.fn } : null } });
      const module = convertedModuleName(name, mods.map((m) => m.name));
      let exports: ModuleExport[] = [], engineDown = false;
      try { exports = (await pythonHost().exports(out.source)).exports; } catch { engineDown = true; }   // as the module editor: saved anyway
      const r = await api.objects.save('module', module, { formatVersion: '1.0', source: out.source, exports }, null);
      if (!r.ok) { await message(`dialog.op.${r.reason}`); return; }
      dispatch({ type: 'objectSaved', kind: 'module', name: module });
      if (!engineDown && pythonHost().state() !== 'off') await pythonHost().reset();
      const clashes = await functionClashes(module, exports).catch(() => []);
      await modal.confirm({ titleKey: 'macro.convert.title', messageKey: 'macro.convert.done', params: { macro: name, module }, buttons: ['ok'] });
      if (engineDown) await message('module.exportsUnavailable');
      if (out.notes.length) await modal.confirm({ titleKey: 'macro.convert.title', messageKey: 'macro.convert.todo', params: { count: out.notes.length }, buttons: ['ok'] });
      for (const x of clashes) await message(x.other === null ? 'module.functionBuiltin' : 'module.functionClash', { name: x.fn, fn: x.fn, other: x.other });
    } catch (e) { await showError(e); }
  };

  const cmds = useRef({ save, leave, run, convert });
  cmds.current = { save, leave, run, convert };
  useEffect(() => {
    const collapse = (on: boolean) => { const sel = live.current.state.selected; if (sel) send({ type: 'collapse', path: sel, on }); };
    const off = registerCommands(tab.id, {
      save: async () => { await cmds.current.save(); },
      ...(tab.embedded ? {} : { macroRun: () => cmds.current.run(), singleStep: () => setSingleStep((v) => !v), convertMacros: () => cmds.current.convert() }),
      expandActions: () => collapse(false), collapseActions: () => collapse(true),
      expandAll: () => send({ type: 'collapseAll', on: false }), collapseAll: () => send({ type: 'collapseAll', on: true }),
      actionCatalog: () => send({ type: 'toggleCatalog' }), showAllActions: () => send({ type: 'toggleShowAll' }),
    });
    const offGuard = registerModeGuard(tab.id, () => cmds.current.leave());
    return () => { off(); offGuard(); };
  }, [tab.id]);

  // pressed: Single Step, the catalogue shown, unsafe actions listed; Expand / Collapse Actions need a selected block
  const hasSelection = state.selected !== null;
  useEffect(() => registerCommandStates(tab.id, {
    singleStep: { active: singleStep }, actionCatalog: { active: state.catalog }, showAllActions: { active: state.showAll },
    expandActions: { enabled: hasSelection }, collapseActions: { enabled: hasSelection },
  }), [tab.id, singleStep, state.catalog, state.showAll, hasSelection]);

  // the selected block keeps the focus when Ctrl+Up / Ctrl+Down moves it
  useEffect(() => {
    if (!state.selected || !(document.activeElement as HTMLElement | null)?.classList.contains('macro-block')) return;
    root.current?.querySelector<HTMLElement>(`[data-testid="macro-item-${pathKey(state.selected)}"]`)?.focus();
  }, [state.selected]);

  /** Ctrl+Z / Ctrl+Y from the action catalog (beside the blocks): an action added there is undone from there too. */
  const onCatalogKeyDown = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (live.current.readOnly || el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement || el instanceof HTMLSelectElement || root.current?.contains(el)) return;
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey, key = e.key.toLowerCase();
    if (mod && !e.shiftKey && key === 'z') { e.preventDefault(); send({ type: 'undo' }); }
    else if (mod && ((!e.shiftKey && key === 'y') || (e.shiftKey && key === 'z'))) { e.preventDefault(); send({ type: 'redo' }); }
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const { state: s, readOnly: ro } = live.current;
    const el = e.target as HTMLElement;
    // not from a field: the blocks are keyed by index, so a field's pending text would follow the index, not its moved item
    if (ro || el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement || el instanceof HTMLSelectElement) return;
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey, key = e.key.toLowerCase();
    if (mod && !e.shiftKey && key === 'z') { e.preventDefault(); send({ type: 'undo' }); return; }
    if (mod && ((!e.shiftKey && key === 'y') || (e.shiftKey && key === 'z'))) { e.preventDefault(); send({ type: 'redo' }); return; }
    if (mod && !e.shiftKey && key === 'v') {   // Access's XML text on the clipboard: after the selected block, else at the end of the body
      e.preventDefault();
      void pasteBlocks(!!live.current.state.data).then((items) => {
        if (!items) return;
        const now = live.current.state, body = now.def.items.findIndex((x) => x.k === 'submacro');
        send({ type: 'paste', at: now.selected ?? [(body < 0 ? now.def.items.length : body) - 1], items });
      }, (err: unknown) => { if (err instanceof MacroXmlError) void message(`macro.paste.${err.code}`, { max: MAX_PASTED_BLOCKS }); });   // too many blocks, a bad character reference: said, nothing pasted
      return;
    }
    if (!s.selected) return;
    const picked = itemAt(s.def.items, s.selected);
    if (mod && !e.shiftKey && (key === 'c' || key === 'x') && picked) {
      e.preventDefault();
      void copyBlocks([picked], !!live.current.state.data);
      if (key === 'x') send({ type: 'remove', path: s.selected });
    } else if (e.key === 'Delete' && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      send({ type: 'remove', path: s.selected });
    } else if (e.ctrlKey && !e.altKey && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      send({ type: 'move', path: s.selected, dir: e.key === 'ArrowUp' ? -1 : 1 });
    } else if (!e.ctrlKey && !e.altKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && picked && picked.k !== 'comment') {
      e.preventDefault();   // as the plus and minus of Access's designer: collapse, expand
      send({ type: 'collapse', path: s.selected, on: e.key === 'ArrowLeft' });
    }
  };

  // a data macro: the fields of its table and of the tables of its blocks, for the expression builder (qualified, with [Old] and the aliases)
  const dataTable = state.data && tab.embedded ? embeddedSession(tab.embedded)?.owner.replace(/^data:/, '') : undefined;
  const [fieldsOf, setFieldsOf] = useState<Record<string, string[]>>({});
  const wanted = useMemo(() => (dataTable ? [...new Set([dataTable, ...blockTables(state.def.items)])] : []), [dataTable, state.def]);
  useEffect(() => {
    for (const n of wanted) {
      if (fieldsOf[n.toLowerCase()]) continue;
      void api.tables.design(n).then((d) => setFieldsOf((f) => ({ ...f, [n.toLowerCase()]: d.fields.map((x) => x.name) })), () => { /* a source that is a query, or gone: no names offered */ });
    }
  }, [wanted]);   // eslint-disable-line react-hooks/exhaustive-deps -- fieldsOf only grows
  const fieldsAt = useMemo(() => (dataTable ? (path: ItemPath, own?: boolean) => scopeNames(state.def.items, path, own === true, dataTable, state.data, fieldsOf) : undefined), [dataTable, state.def, state.data, fieldsOf]);
  const [named, setNamed] = useState<{ name: string; params: string[] }[]>([]);
  useEffect(() => {
    if (!dataTable) return;
    void api.tables.dataMacros(dataTable).then((dm) => setNamed(Object.entries(dm.named ?? {}).map(([n, d]) => ({ name: `${dataTable}.${n}`, params: (d as { params?: { name: string }[] }).params?.map((p) => p.name) ?? [] }))), () => { /* none */ });
  }, [dataTable, tab.reloadToken]);
  const ctx = useMemo<BlockCtx>(() => ({ display, readOnly, send, lists, state, ...(state.data ? { data: true } : {}), ...(fieldsAt && { fieldsAt }), ...(named.length && { namedMacros: named }) }), [display, readOnly, lists, state, fieldsAt, named]);
  if (region === null) return <div className="macro-design" ref={root} />;
  return (
    <div className="macro-designer" onKeyDown={onCatalogKeyDown}>
      <div className="macro-design" ref={root} data-testid="macro-design" onKeyDown={onKeyDown} onClick={() => send({ type: 'select', path: null })}>
        <ItemList items={state.def.items} lp={[]} ctx={ctx} />
      </div>
      {state.catalog && <ActionCatalog state={state} send={send} readOnly={readOnly} />}
    </div>
  );
}

/** The tables a data macro's blocks name. */
function blockTables(items: MacroItem[]): string[] {
  return items.flatMap((it): string[] => it.k === 'action' ? [...(it.args.TableName ? [it.args.TableName.replace(/^\[(.*)\]$/, '$1')] : []), ...blockTables(it.items ?? [])]
    : it.k === 'if' ? [...it.branches.flatMap((b) => blockTables(b.items)), ...blockTables(it.else ?? [])] : it.k === 'group' ? blockTables(it.items) : []);
}
const DATA_FRAMES = new Set(['LookUpRecord', 'ForEachRecord', 'CreateRecord']);
/** The names an expression at `path` may read: its own record's fields bare, `[Table].[Field]` and `[Old].[Field]` of the record being written, and `[Alias].[Field]` of every block around it. */
export function scopeNames(items: MacroItem[], path: ItemPath, own: boolean, table: string, event: DataScope, fields: Record<string, string[]>): string[] {
  const frames: { alias: string; table: string }[] = [];
  let list = items;
  for (let i = 0; i < path.length - 1; i++) {
    const it = list[path[i]!];
    if (!it) break;
    if (it.k === 'if') { const b = path[i + 1]!; list = (b === -1 ? it.else : it.branches[b]?.items) ?? []; i++; }
    else if (it.k === 'group' || it.k === 'submacro') list = it.items;
    else if (it.k === 'action' && it.items) { if (DATA_FRAMES.has(it.action)) { const tn = (it.args.TableName ?? '').replace(/^\[(.*)\]$/, '$1'); frames.push({ alias: it.args.Alias || tn, table: tn }); } list = it.items; }
    else break;
  }
  const item = path.length ? list[path[path.length - 1]!] : undefined;
  const mine = own && item?.k === 'action' ? (item.args.TableName ?? '').replace(/^\[(.*)\]$/, '$1') : '';
  const of = (n: string): string[] => fields[n.toLowerCase()] ?? [];
  const out: string[] = [];
  if (mine) out.push(...of(mine));
  else if (frames.length) out.push(...of(frames[frames.length - 1]!.table));
  else out.push(...of(table));
  out.push(...of(table).map((f) => `${table}.${f}`));
  if (event && event !== 'named') out.push(...of(table).map((f) => `Old.${f}`));
  for (const f of frames) out.push(...of(f.table).map((x) => `${f.alias}.${x}`));
  return [...new Set(out)];
}
