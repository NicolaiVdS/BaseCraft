// Module editor (D1): CodeMirror over the Python source. Save asks the engine for the module's exports (parsing only), stores
// { source, exports }, then resets the user modules. A syntax error still saves (no exports); a bar and a red line show it.
import { acceptCompletion, closeCompletion, completionStatus, type CompletionContext } from '@codemirror/autocomplete';
import { python } from '@codemirror/lang-python';
import { indentUnit, syntaxTree } from '@codemirror/language';
import { Prec, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, keymap } from '@codemirror/view';
import { basicSetup, EditorView } from 'codemirror';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isModuleName, moduleDefForSave, parseModuleDef, type ModuleDef } from '../../shared/python/module-def';
import { flattenControls } from '../../shared/design/model';
import type { ModuleExport } from '../../shared/python/bridge';
import { isCommentedVba } from '../../shared/vba/commented';
import { api } from '../bridge';
import { parseFormDoc } from '../form/form-def';
import type { DocViewProps } from '../shell/DocumentTabs';
import { useSaveGate } from '../shell/save-gate';
import { errorMessage, useErrorDialog, useModal } from '../shell/Modal';
import { registerCommands, registerCommandStates, registerModeGuard } from '../shell/ribbon-model';
import { convertCommentedModule } from './convert-vba-run';
import { basecraftCompletions, typedWordOk, type CompletionCatalog } from './completions';
import { functionClashes } from './function-index';
import { ModuleFindBody } from './ModuleFindDialog';
import { procedureAt, procedures, type Procedure } from './module-search';
import { pythonErrorText, showPythonError } from './PythonErrorDialog';
import { PythonError, pythonHost } from './python-host';
import { moduleSavedByUser } from '../designer/code-module';
import './module-editor.css';

type SyntaxError = { line: number; col: number; message: string; text?: string };   // text: a runtime error, already worded (R10)
const setErrorLine = StateEffect.define<number | null>();
/** The red line marker. */
const errorLine = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) if (e.is(setErrorLine)) {
      if (e.value === null || e.value < 1 || e.value > tr.state.doc.lines) return Decoration.none;
      const from = tr.state.doc.line(e.value).from;
      const b = new RangeSetBuilder<Decoration>();
      b.add(from, from, Decoration.line({ class: 'cm-bc-error-line' }));
      return b.finish();
    }
    return tr.docChanged ? deco.map(tr.changes) : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const listMode = { explicit: false, moved: false }   // D2: how the open list was started / used (reset when it closes)
const JEDI_TIMEOUT_MS = 5000   // the first call starts Python and loads Jedi
const JEDI_TYPES: Record<string, string> = { function: 'function', class: 'class', module: 'namespace', keyword: 'keyword', property: 'property', instance: 'variable', statement: 'variable', param: 'variable' };
/** Jedi in the Python worker: asynchronous, dropped when the user types on (CodeMirror aborts the context) or after the timeout. */
async function jediCompletions(ctx: CompletionContext) {
  const word = ctx.matchBefore(/\w*/);
  if (!word) return null;
  const dotted = ctx.state.doc.sliceString(Math.max(0, word.from - 1), word.from) === '.';
  if (!ctx.explicit && !dotted) {
    const l = ctx.state.doc.lineAt(ctx.pos);
    // typing alone never starts Python (Jedi's load would queue ahead of a save); once it runs, the list follows the typing
    if (pythonHost().state() !== 'idle' || !typedWordOk(l.text.slice(0, ctx.pos - l.from)) || /String|Comment/.test(syntaxTree(ctx.state).resolveInner(ctx.pos, -1).name)) return null;
    await new Promise((res) => setTimeout(res, 150));   // debounce: a fast typist gets no list
    if (ctx.aborted) return null;
  }
  const line = ctx.state.doc.lineAt(ctx.pos);
  const never = new Promise<null>((res) => { ctx.addEventListener('abort', () => res(null)); setTimeout(() => res(null), JEDI_TIMEOUT_MS); });
  try {
    const r = await Promise.race([pythonHost().complete(ctx.state.doc.toString(), line.number, ctx.pos - line.from), never]);
    if (!r || ctx.aborted) return null;
    return { from: ctx.pos - r.prefix, validFor: /^\w*$/, options: r.items.map((i) => ({ label: i.label, type: JEDI_TYPES[i.type] ?? 'text', detail: i.detail === i.label ? undefined : i.detail })) };
  } catch { return null; }   // engine off, restarted or Jedi failed: no list
}

