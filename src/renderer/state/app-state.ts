// Onglets de documents (réducteur pur). Un objet = un onglet, comme dans Access.
import type { ObjectKind } from '../../shared/api';
import { sameName } from '../../shared/field-types';
import type { RecordSourceRef } from '../../shared/record-source';

/** A table has Design and Datasheet; a query, form or report has Design and Run (datasheet, form view, print preview); the
 *  Relations window has only its Run view. A form's Datasheet view is its `datasheet` mode (M10), its Form view `run`. */
export type DocKind =
  | 'table'
  | 'query'
  | 'form'
  | 'report'
  | 'relations'
  | 'macro'
  | 'module'
  | 'filter'

/** layout: a form's Layout view (L2), the Design view's editor over live records. */
/** state: a report's Mode État (Access's Report view: the data, every page under the other, read-only). */
export type DocMode = 'design' | 'datasheet' | 'run' | 'layout' | 'state';
/** isNew: table not saved yet; `name` is then only a provisional label (Table1…), never matched against real tables. */
/** reloadToken: structure saved (everything is read again); dataToken: rows changed elsewhere (a datasheet re-reads them); listToken: a table was saved
 *  elsewhere, the open forms, datasheets and queries read their lists again (Edit List Items in another view). */
/** description: a table's description last set from the Properties dialog; an open design adopts it (its save keeps it). */
/** dirtySources: a running form's sources with a record being edited, its own and its subforms' (action queries' lock check). */
/** openArgs: how a macro opened a form or report (OpenForm, OpenReport): its Where Condition (canonical, over the source's
 *  output columns) restricts the records of that opening (R8), its data mode applies to a form (R9); its window mode `dialog`
 *  shows the form over the whole window (R12). */
export interface OpenArgs { where?: string; dataMode?: 'add' | 'edit' | 'readOnly'; windowMode?: 'dialog'; line?: number; message?: string }
/** dialog: a form opened in Dialog mode (R12), shown by DialogHost, not in the tab bar; openerId: the tab active when it opened.
 *  embedded: an embedded macro's session (R16, embedded.ts), named by its title; openerId is then its design's tab, which takes it
 *  along when it closes or changes mode. */
/** win: a form's window properties (Pop Up, Modal, Auto Resize, Auto Center, Border Style, Min Max Buttons, Close Button, Control Box),
 *  read from its definition when it opens in Form view (before that the form is not shown); width: its own width in px. */
export interface FormWin { popup: boolean; modal: boolean; autoResize: boolean; autoCenter: boolean; border: 'none' | 'thin' | 'sizable' | 'dialog';
  minMax: 'none' | 'min' | 'max' | 'both'; closeButton: boolean; controlBox: boolean; width: number; token: number }
export interface DocTab {
  win?: FormWin;
  id: string; kind: DocKind; name: string; mode: DocMode; dirty: boolean; reloadToken: number; dataToken?: number; listToken?: number; isNew?: boolean; description?: string;
  dirtySources?: RecordSourceRef[]; openArgs?: OpenArgs; dialog?: true; openerId?: string; embedded?: string;
}
/** navStrip: the hidden Navigation Pane leaves its « Afficher » strip. False when the startup options hid it (R14: the pane is
 *  gone, as in Access); F11 (toggleNav) brings it back, after which its own strip and button behave as before. */
