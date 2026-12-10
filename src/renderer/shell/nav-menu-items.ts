// Éléments du menu contextuel du volet de navigation fournis par le socle (spec des menus, section 2) : Ouvrir et Mode création
// génériques, Importer › Fichier texte, Renommer, Supprimer, Copier… (jusqu'au presse-papiers de A6), Propriétés. Les
// fonctions pas encore livrées (A6, plus tard) sont des emplacements désactivés dont l'info-bulle nomme le lot (comme le ruban).
// Les lots A3, A4, A5 remplacent Ouvrir et Mode création de leurs objets en inscrivant les mêmes id (ces éléments sont des
// replis : un lot l'emporte quel que soit l'ordre d'import).
import { ClipboardPaste, Copy, Eye, EyeOff, FolderPlus, FileText, FolderInput, FileSpreadsheet, FolderOutput, PencilRuler, Pencil, Scissors, Settings, Sheet, Trash2 } from 'lucide-react';
import type { AutoCorrectReport, ObjectKind, OpResult, RenameResult } from '../../shared/api';
import { codeBehindModule } from '../../shared/python/code-behind';
import { api } from '../bridge';
import { i18n } from '../i18n';
import type { DocKind } from '../state/app-state';
import { afterRename, guardRename } from './autocorrect';
import { addGroup, nameTaken } from './navigation-options-model';
import { addManyTargets, addManyToGroup, customOf, hideInGroup, inCustomGroup, isHiddenHere, removeFromGroup, unhideInGroup } from './nav-group-items';
import { nameErrorKey } from './name-error';
import { hasDocumentView } from './document-views';
import { designNotLink, registerNavMenuItems, type NavMenuContext, type NavMenuItem } from './nav-menu';
import { showObjectProperties } from './ObjectProperties';
import { macroSession } from '../macro/temp-vars';

export { nameErrorKey };

let importText: (table: string) => void = () => {};
/** The shell opens the text import wizard with "Append to this table" preselected. */
export function setNavImportText(fn: (table: string) => void): void { importText = fn; }

const askName = (c: NavMenuContext, titleKey: string, labelKey: string, initial: string) => c.modal.prompt({
  titleKey, labelKey, initial, validate: (v) => { const k = nameErrorKey(v); return k && i18n.t(k); },
});
/** Runs an operation: a refusal (name taken, read-only, relations…) is explained, a success calls `done`. */
async function op(c: NavMenuContext, fn: () => Promise<OpResult>, done: () => void, params: { name: string; newName?: string }) {
  const r = await fn();
  if (r.ok) return done();
  await c.modal.confirm({
    titleKey: 'dialog.errorTitle', messageKey: r.reason === 'badModuleName' ? 'module.badName' : `dialog.op.${r.reason}`,
    params: { ...params, table: 'table' in r ? r.table : '', view: 'view' in r ? r.view : '' }, buttons: ['ok'],
  });
}

const writable = (c: NavMenuContext) => !c.readOnly;
const design = (c: NavMenuContext) => !c.runtime;

/** An open object keeps its name, and Access says why; the pane edits the name in place. */
async function rename(c: NavMenuContext) {
  const titleKey = c.kind === 'table' ? 'nav.renameTitle' : 'nav.renameObjectTitle';
  if (c.openTab) { await c.modal.confirm({ titleKey, messageKey: 'nav.renameOpen', params: { name: c.name }, buttons: ['ok'] }); return; }
  if (c.startRename) { c.startRename(); return; }
  const to = await askName(c, titleKey, 'nav.renameLabel', c.name);
  if (to !== null) await renameTo(c, to);
}

/** Answers the name the object has afterwards: `to`, or its own when it was refused. */
export async function renameTo(c: NavMenuContext, to: string): Promise<string> {
  if (to === c.name) return to;
  let now = c.name;
  const params = { name: c.name, newName: to };
  if (!(await guardRename(c.modal, c.tabs ?? [], [{ k: 'object', kind: c.kind as ObjectKind | 'table', from: c.name, to }]))) return now;
  let report: AutoCorrectReport | undefined;
  const keep = (r: RenameResult) => { if (r.ok) { report = r.autoCorrect; now = to; } return r; };
  if (c.kind === 'table') await op(c, async () => keep(await api.tables.rename(c.name, to)), () => { c.dispatch({ type: 'tableRenamed', from: c.name, to }); c.reselect(to); }, params);
  else {
    const kind = c.kind as ObjectKind;
    await op(c, async () => keep(await api.objects.rename(kind, c.name, to)), () => {
      c.dispatch({ type: 'objectRenamed', kind, from: c.name, to });
      if (kind === 'form' || kind === 'report') c.dispatch({ type: 'objectRenamed', kind: 'module', from: codeBehindModule(kind, c.name), to: codeBehindModule(kind, to) }); // its code-behind module follows (B6b)
      c.reselect(to);
    }, params);
  }
  await afterRename(c.modal, c.dispatch, report);
  return now;
}

