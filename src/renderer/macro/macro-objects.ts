// Macro actions on windows, database objects and the Navigation Pane (batch 16, macros-01): MaximizeWindow, MinimizeWindow, RestoreWindow,
// MoveAndSizeWindow, DisplayHourglassPointer, Echo, SelectObject, CopyObject, DeleteObject, RenameObject, SaveObject, RepaintObject, OpenModule,
// PrintOut, PrintObject, PrintPreview, NavigateTo, LockNavigationPane. `ctx` is what the shell of the run offers; a refusal is a `bc:<code>` error.
import { codeBehindModule } from '../../shared/python/code-behind';
import type { ObjectKind } from '../../shared/api';
import { sameName } from '../../shared/field-types';
import { api } from '../bridge';
import { isDoc, type DocKind, type DocTab } from '../state/app-state';
import { afterRename, guardRename } from '../shell/autocorrect';
import { nameErrorKey } from '../shell/name-error';
import { setStatusText } from '../shell/StatusBar';
import { windowOf } from '../shell/window-ops';
import { outputSavedReport } from '../report/ReportPreviewView';
import { runCommand } from '../shell/ribbon-model';
import { formNamed, type FormInstance } from '../form/form-instances';
import type { MacroShellDeps } from './macro-shell';
import { navigateTo } from './macro-nav';
import { navTargets } from '../../shared/nav-view';
import { macroSession } from './temp-vars';

type Kind = 'table' | 'query' | 'form' | 'report' | 'macro';
const KINDS = new Set(['table', 'query', 'form', 'report', 'macro']);   // the kinds a type argument names; the Navigation Pane's selection may also be a module
const refused = (code: string, name = '') => new Error(name ? `bc:${code}||${name}` : `bc:${code}`);

/** One top-level run: the hourglass and the echo text it set (put back when it ends). */
export interface RunState { hourglass: boolean; echo: boolean }
const body = (): HTMLElement | null => (typeof document === 'undefined' ? null : document.body);
export const newRunState = (): RunState => ({ hourglass: false, echo: false });
export function endRun(s: RunState): void {
  if (s.hourglass) body()?.classList.remove('bc-hourglass');
  if (s.echo) setStatusText('');
  s.hourglass = s.echo = false;
}

export interface ObjectCtx { d: MacroShellDeps; run: RunState; warnings(): boolean; currentForm(): FormInstance; fromCode: boolean; region: { locale: string; decimalSep: string } }

/** The kind and stored name an object argument names. Blank type and name: the active document (SaveObject, RepaintObject), or with `nav` the object selected in the
 *  Navigation Pane (CopyObject, DeleteObject, RenameObject: Access's rule), never the active document; nothing selected: bc:commandUnavailable. */
async function target(c: ObjectCtx, type: string | undefined, name: string | undefined, nav = false): Promise<{ kind: Kind; name: string; tab: DocTab | undefined }> {
  let kind = type as Kind, n = (name ?? '').trim();
  if (!type && !n) {
    if (nav) {
      const sel = c.d.navSelected?.();
      if (!sel || !(KINDS.has(sel.kind) || sel.kind === 'module')) throw refused('commandUnavailable');   // nothing selected there: not available now (Access 2046; in a hidden Access the pane has no selection to measure)
      kind = sel.kind as Kind; n = sel.name;
    } else {
      const t = c.d.active();
      if (!t || !KINDS.has(t.kind)) throw refused('commandUnavailable');
      return { kind: t.kind as Kind, name: t.name, tab: t };
    }
  } else if (!type || !n || !(KINDS.has(kind) || (nav && (kind as string) === 'module'))) throw refused('commandUnavailable');
  const list = kind === 'table' ? await api.tables.list() : await api.objects.list(kind);
  const found = list.find((x) => sameName(x.name, n));
  if (!found) throw refused('notFound', n);
  n = found.name;
  return { kind, name: n, tab: openTab(c, kind, n) };
}
/** The open document of an object, a form open as a subform or popup included (the registry of open forms knows those). */
const openTab = (c: ObjectCtx, kind: string, name: string): DocTab | undefined => c.d.tabs().find((t) => isDoc(t, kind as DocKind, name));
const isOpen = (c: ObjectCtx, kind: string, name: string): boolean => !!openTab(c, kind, name) || (kind === 'form' && !!formNamed(name));