export interface AppState { tabs: DocTab[]; activeId: string | null; navVisible: boolean; navStrip: boolean }
export type AppAction =
  | { type: 'open'; kind: DocKind; name: string; mode: DocMode; isNew?: boolean; args?: OpenArgs; embedded?: { id: string; owner: string }; /** the startup form: it does not take the front from a document the user already opened */ quiet?: true } | { type: 'close'; id: string } | { type: 'activate'; id: string }
  | { type: 'setMode'; id: string; mode: DocMode } | { type: 'formWin'; id: string; win: FormWin } | { type: 'setDirty'; id: string; dirty: boolean; sources?: RecordSourceRef[] }
  | { type: 'tableRenamed'; from: string; to: string } | { type: 'tableDropped'; name: string }
  | { type: 'tableSaved'; name: string; tabId?: string } // tabId: the new-table tab that was just saved under `name`
  | { type: 'tableDataChanged'; name: string } // rows added elsewhere (import): never reloads a design
  | { type: 'tablesChanged' } // tables created elsewhere (an import, its error table): only the Relations window reloads
  | { type: 'toggleNav' } | { type: 'setNav'; visible: boolean; strip: boolean } | { type: 'reset' }
  | { type: 'objectRenamed'; kind: ObjectKind; from: string; to: string } | { type: 'objectDeleted'; kind: ObjectKind; name: string }
  | { type: 'objectSaved'; kind: ObjectKind; name: string; tabId?: string } // tabId: the new-object tab just saved under `name`
  | { type: 'objectsReloaded'; kind: ObjectKind; except: string[] } // les onglets ouverts du genre, sauf ceux nommés, relisent la base (thèmes de tous les objets)
  | { type: 'listsChanged' } // a description (Properties dialog): only the navigation pane's lists are read again
  | { type: 'tableDescribed'; name: string; description: string } // Properties dialog: a table's tabs take it, never dirtied
  | { type: 'queryDataChanged' }; // A3: an action query wrote rows: every query datasheet re-reads its rows

export const initialAppState: AppState = { tabs: [], activeId: null, navVisible: true, navStrip: true };

let seq = 0;
// Tables by exact name: the main process only hands out live names, and twins ("Été", "été" of another tool) are two tables
// (A2-R15). Objects compare with sameName (bc_objects keeps one name per sameName).
export const isDoc = (t: DocTab, kind: DocKind | ObjectKind, name: string): boolean =>
  t.kind === kind && !t.isNew && !t.embedded && (kind === 'table' ? t.name === name : sameName(t.name, name));
const isTable = (t: DocTab, name: string) => isDoc(t, 'table', name);
/** A tab whose view shows lists read from tables (Lookup fields, combo and list boxes): forms, datasheets, query results. */
const showsLists = (t: DocTab) => !t.isNew && (t.kind === 'form' ? t.mode !== 'design' : t.kind === 'table' ? t.mode === 'datasheet' : t.kind === 'query' && t.mode === 'run');
/** The mode an Open asks of a tab already open: a form shown in its Datasheet view stays in it (Open only activates its tab, Access). */
export const reopenMode = (t: DocTab, mode: DocMode): DocMode => (t.kind === 'form' && t.mode === 'datasheet' && mode === 'run' ? 'datasheet' : mode);
export const editsDesign = (m: DocMode | undefined): boolean => m === 'design' || m === 'layout';
/** Design and Layout views are one editor (L2): a switch between them keeps the design as it is (no save asked, embedded macros stay). */
export const sameView = (a: DocMode, b: DocMode | undefined): boolean => a === b || (editsDesign(a) && editsDesign(b));
/** A form in its Form or Datasheet view (none runs in Design or Layout view). */
export const isRunningForm = (t: DocTab): boolean => t.kind === 'form' && !editsDesign(t.mode);
/** OpenForm in Dialog mode of a form already open only activates it (R12), unless it is in Design or Layout view: no form runs there. */
export const dialogActivates = (t: DocTab, args: OpenArgs | undefined): boolean => args?.windowMode === 'dialog' && !editsDesign(t.mode);
/** A form in Form view with Pop Up: a floating window of its own (PopupHost), in tabbed and overlapping hosts alike. */
export const isPopup = (t: DocTab): boolean => !!t.win?.popup && !t.dialog && !editsDesign(t.mode);
/** The tabs a host (tabs or overlapping windows) shows: not a dialog, not a pop-up, not a form whose window properties are not read yet. */
export const hosted = (t: DocTab): boolean => !t.dialog && !isPopup(t) && !(t.kind === 'form' && !t.isNew && !editsDesign(t.mode) && !t.win);
/** The Relations window shows every table: any change of structure reloads it. */
const relationsReload = (s: AppState): AppState =>
  ({ ...s, tabs: s.tabs.map((t) => (t.kind === 'relations' ? { ...t, reloadToken: t.reloadToken + 1 } : t)) });