/** R7: object names read once at mount; a form's control names the first time the form is dotted into (cached). */
function completionSource() {
  const cat: CompletionCatalog = { forms: [], reports: [], tables: [], queries: [], macros: [], controls: () => [], fields: () => [] };
  const controls = new Map<string, string[]>();
  cat.controls = (f) => controls.get(f.toLowerCase()) ?? [];
  const names = (k: 'form' | 'report' | 'query' | 'macro') => api.objects.list(k).then((l) => l.map((o) => o.name));
  const ready = Promise.all([names('form'), names('report'), names('query'), names('macro'), api.tables.list()]).then(([forms, reports, queries, macros, tables]) => {
    Object.assign(cat, { forms, reports, queries, macros, tables: tables.map((x) => x.name) });
  }).catch(() => {});
  return async (ctx: CompletionContext) => {
    const line = ctx.state.doc.lineAt(ctx.pos), before = line.text.slice(0, ctx.pos - line.from);
    const m = before.match(/\bforms(?:\[["']([^"']+)["']\]|\.([A-Za-z_]\w*))\.\w*$/);
    await ready;
    const form = m && cat.forms.find((f) => f.toLowerCase() === (m[1] ?? m[2]).toLowerCase());
    if (form && !controls.has(form.toLowerCase())) {
      try { controls.set(form.toLowerCase(), flattenControls(parseFormDoc((await api.objects.get('form', form)).definition).doc.sections.flatMap((x) => x.controls)).map((c) => c.name)); } catch { controls.set(form.toLowerCase(), []); }
    }
    const r = basecraftCompletions(before, cat);
    if (r) { return { from: line.from + r.from, options: r.options, validFor: /^\w*$/ }; }
    return jediCompletions(ctx);
  };
}