/** What Delete does before any question, for every kind: true when there is nothing more to do. A shortcut in a custom group: only it goes, no question
 *  (Access); an open object is not deleted, and Access says why. */
export async function deleteHandled(c: NavMenuContext): Promise<boolean> {
  const n = c.nav, x = { kind: c.kind, name: c.name };
  if (n && inCustomGroup(n, x)) { const p = removeFromGroup(n, x); if (p) n.set(p); return true; }
  if (!c.openTab) return false;
  await c.modal.confirm({ titleKey: c.kind === 'table' ? 'nav.deleteTitle' : 'nav.deleteObjectTitle', messageKey: 'nav.deleteOpen', params: { name: c.name }, buttons: ['ok'] });
  return true;
}

async function remove(c: NavMenuContext) {
  if (await deleteHandled(c)) return;
  const table = c.kind === 'table';
  // « Suppressions de documents » off (read now): no question; a refusal (relations…) is still explained by `op`
  if ((await api.app.getSettings()).confirmDocumentDeletions) {
    const ok = await c.modal.confirm({ // a link: only the link goes, its data stays in its file (C1)
      titleKey: table ? 'nav.deleteTitle' : 'nav.deleteObjectTitle', messageKey: c.link ? 'link.confirmDelete' : table ? 'nav.deleteMessage' : 'nav.deleteObjectMessage',
      params: { name: c.name, path: c.link?.path }, buttons: ['yes', 'no'], defaultButton: 'no',
    });
    if (ok !== 'yes') return;
  }
  if (table) await op(c, () => api.tables.drop(c.name), () => { c.dispatch({ type: 'tableDropped', name: c.name }); c.reselect(null); }, { name: c.name });
  else {
    const kind = c.kind as ObjectKind;
    await op(c, () => api.objects.delete(kind, c.name), () => {
      c.dispatch({ type: 'objectDeleted', kind, name: c.name });
      if (kind === 'form' || kind === 'report') c.dispatch({ type: 'objectDeleted', kind: 'module', name: codeBehindModule(kind, c.name) });
      c.reselect(null);
    }, { name: c.name });
  }
}

/** (exported: File › Save As › Save Object As runs it) The foundation's immediate duplicate (Access's Copy + Paste in one step) until A6's clipboard replaces it (same id). */
export async function copy(c: NavMenuContext) {
  const to = await askName(c, 'nav.copyTitle', 'nav.copyLabel', i18n.t('nav.copyDefault', { name: c.name }));
  if (to === null) return;
  const params = { name: c.name, newName: to };
  if (c.kind === 'table') await op(c, () => api.tables.copy(c.name, to), () => c.dispatch({ type: 'tableSaved', name: to }), params);
  else {
    const kind = c.kind as ObjectKind;
    await op(c, () => api.objects.copy(kind, c.name, to), () => c.dispatch({ type: 'objectSaved', kind, name: to }), params);
  }
}

/** Add to group: the custom category's other groups, then New Group (named by a prompt, a taken name refused). */
const groupsMenu = (c: NavMenuContext): NavMenuItem[] => {
  const n = c.nav!, xs = c.multi?.items ?? [{ kind: c.kind, name: c.name }];   // a multiple selection adds every selected object
  const label = (g: { id: string; name: string }) => g.name === '' ? i18n.t(`nav.group.${g.id}`) : g.name;
  return [
    ...addManyTargets(n, xs).map((g): NavMenuItem => ({ id: `group-${g.id}`, group: 'object', order: 0, labelKey: label(g), literal: true, run: () => { const p = addManyToGroup(n, xs, g.id); if (p) n.set(p); } })),
    { id: 'newGroup', group: 'object', order: 0, labelKey: 'nav.menu.newGroup', sepBefore: true, run: async () => {
      const cat = customOf(n)!;
      const name = await c.modal.prompt({ titleKey: 'nav.options.addGroupTitle', labelKey: 'nav.menu.newGroupLabel', initial: '', validate: (v) => (!v.trim() ? i18n.t('designError.nameEmpty') : nameTaken(cat.groups.map(label), v) ? i18n.t('nav.options.duplicate') : null) });
      if (name === null) return;
      const id = crypto.randomUUID();
      const o = addGroup(n.opts, n.category, id, name);
      if (o === n.opts) return;
      n.set({ categories: addManyToGroup({ ...n, opts: o }, xs, id)?.categories ?? o.categories });
    } },
  ];
};