const patch = (s: AppState, id: string, p: Partial<DocTab>): AppState =>
  s.tabs.some((t) => t.id === id) ? { ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...p } : t)) } : s;

/** Removes tabs, with the embedded macros of those that go; if the active one goes, its right neighbour (else left) becomes active. */
function remove(s: AppState, goes: (t: DocTab) => boolean): AppState {
  const ids = new Set(s.tabs.filter(goes).map((t) => t.id));
  const gone = (t: DocTab) => ids.has(t.id) || (!!t.embedded && ids.has(t.openerId!));
  const tabs = s.tabs.filter((t) => !gone(t));
  if (tabs.length === s.tabs.length) return s;
  let activeId = s.activeId;
  if (!tabs.some((t) => t.id === activeId)) {
    const i = s.tabs.findIndex((t) => t.id === activeId);
    const next = s.tabs.slice(i + 1).find((t) => !gone(t)) ?? s.tabs.slice(0, i).reverse().find((t) => !gone(t));
    activeId = next?.id ?? null;
  }
  return { ...s, tabs, activeId };
}

/** Another view of a design (setMode, or an Open in another mode) closes its embedded macros (R16); Design <-> Layout keeps them. */
const withoutEmbeddedOf = (s: AppState, owner: DocTab, mode: DocMode): AppState =>
  (sameView(owner.mode, mode) ? s : remove(s, (t) => !!t.embedded && t.openerId === owner.id));