/** The window of the form (or the active document) a window action acts on; undefined: a tab, which has no window. */
function windowFor(c: ObjectCtx) {
  const t = c.d.active();
  if (!t) throw refused('commandUnavailable');
  return windowOf(t.id);
}
/** A MoveAndSizeWindow measurement in pixels: in a macro an inch or centimetre value by the region (`0.78"`, `2 cm`, bare number: the region's unit, inches for the United States and a few others, else centimetres); from code (DoCmd.MoveSize, Python) twips. undefined: blank, the window keeps its setting. */
const US_UNITS = /^(en-US|en-LR|es-US|my)(-|$)/i;
function pixels(v: string | undefined, fromCode: boolean, locale: string, decimalSep: string): number | undefined {
  const t = (v ?? '').trim();
  if (t === '') return undefined;
  const m = /^(-?[\d.,]+)\s*("|in|inch|inches|cm)?$/i.exec(t.replace(/\s+(?=\d{3}\b)/g, ''));
  const n = m ? Number(m[1]!.split(decimalSep === ',' ? '.' : ',').join('').replace(',', '.')) : NaN;
  if (!m || !Number.isFinite(n)) throw refused('badValue', t);
  if (fromCode) return Math.round(n / 15);   // twips: 1 px = 15 twips
  const unit = (m[2] ?? (US_UNITS.test(locale) ? 'in' : 'cm')).toLowerCase();
  return Math.round(n * (unit === 'cm' ? 96 / 2.54 : 96));
}

/** Runs a macro action of this module; false when `action` is not one of them. */
export async function performObjects(c: ObjectCtx, action: string, a: Record<string, string | undefined>): Promise<boolean> {
  const { d } = c;
  switch (action) {
    case 'DisplayHourglassPointer': {
      const on = a.HourglassOn !== 'no';
      body()?.classList.toggle('bc-hourglass', on);
      c.run.hourglass = on;
      return true;
    }
    case 'Echo': {
      const on = a.EchoOn !== 'no';
      // nothing to freeze: the window paints as the macro runs; the text goes to the status bar until Echo On or the end of the run
      setStatusText(on ? '' : a.StatusBarText ?? '');
      c.run.echo = !on;
      return true;
    }
    case 'MaximizeWindow': windowFor(c)?.patch({ max: true, min: false }); return true;
    case 'MinimizeWindow': windowFor(c)?.patch({ min: true }); return true;
    case 'RestoreWindow': windowFor(c)?.patch({ max: false, min: false }); return true;
    case 'MoveAndSizeWindow': {
      const w = windowFor(c);
      const px = (v: string | undefined) => pixels(v, c.fromCode, c.region.locale, c.region.decimalSep);
      const [x, y, width, height] = [px(a.Right), px(a.Down), px(a.Width), px(a.Height)];
      if ([x, y, width, height].every((v) => v === undefined)) throw refused('atLeastOneValue');   // Access: at least one value
      w?.patch({ max: false, min: false, ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}), ...(width !== undefined ? { w: width } : {}), ...(height !== undefined ? { h: height } : {}) });
      return true;
    }
    case 'SelectObject': {
      const t = await target(c, a.ObjectType, a.ObjectName);
      if (a.InDatabaseWindow === 'yes') {   // the pane comes forward and the object is the one selected there (what a blank CopyObject, DeleteObject or RenameObject then acts on)
        await d.dispatch({ type: 'setNav', visible: true, strip: true });
        d.selectNav?.(t.kind, t.name);
        return true;
      }
      if (!t.tab) throw refused('objectNotOpen', t.name);
      await d.dispatch({ type: 'activate', id: t.tab.id });
      return true;
    }
    case 'RepaintObject': {
      if (!a.ObjectType && !a.ObjectName) return true;
      const t = await target(c, a.ObjectType, a.ObjectName);
      if (!t.tab) throw refused('objectNotOpen', t.name);
      return true;   // the window paints itself
    }
    case 'CopyObject': {
      if ((a.DestinationDatabase ?? '').trim()) throw refused('commandUnavailable');   // another database is a file: not from a macro
      const t = await target(c, a.SourceObjectType, a.SourceObjectName, true);
      const to = (a.NewName ?? '').trim();
      if (nameErrorKey(to)) throw refused('opRefused', 'nameInvalid');
      const r = t.kind === 'table' ? await api.tables.copy(t.name, to, 'data') : await api.objects.copy(t.kind as ObjectKind, t.name, to);
      if (!r.ok) throw refused('opRefused', r.reason);
      await d.dispatch(t.kind === 'table' ? { type: 'tableSaved', name: to } : { type: 'objectSaved', kind: t.kind as ObjectKind, name: to });
      return true;
    }
    case 'DeleteObject': {
      const blank = !a.ObjectType && !(a.ObjectName ?? '').trim();
      const t = await target(c, a.ObjectType, a.ObjectName, true);
      if (isOpen(c, t.kind, t.name)) throw refused('objectInUse', t.name);   // an open object cannot be deleted (Access)
      // the object selected in the Navigation Pane goes with no question (Access's DeleteObject, documented); one named asks as the pane's Delete does, unless SetWarnings is No
      if (!blank && c.warnings() && (await api.app.getSettings()).confirmDocumentDeletions) {
        const ok = await d.modal.confirm({ titleKey: t.kind === 'table' ? 'nav.deleteTitle' : 'nav.deleteObjectTitle', messageKey: t.kind === 'table' ? 'nav.deleteMessage' : 'nav.deleteObjectMessage',
          params: { name: t.name }, buttons: ['yes', 'no'], defaultButton: 'no' });
        if (ok !== 'yes') throw refused('actionCancelled');
      }
      const r = t.kind === 'table' ? await api.tables.drop(t.name) : await api.objects.delete(t.kind as ObjectKind, t.name);
      if (!r.ok) throw refused('opRefused', r.reason);
      if (t.kind === 'table') await d.dispatch({ type: 'tableDropped', name: t.name });
      else {
        await d.dispatch({ type: 'objectDeleted', kind: t.kind as ObjectKind, name: t.name });
        if (t.kind === 'form' || t.kind === 'report') await d.dispatch({ type: 'objectDeleted', kind: 'module', name: codeBehindModule(t.kind, t.name) });
      }
      return true;
    }
    case 'RenameObject': {
      const t = await target(c, a.ObjectType, a.OldName, true);
      const to = (a.NewName ?? '').trim();
      if (nameErrorKey(to)) throw refused('opRefused', 'nameInvalid');
      if (isOpen(c, t.kind, t.name)) throw refused('objectInUse', t.name);   // an open object keeps its name (Access)
      if (!(await guardRename(d.modal, [...d.tabs()], [{ k: 'object', kind: t.kind, from: t.name, to }]))) throw refused('actionCancelled');
      const r = t.kind === 'table' ? await api.tables.rename(t.name, to) : await api.objects.rename(t.kind as ObjectKind, t.name, to);
      if (!r.ok) throw refused('opRefused', r.reason);
      if (t.kind === 'table') await d.dispatch({ type: 'tableRenamed', from: t.name, to });
      else {
        await d.dispatch({ type: 'objectRenamed', kind: t.kind as ObjectKind, from: t.name, to });
        if (t.kind === 'form' || t.kind === 'report') await d.dispatch({ type: 'objectRenamed', kind: 'module', from: codeBehindModule(t.kind, t.name), to: codeBehindModule(t.kind, to) });
      }
      await afterRename(d.modal, (x) => { void d.dispatch(x); }, 'autoCorrect' in r ? r.autoCorrect : undefined);
      return true;
    }
    case 'SaveObject': {
      const t = await target(c, a.ObjectType, a.ObjectName);
      if (!t.tab) throw refused('objectNotOpen', t.name);
      if (!t.tab.dirty) return true;
      if (d.active()?.id !== t.tab.id) await d.dispatch({ type: 'activate', id: t.tab.id });
      if (!runCommand('save')) throw refused('commandUnavailable');
      for (let i = 0; i < 200; i++) {   // the save is the document's own: wait until it has taken
        await new Promise((r) => setTimeout(r, 50));
        const now = d.tabs().find((x) => x.id === t.tab!.id);
        if (!now || !now.dirty) return true;
      }
      throw refused('saveRefused');
    }
    case 'OpenModule': {
      if (d.canDebug && !d.canDebug()) throw new Error('bc:runtimeBase');   // a runtime base (.basecraftr) has no module editor: the design is closed
      const name = (a.ModuleName ?? '').trim();
      const found = (await api.objects.list('module')).find((m) => sameName(m.name, name));
      if (!found) throw refused('notFound', name);
      let line: number | undefined;
      const proc = (a.ProcedureName ?? '').trim();
      if (proc) {
        const src = ((await api.objects.get('module', found.name)).definition as { source?: unknown }).source;
        const at = typeof src === 'string' ? src.split('\n').findIndex((l) => new RegExp(`^\\s*(async\\s+)?def\\s+${proc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(l)) : -1;
        if (at < 0) throw refused('notFound', proc);
        line = at + 1;
      }
      await d.dispatch({ type: 'open', kind: 'module', name: found.name, mode: 'design', ...(line ? { args: { line } } : {}) });
      return true;
    }
    case 'PrintOut': case 'PrintObject': {
      const t = d.active();
      if (t?.kind === 'report') { if (await outputSavedReport(d.modal, t.name, 'printer')) throw refused('actionCancelled'); return true; }
      if (t?.kind === 'form') return (await c.currentForm().printAll(), true);
      throw refused('commandUnavailable');
    }
    case 'PrintPreview': {
      const t = d.active();
      if (t?.kind !== 'report' || (t.mode !== 'run' && t.mode !== 'state')) throw refused('commandUnavailable');   // a report in Report view is its preview
      return true;
    }
    case 'NavigateTo': {
      if (!d.nav || !d.setNav) throw refused('commandUnavailable');
      d.setNav(navigateTo(d.nav(), a.Category ?? '', a.Group ?? ''));
      return true;
    }
    case 'SetDisplayedCategories': {
      if (!d.nav || !d.setNav) throw refused('commandUnavailable');
      const o = d.nav(), show = a.Show !== 'no', text = (a.Category ?? '').trim();
      const ids = text ? [navigateTo(o, text, '').category] : navTargets(o).map((x) => x.id);   // a blank category is every one
      const hidden = show ? o.hiddenCategories.filter((x) => !ids.includes(x)) : [...new Set([...o.hiddenCategories, ...ids])];
      // the pane keeps one category to show (the one in use stays reachable)
      if (navTargets(o).every((x) => hidden.includes(x.id))) throw refused('commandUnavailable');
      d.setNav({ hiddenCategories: hidden });
      return true;
    }
    case 'LockNavigationPane': macroSession.navLocked = a.Lock === 'yes'; return true;
    default: return false;
  }
}