// run mode (runtime base) shows the properties without saving a description (a design change)
const properties = (c: NavMenuContext) => showObjectProperties(c.modal, { kind: c.kind as ObjectKind | 'table', name: c.name }, c.readOnly || c.runtime, c.dispatch, c.nav && { opts: c.nav.opts, set: c.nav.set });

/** Generic Open and Design View, the double-click's path (a table's Run view is its datasheet): enabled once the kind has a
 *  view for that mode. A batch delivering its views replaces them by registering the same ids. */
const view = (mode: 'run' | 'design') => ({
  enabled: (c: NavMenuContext) => hasDocumentView(c.kind, mode),
  run: (c: NavMenuContext) => { void c.dispatch({ type: 'open', kind: c.kind, name: c.name, mode: mode === 'design' ? 'design' : c.kind === 'table' ? 'datasheet' : 'run' }); },
});

/** The open, object, clipboard and properties groups every listed kind shares. */
const common = (propertiesLabel: string, exportPlanned: NavMenuItem['planned'] | null): NavMenuItem[] => [
  { id: 'open', group: 'open', order: 10, labelKey: 'nav.menu.open', icon: Sheet, ...view('run') },
  { id: 'design', group: 'open', order: 20, labelKey: 'nav.menu.design', icon: PencilRuler, visible: (c) => design(c) && !c.system, ...view('design') }, // a link: read-only, after a warning (App, C1 R8)
  ...(exportPlanned ? [{ id: 'export', group: 'transfer', order: 20, labelKey: 'nav.menu.export', icon: FolderOutput, planned: exportPlanned } as NavMenuItem] : []),
  { id: 'rename', group: 'object', order: 10, labelKey: 'nav.menu.rename', icon: Pencil, visible: designNotLink, enabled: writable, run: rename },
  { id: 'addToGroup', group: 'object', order: 15, labelKey: 'nav.menu.addToGroup', icon: FolderPlus, visible: (c) => design(c) && !!c.nav && !!customOf(c.nav), enabled: writable, children: groupsMenu },
  { id: 'hide', group: 'object', order: 20, labelKey: 'nav.menu.hide', icon: EyeOff, visible: (c) => design(c) && !(c.nav && isHiddenHere(c.nav, c)), enabled: (c) => writable(c) && !!c.nav, run: (c) => { const p = hideInGroup(c.nav!, c); if (p) c.nav!.set(p); } },
  { id: 'unhide', group: 'object', order: 20, labelKey: 'nav.menu.unhide', icon: Eye, visible: (c) => design(c) && !!c.nav && isHiddenHere(c.nav, c), enabled: writable, run: (c) => { const p = unhideInGroup(c.nav!, c); if (p) c.nav!.set(p); } },
  { id: 'delete', group: 'object', order: 30, labelKey: 'nav.menu.delete', icon: Trash2, visible: design, enabled: (c) => writable(c) && !macroSession.navLocked, run: remove }, // an open object is not deleted (Access refuses; shell-06), as it keeps its name
  { id: 'copy', group: 'clipboard', order: 20, labelKey: 'nav.menu.copy', icon: Copy, enabled: (c) => writable(c) && !c.runtime, run: copy },
  { id: 'properties', group: 'properties', order: 10, labelKey: propertiesLabel, icon: Settings, visible: (c) => !c.system, run: properties },
];

const MENUS: [DocKind, NavMenuItem[]][] = [
  ['table', [
    { id: 'import', group: 'transfer', order: 10, labelKey: 'nav.menu.import', icon: FolderInput, visible: design, enabled: writable, submenu: [
      { id: 'text', group: 'transfer', order: 10, labelKey: 'nav.menu.importText', icon: FileText, run: (c) => importText(c.name) },
    ] },
    ...common('nav.menu.tableProperties', null),   // Export and Import › Excel, Cut, Paste: exchange-menu.ts (A6)
  ]],
  ['query', common('nav.menu.objectProperties', null)],
  ['form', common('nav.menu.properties', 'later')],   // Layout View: form-nav-menu.ts (L2)
  ['report', common('nav.menu.properties', null)], // Export › PDF and Layout View (L3): report-menu.ts
  ['macro', common('nav.menu.objectProperties', 'later')], // B1's macro-menu.ts replaces Open and Design View
  ['module', common('nav.menu.objectProperties', 'later')], // python/module-menu.ts replaces Open and Design View
];

for (const [kind, items] of MENUS) registerNavMenuItems(kind, items, { fallback: true });