export function appReducer(s: AppState, a: AppAction): AppState {
  switch (a.type) {
    case 'open': {
      if (a.embedded) {
        const open = s.tabs.find((t) => t.embedded === a.embedded!.id);
        if (open) return { ...s, activeId: open.id };
        const tab: DocTab = { id: `doc${++seq}`, kind: a.kind, name: a.name, mode: a.mode, dirty: false, reloadToken: 0, embedded: a.embedded.id, openerId: a.embedded.owner };
        return { ...s, tabs: [...s.tabs, tab], activeId: tab.id };
      }
      const existing = a.isNew ? undefined : s.tabs.find((t) => isDoc(t, a.kind, a.name));
      if (existing && dialogActivates(existing, a.args)) return { ...s, activeId: existing.id };   // R12: an open form is only activated
      if (existing) {
        const mode = reopenMode(existing, a.mode);
        // with args (a macro's Open): they replace the tab's; in the same view its records are read again under them (R8). A design
        // asked in Dialog mode switches to Form view in its tab, not as a dialog.
        const { windowMode: _, ...rest } = a.args ?? {};
        const args = a.args && { openArgs: rest, ...(mode === existing.mode ? { reloadToken: existing.reloadToken + 1 } : {}) };
        return { ...patch(withoutEmbeddedOf(s, existing, mode), existing.id, { mode, ...args }), activeId: existing.id };
      }
      const tab: DocTab = { id: `doc${++seq}`, kind: a.kind, name: a.name, mode: a.mode, dirty: false, reloadToken: 0, ...(a.isNew ? { isNew: true } : {}),
        ...(a.args ? { openArgs: a.args } : {}), ...(a.args?.windowMode === 'dialog' || a.kind === 'form' ? { ...(a.args?.windowMode === 'dialog' ? { dialog: true as const } : {}), ...(s.activeId ? { openerId: s.activeId } : {}) } : {}) };
      return { ...s, tabs: [...s.tabs, tab], activeId: a.quiet && s.activeId ? s.activeId : tab.id };
    }
    case 'close': {
      // a dialog closed while in front: the tab that opened it is active again (R12)
      const gone = s.tabs.find((t) => t.id === a.id);
      const next = remove(s, (t) => t.id === a.id);
      return gone && (gone.dialog || isPopup(gone)) && s.activeId === a.id && next.tabs.some((t) => t.id === gone.openerId) ? { ...next, activeId: gone.openerId! } : next;
    }
    case 'formWin': {   // read again after a save (reloadToken); a Modal form becomes a dialog the first time only (its view is not mounted before)
      const tab = s.tabs.find((t) => t.id === a.id);
      if (!tab) return s;
      return patch(s, a.id, { win: a.win, ...(!tab.win && a.win.modal && !editsDesign(tab.mode) ? { dialog: true as const } : {}) });
    }
    case 'activate': return s.tabs.some((t) => t.id === a.id) ? { ...s, activeId: a.id } : s;
    case 'setMode': {   // another view of a design closes its embedded macros (R16)
      const tab = s.tabs.find((t) => t.id === a.id);
      if (!tab || tab.mode === a.mode) return s;
      return patch(withoutEmbeddedOf(s, tab, a.mode), a.id, { mode: a.mode });
    }
    case 'setDirty': return patch(s, a.id, { dirty: a.dirty, dirtySources: a.sources });   // none given: none left (a view's cleanup)
    case 'tableRenamed': return relationsReload({ ...s, tabs: s.tabs.map((t) => (isTable(t, a.from) ? { ...t, name: a.to } : t)) });
    case 'tableDropped': return relationsReload(remove(s, (t) => isTable(t, a.name)));
    case 'tableSaved':
      return relationsReload({
        ...s,
        tabs: s.tabs.map((t) =>
          t.id === a.tabId ? { ...t, name: a.name, isNew: false, reloadToken: t.reloadToken + 1 }
          : isTable(t, a.name) ? { ...t, reloadToken: t.reloadToken + 1 }
          : showsLists(t) ? { ...t, listToken: (t.listToken ?? 0) + 1 } : t),
      });
    case 'tableDataChanged':
      return { ...s, tabs: s.tabs.map((t) => (isTable(t, a.name) && t.mode === 'datasheet' ? { ...t, dataToken: (t.dataToken ?? 0) + 1 } : t)) };
    case 'tablesChanged': return relationsReload(s);
    case 'objectsReloaded':
      return { ...s, tabs: s.tabs.map((t) => (t.kind === a.kind && !t.isNew && !t.embedded && !a.except.some((n) => sameName(n, t.name)) ? { ...t, reloadToken: t.reloadToken + 1 } : t)) };
    case 'listsChanged': return s;
    case 'queryDataChanged':
      return { ...s, tabs: s.tabs.map((t) => (t.kind === 'query' && t.mode === 'run' ? { ...t, dataToken: (t.dataToken ?? 0) + 1 } : t)) };
    case 'tableDescribed': return { ...s, tabs: s.tabs.map((t) => (isTable(t, a.name) ? { ...t, description: a.description } : t)) };
    case 'toggleNav': return { ...s, navVisible: !s.navVisible, navStrip: true };
    case 'setNav': return { ...s, navVisible: a.visible, navStrip: a.strip };
    case 'reset': return { ...initialAppState, navVisible: s.navVisible, navStrip: s.navStrip };   // the startup sequence sets both per opening
    case 'objectRenamed': return { ...s, tabs: s.tabs.map((t) => (isDoc(t, a.kind, a.from) ? { ...t, name: a.to } : t)) };
    case 'objectDeleted': return remove(s, (t) => isDoc(t, a.kind, a.name));
    case 'objectSaved':
      return {
        ...s,
        tabs: s.tabs.map((t) =>
          t.id === a.tabId ? { ...t, name: a.name, isNew: false, reloadToken: t.reloadToken + 1 }
          : isDoc(t, a.kind, a.name) ? { ...t, reloadToken: t.reloadToken + 1 } : t),
      };
  }
}