/** Loads the definition (a new module starts empty), then the editor. */
export function ModuleEditorView(p: DocViewProps) {
  const { t } = useTranslation();
  const [source, setSource] = useState<{ source: string; vba?: ModuleDef['vba'] } | { error: string } | null>(p.tab.isNew ? { source: '' } : null);
  useEffect(() => {
    if (p.tab.isNew) return;
    let current = true;
    api.objects.get('module', p.tab.name).then((r) => { if (current) { const d = parseModuleDef(r.definition); setSource({ source: d.source, vba: d.vba }) }; }).catch((e) => {
      if (!current) return;
      const m = errorMessage(e);
      setSource({ error: e instanceof Error && e.message === 'bc:badModule' ? t('dialog.error.corruptObject') : t(m.key, m.params) });
    });
    return () => { current = false; };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps -- read once: a save renames the tab, it does not reload
  if (source && 'error' in source) return <div className="doc-empty muted" role="alert" data-testid="module-load-error">{source.error}</div>;
  return source === null ? <div className="module-editor" /> : <ModuleEditor {...p} initial={source.source} vba={source.vba} />;
}

function ModuleEditor({ tab, tabs, readOnly, dispatch, initial, vba }: DocViewProps & { initial: string; vba?: ModuleDef['vba'] }) {
  const { t } = useTranslation();
  const modal = useModal();
  const showError = useErrorDialog();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const dirty = useRef(false);
  const [error, setError] = useState<SyntaxError | null>(null);
  const vbaRef = useRef(vba);   // the original VBA kept in the module: Convert VBA to Python replaces it
  const [commented, setCommented] = useState(() => isCommentedVba(initial) !== null);   // the text is the untouched imported VBA
  const [warnings, setWarnings] = useState<string[]>([]);   // R12: after a save, exports named like another module's or a built-in's
  const live = useRef<{ tab: typeof tab; readOnly: boolean; run?: () => Promise<void> }>({ tab, readOnly });
  live.current = { ...live.current, tab, readOnly };
  const [running, setRunning] = useState(false);
  const [procs, setProcs] = useState<Procedure[]>([]);
  const [here, setHere] = useState('');

  const markDirty = (v: boolean) => { dirty.current = v; void dispatch({ type: 'setDirty', id: live.current.tab.id, dirty: v }); };

  useEffect(() => {
    const py = python();
    const ev = new EditorView({
      doc: initial, parent: host.current!,
      extensions: [// before basicSetup: same precedence, the first binding wins (Enter must see the list before it accepts)
      Prec.highest(keymap.of([
        { key: 'Tab', run: acceptCompletion },
        { key: 'F5', run: () => { void live.current.run?.(); return true; } },   // Run, as the VBA editor's
        { key: 'Ctrl-Space', run: () => { listMode.explicit = true; return false; } },
        { key: 'ArrowDown', run: () => { listMode.moved = true; return false; } }, { key: 'ArrowUp', run: () => { listMode.moved = true; return false; } },
        // D2: a list opened by typing a word (not after a dot or a quote, not Ctrl+Space) leaves Enter to the new line until an arrow key moves into it
        { key: 'Enter', run: (v) => {
          const pos = v.state.selection.main.head, from = v.state.wordAt(pos)?.from ?? pos;
          if (completionStatus(v.state) !== null && !listMode.explicit && !listMode.moved && !/[.["']/.test(v.state.doc.sliceString(Math.max(0, from - 1), from))) closeCompletion(v);
          return false;
        } }])),
      basicSetup, py, py.language.data.of({ autocomplete: completionSource() }), indentUnit.of('    '), errorLine, EditorView.editable.of(!readOnly),
        EditorView.updateListener.of((u) => {
          if (u.docChanged || u.selectionSet || u.transactions.length === 0) {   // the list of procedures above the editor, and the one the caret is in
            const text = u.state.doc.toString();
            setProcs((old) => { const next = procedures(text); return JSON.stringify(next) === JSON.stringify(old) ? old : next; });
            setHere(procedureAt(text, u.state.selection.main.head)?.name ?? '');
          }
        }),
        EditorView.updateListener.of((u) => { if (u.docChanged) { markDirty(true); setCommented(isCommentedVba(u.state.doc.toString()) !== null); } if (completionStatus(u.state) === null) listMode.explicit = listMode.moved = false; }),
        // CodeMirror closes the list on blur only once it is shown: a list still being computed (the catalog is read from the base)
        // opened afterwards, over a dialog (the save's name), and took its clicks. Out of focus, no list.
        EditorView.updateListener.of((u) => { if (!u.view.hasFocus && completionStatus(u.state) !== null) setTimeout(() => closeCompletion(u.view)); })],
    });
    view.current = ev;
    setProcs(procedures(initial));
    return () => { ev.destroy(); void dispatch({ type: 'setDirty', id: live.current.tab.id, dirty: false }); };
  }, [tab.id]);   // eslint-disable-line react-hooks/exhaustive-deps -- one editor per tab

  // R10: « Débogage » opens the module with a line (and the error text): cursor there, scrolled into view, red marker and bar
  useEffect(() => {
    const line = tab.openArgs?.line, ev = view.current;
    if (!ev || !line || line < 1 || line > ev.state.doc.lines) return;
    const pos = ev.state.doc.line(line).from;
    ev.dispatch({ selection: { anchor: pos }, effects: [EditorView.scrollIntoView(pos, { y: 'center' }), setErrorLine.of(line)] });
    ev.focus();
    setError(tab.openArgs?.message ? { line, col: 0, message: '', text: tab.openArgs.message } : null);
  }, [tab.openArgs]);

  const message = (messageKey: string) => modal.confirm({ titleKey: 'dialog.errorTitle', messageKey, buttons: ['ok'] });
  const askName = (initialName: string) => modal.prompt({ titleKey: 'designer.saveAsTitle', labelKey: 'module.nameLabel', initial: initialName,
    validate: (v) => (isModuleName(v) ? null : t('module.badName')) });

  /** The name saved under, or null (nothing saved). `exports`: already known (the converter's), Python is not asked. */
  const saveNow = async (exports?: ModuleExport[]): Promise<string | null> => {
    if (live.current.readOnly) { await message('dialog.op.readOnly'); return null; }
    try {
      const doc = live.current.tab;
      const source = view.current!.state.doc.toString();
      let name = doc.isNew ? await askName(doc.name) : doc.name;
      if (name === null) return null;
      // The first call starts Python. If the engine fails, the code is saved anyway (exports are recomputed at the next save).
      let parsed: Awaited<ReturnType<ReturnType<typeof pythonHost>['exports']>> = { exports: [], error: null };
      let engineDown = false;
      if (exports) parsed = { exports, error: null };
      else try { parsed = await pythonHost().exports(source); } catch { engineDown = true; }
      for (;;) {
        const r = await api.objects.save('module', name, moduleDefForSave({ vba: vbaRef.current }, source, parsed.exports), doc.isNew ? null : doc.name);
        if (r.ok) {
          void moduleSavedByUser(name);
          if (!engineDown && pythonHost().state() !== 'off') await pythonHost().reset();   // R7: a saved module resets every user module
          setError(parsed.error);
          functionClashes(name, parsed.exports).then((c) => setWarnings(c.map((x) => (x.other === null ? t('module.functionBuiltin', { name: x.fn }) : t('module.functionClash', { name: x.fn, fn: x.fn, other: x.other })))),
            () => setWarnings([]));
          view.current!.dispatch({ effects: setErrorLine.of(parsed.error?.line ?? null) });
          if (view.current!.state.doc.toString() === source) markDirty(false);   // typed during the awaits: stay dirty
          dispatch(doc.isNew ? { type: 'objectSaved', kind: 'module', name, tabId: doc.id } : { type: 'objectSaved', kind: 'module', name });
          if (engineDown) await message('module.exportsUnavailable');
          return name;
        }
        await message(r.reason === 'badModuleName' ? 'module.badName' : `dialog.op.${r.reason}`);
        if (!doc.isNew || (r.reason !== 'nameExists' && r.reason !== 'nameInvalid' && r.reason !== 'badModuleName')) return null;
        name = await askName(name);
        if (name === null) return null;
      }
    } catch (e) {
      await showError(e);
      return null;
    }
  };
  /** One save at a time; leaving waits for the one under way (Access's save is over before the next action). */
  const { busy, save, settled } = useSaveGate(saveNow, null);

  /** Before the view goes: Yes saves, No drops the changes, Cancel keeps the module open. */
  const leave = async (): Promise<boolean> => {
    await settled();   // closed or switched while Ctrl+S is saving: once saved (Access)
    if (!dirty.current) return true;
    const r = await modal.confirm({ titleKey: 'module.saveFirstTitle', messageKey: 'module.saveFirst', params: { name: live.current.tab.name }, buttons: ['yes', 'no', 'cancel'] });
    return r === 'no' || (r === 'yes' && (await save()) !== null);
  };

  /** Convert VBA to Python: the result goes into the editor as one edit (Ctrl+Z undoes it) and is saved with the converter's exports. */
  const convert = async () => {
    const doc = live.current.tab;
    if (doc.isNew || live.current.readOnly || !view.current) return;
    try {
      const r = await convertCommentedModule(doc.name, modal, { source: view.current.state.doc.toString(), current: () => view.current?.state.doc.toString() ?? '', apply: async (r) => {
        const ev = view.current!;
        vbaRef.current = r.vba;
        ev.dispatch({ changes: { from: 0, to: ev.state.doc.length, insert: r.source }, userEvent: 'input' });
        if (busy.current) await busy.current.catch(() => {});   // a save under way finishes first: the converted text is then saved, not skipped
        await save(r.exports);
      } });
      if (r === 'notCommented' || r === 'changed') await message(`module.convertVba.${r}`);
    } catch (e) { await showError(e); }
  };

  const goTo = (line: number) => {
    const ev = view.current;
    if (!ev || line < 1 || line > ev.state.doc.lines) return;
    const pos = ev.state.doc.line(line).from;
    ev.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
    ev.focus();
  };
  const openAt = (module: string, line: number, message?: string) => { void dispatch({ type: 'open', kind: 'module', name: module, mode: 'design', args: { line, message } }); };
  const where = (e: PythonError) => (e.info.module !== null && e.info.line !== null ? { module: e.info.module, line: e.info.line } : null);

  /** An error of a run: in this module, at its line with the values of the simple variables; elsewhere, the usual box with Debug. */
  const showRunError = async (e: unknown, name: string) => {
    if (e instanceof PythonError) {
      const at = where(e);
      if (at && at.module === name) {
        const vars = Object.entries(e.info.locals ?? {}).map(([k, v]) => `${k} = ${v}`).join(', ');
        const text = pythonErrorText(e.info) + (vars ? ` (${t('module.variables', { vars })})` : '');
        setError({ line: at.line, col: 0, message: '', text });
        view.current?.dispatch({ effects: setErrorLine.of(at.line) });
        goTo(at.line);
        return;
      }
      await showPythonError(modal, e, { debug: true, open: openAt });
      return;
    }
    await showError(e);
  };

  /** Run (F5): the procedure the caret is in when it needs no argument, else the list of the module's procedures that need none (Access's list of macros). The module is saved first: what runs is what is saved. */
  const run = async () => {
    const ev = view.current;
    if (!ev || running) return;
    const name = await save();
    if (name === null) return;
    const source = ev.state.doc.toString();
    const parsed = await pythonHost().exports(source).catch((e) => { void showError(e); return null; });
    if (!parsed) return;
    if (parsed.error) { setError(parsed.error); ev.dispatch({ effects: setErrorLine.of(parsed.error.line) }); goTo(parsed.error.line); return; }
    const runnable = parsed.exports.filter((x) => (x.required ?? x.params.length) === 0);
    const cur = procedureAt(source, ev.state.selection.main.head)?.name;
    let fn = runnable.find((x) => x.name === cur)?.name;
    if (!fn) {
      if (!runnable.length) { await message('module.runNone'); return; }
      fn = await modal.custom<string>((close) => (
        <div data-testid="module-run-list">
          <p>{t('module.runPick')}</p>
          <ul>{runnable.map((x) => <li key={x.name}><button type="button" className="btn-link" data-testid={`module-run-${x.name}`} onClick={() => close(x.name)}>{x.name}</button></li>)}</ul>
          <div className="modal-buttons"><button type="button" className="btn" onClick={() => close(null)}>{t('dialog.button.cancel')}</button></div>
        </div>), { titleKey: 'module.runTitle' }) ?? undefined;
      if (!fn) return;
    }
    setRunning(true);
    ev.dispatch({ effects: setErrorLine.of(null) });
    setError(null);
    try {
      const r = await pythonHost().call(name, fn, []);
      pythonHost().note(r === null || r === undefined ? t('module.runEnded', { name: fn }) : t('module.runReturned', { name: fn, value: JSON.stringify(r) }));
    } catch (e) { await showRunError(e, name); } finally { setRunning(false); }
  };
  live.current.run = run;
  const stop = () => pythonHost().interrupt();

  /** Compile (Debug > Compile): the syntax of every module, the open one as it is typed; the errors, each with its module and line. */
  const compile = async () => {
    try {
      const names = (await api.objects.list('module')).map((o) => o.name);
      const found: { module: string; line: number; message: string }[] = [];
      for (const n of names) {
        const source = n.toLowerCase() === live.current.tab.name.toLowerCase() && view.current ? view.current.state.doc.toString() : parseModuleDef((await api.objects.get('module', n)).definition).source;
        const r = await pythonHost().exports(source);
        if (r.error) found.push({ module: n, line: r.error.line, message: r.error.message });
      }
      if (!found.length) { await modal.confirm({ titleKey: 'module.compileTitle', messageKey: 'module.compileOk', params: { count: names.length }, buttons: ['ok'] }); return; }
      const go = await modal.custom<true>((close) => (
        <div data-testid="module-compile-errors">
          <p>{t('module.compileErrors', { count: names.length })}</p>
          <ul>{found.map((f) => <li key={`${f.module}:${f.line}`}>{t('python.error.where', { module: f.module, line: f.line })}: {t('module.syntaxError', { line: f.line, message: f.message })}</li>)}</ul>
          <div className="modal-buttons">
            <button type="button" className="btn btn-primary" data-testid="module-compile-go" onClick={() => close(true)}>{t('module.compileGo')}</button>
            <button type="button" className="btn" onClick={() => close(null)}>{t('dialog.button.cancel')}</button>
          </div>
        </div>), { titleKey: 'module.compileTitle' });
      if (go) openAt(found[0]!.module, found[0]!.line, t('module.syntaxError', { line: found[0]!.line, message: found[0]!.message }));
    } catch (e) { await showError(e); }
  };

  const findAll = () => modal.custom<true>((close) => <ModuleFindBody close={() => close(null)} target={{ readOnly: live.current.readOnly, openTabs: () => tabs ?? [], open: (m, l) => openAt(m, l),
      confirm: async (count, modules) => (await modal.confirm({ titleKey: 'module.findTitle', messageKey: 'module.findConfirm', params: { count, modules }, buttons: ['yes', 'no'] })) === 'yes' }} />, { titleKey: 'module.findTitle' });

  const cmds = useRef({ save, leave, convert, run, stop, compile, findAll });
  cmds.current = { save, leave, convert, run, stop, compile, findAll };
  useEffect(() => registerCommandStates(tab.id, { convertVba: { enabled: commented, tip: commented ? undefined : t('module.convertVba.notCommented') }, moduleRun: { enabled: !running }, moduleStop: { enabled: running } }), [tab.id, commented, running]);   // eslint-disable-line react-hooks/exhaustive-deps -- t: a language change shows at the next edit
  useEffect(() => {
    const off = registerCommands(tab.id, { save: async () => { await cmds.current.save(); }, convertVba: () => cmds.current.convert(), moduleRun: () => cmds.current.run(), moduleStop: () => cmds.current.stop(), moduleCompile: () => cmds.current.compile(), moduleFind: () => { void cmds.current.findAll(); } });
    const offGuard = registerModeGuard(tab.id, () => cmds.current.leave());
    return () => { off(); offGuard(); };
  }, [tab.id]);

  return (
    <div className="module-editor-wrap">
      <div className="module-procs">
        <select aria-label={t('module.procedures')} data-testid="module-procs" value={here} onChange={(e) => { const p = procs.find((x) => x.name === e.target.value); if (p) goTo(p.line); }}>
          <option value="">{t('module.declarations')}</option>
          {procs.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
        </select>
        {running && <span className="module-running" role="status" data-testid="module-running">&#9654;</span>}
      </div>
      <div className="module-editor" ref={host} data-testid="module-editor" />
      {warnings.length > 0 && <div className="module-error" role="status" data-testid="module-warning">{warnings.map((w) => <div key={w}>{w}</div>)}</div>}
      {error && <div className="module-error" role="alert" data-testid="module-error">{error.text ?? t('module.syntaxError', { line: error.line, message: error.message })}</div>}
    </div>
  );
}
