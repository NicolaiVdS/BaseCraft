// What acts on a multiple selection of the Navigation Pane (several objects, a mix of kinds allowed): Open, Delete, Hide / Unhide in this Group,
// Add to Group, Cut, Copy, Paste and Export > BaseCraft Database. Everything else is for one object only (nav-menu.ts greys it, never applying it
// to one of them). The pure parts come first.
import type { ObjectKind, Relation } from '../../shared/api';
import type { CopyKind } from '../../shared/copy-objects';
import { refKey } from '../../shared/nav-view';
import { codeBehindModule } from '../../shared/python/code-behind';
import { api } from '../bridge';
import { exportObjects } from '../exchange/CopyObjectsDialog';
import { canPasteObjects, setClip } from '../exchange/object-clipboard';
import { pasteClip } from '../exchange/paste';
import { i18n } from '../i18n';
import { macroSession } from '../macro/temp-vars';
import { dependentsOf } from '../query/nav-menu-query';
import type { DocKind } from '../state/app-state';
import { bcErrorCode, errorMessage } from './Modal';
import { hideMany, isHiddenHere, removeShortcuts, shortcutsAmong, unhideMany } from './nav-group-items';
import { registerNavMultiRules, type NavMenuContext } from './nav-menu';

type Ref = { kind: DocKind; name: string };
const MAX_LISTED = 10;
const MAX_OPENED = 10;

/** The first ten objects named (with their kind), then how many others. */
export function listing(refs: Ref[], t: (key: string, o?: Record<string, unknown>) => string): string {
  const named = refs.slice(0, MAX_LISTED).map((x) => `${x.name} (${t(`tabs.kind.${x.kind}`)})`);
  return refs.length > MAX_LISTED ? [...named, t('nav.multi.andOthers', { count: refs.length - MAX_LISTED })].join('\n') : named.join('\n');
}

/** The objects a Delete leaves out because they are open, and those it deletes. */
export const splitDelete = (refs: Ref[], isOpen: (x: Ref) => boolean) => ({ open: refs.filter(isOpen), todo: refs.filter((x) => !isOpen(x)) });

/** The tables that can be dropped together: a relation between two of them does not block, one to a table that stays does (and then
 *  neither table is dropped: a relation is never removed for a table that stays). */
export function droppableTables(tables: string[], relations: Pick<Relation, 'parentTable' | 'childTable'>[]): string[] {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  let d = [...tables];
  for (let again = true; again;) {
    again = false;
    for (const t of d) {
      if (relations.some((r) => (same(r.parentTable, t) && !d.some((x) => same(x, r.childTable))) || (same(r.childTable, t) && !d.some((x) => same(x, r.parentTable))))) {
        d = d.filter((x) => x !== t);
        again = true;
      }
    }
  }
  return d;
}

const t = (key: string, o?: Record<string, unknown>): string => i18n.t(key, o) as string;

/** Delete on a multiple selection: shortcuts of a custom group leave their group, then one question for the rest, one report at the end. */
export async function deleteMany(c: NavMenuContext): Promise<void> {
  const m = c.multi!, n = c.nav;
  let items = m.items;
  if (n) {
    const shortcuts = shortcutsAmong(n, items);
    const patch = removeShortcuts(n, shortcuts);
    if (patch) { n.set(patch); items = items.filter((x) => !shortcuts.includes(x)); }
  }
  if (!items.length) return;
  const { open, todo } = splitDelete(items, (x) => !!m.openTab(x.kind, x.name));
  const asked = (await api.app.getSettings()).confirmDocumentDeletions;
  const gone = new Set(todo.map(refKey));
  const used = todo.some((x) => x.kind === 'table' || x.kind === 'query')
    ? [...new Map((await dependentsOf(todo.filter((x) => x.kind === 'table' || x.kind === 'query').map((x) => x.name))).filter((d) => !gone.has(refKey(d))).map((d) => [refKey(d), d])).values()] : [];
  if (todo.length && (asked || used.length)) {
    const notes = [
      open.length ? t('nav.multi.leftOpen', { list: open.map((x) => x.name).join(', ') }) : '',
      used.length ? t('nav.multi.usedBy', { list: used.map((x) => `${x.name} (${t(`tabs.kind.${x.kind}`)})`).join(', ') }) : '',
    ].filter(Boolean).map((x) => `\n\n${x}`).join('');
    const answer = await c.modal.confirm({
      titleKey: 'nav.multi.deleteTitle', messageKey: 'nav.multi.deleteMessage', params: { count: todo.length, list: listing(todo, t), notes }, buttons: ['yes', 'no'], defaultButton: 'no',
    });
    if (answer !== 'yes') return;
  }

  const failed: string[] = open.map((x) => t('nav.deleteOpen', { name: x.name }));
  let done = 0;
  const dropOne = async (x: Ref): Promise<{ ok: true } | { ok: false; reason: string; text: string }> => {
    try {
      const r = x.kind === 'table' ? await api.tables.drop(x.name) : await api.objects.delete(x.kind as ObjectKind, x.name);
      if (!r.ok) return { ok: false, reason: r.reason, text: t(`dialog.op.${r.reason}`, { name: x.name, table: 'table' in r ? r.table : '', view: 'view' in r ? r.view : '' }) };
      if (x.kind === 'table') c.dispatch({ type: 'tableDropped', name: x.name });
      else {
        c.dispatch({ type: 'objectDeleted', kind: x.kind as ObjectKind, name: x.name });
        if (x.kind === 'form' || x.kind === 'report') c.dispatch({ type: 'objectDeleted', kind: 'module', name: codeBehindModule(x.kind, x.name) });
      }
      return { ok: true };
    } catch (e) {
      if (bcErrorCode(e) === 'hostCrashed') throw e; // the shell's single notice says it
      const em = errorMessage(e);
      return { ok: false, reason: 'error', text: `${x.name}: ${t(em.key, em.params)}` };
    }
  };
  try {
    const tables = todo.filter((x) => x.kind === 'table').map((x) => x.name);
    if (tables.length > 1) { // relations between two tables that both go do not block
      const rels = (await api.relations.list()).filter((r) => !r.linked);
      const together = droppableTables(tables, rels);
      for (const r of rels) if (together.some((x) => x.toLowerCase() === r.parentTable.toLowerCase()) && together.some((x) => x.toLowerCase() === r.childTable.toLowerCase())) await api.relations.delete(r.name);
    }
    let pending = todo;
    while (pending.length) { // a foreign key between two of them: the one it points to goes after the other, so those refused for it are tried again
      const refused: { x: Ref; text: string; reason: string }[] = [];
      for (const x of pending) {
        const r = await dropOne(x);
        if (r.ok) done++; else refused.push({ x, text: r.text, reason: r.reason });
      }
      const fk = refused.filter((r) => r.reason === 'referenced');
      failed.push(...refused.filter((r) => r.reason !== 'referenced').map((r) => r.text));
      if (fk.length === pending.length || fk.length === 0) { failed.push(...fk.map((r) => r.text)); break; } // nothing more to try
      pending = fk.map((r) => r.x);
    }
  } catch (e) {
    if (bcErrorCode(e) === 'hostCrashed') return;
    const em = errorMessage(e);
    failed.push(t(em.key, em.params));
  }
  if (failed.length) await c.modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: 'nav.multi.deleteReport', params: { done, total: items.length, list: failed.join('\n') }, buttons: ['ok'] });
}

/** Open: every selected object, with a question above ten. */
async function openMany(c: NavMenuContext): Promise<void> {
  const m = c.multi!;
  if (m.items.length > MAX_OPENED && (await c.modal.confirm({ titleKey: 'nav.multi.openTitle', messageKey: 'nav.multi.openMessage', params: { count: m.items.length }, buttons: ['yes', 'no'], defaultButton: 'no' })) !== 'yes') return;
  for (const x of m.items) m.open(x);
}

const writable = (c: NavMenuContext) => !c.readOnly;
const clip = (cut: boolean) => (c: NavMenuContext) => { const items = c.multi!.items; setClip({ kind: items[0]!.kind, name: items[0]!.name, cut, items }); };

registerNavMultiRules({
  open: { enabled: () => true, run: openMany },
  delete: { visible: (c) => !c.runtime, enabled: (c) => writable(c) && !macroSession.navLocked, run: deleteMany },
  hide: { visible: (c) => !c.runtime && !!c.nav && c.multi!.here.some((x) => !isHiddenHere(c.nav!, x)), enabled: (c) => writable(c) && !!c.nav, run: (c) => { const p = hideMany(c.nav!, c.multi!.here); if (p) c.nav!.set(p); } },
  unhide: { visible: (c) => !c.runtime && !!c.nav && c.multi!.here.some((x) => isHiddenHere(c.nav!, x)), enabled: writable, run: (c) => { const p = unhideMany(c.nav!, c.multi!.here); if (p) c.nav!.set(p); } },
  addToGroup: true, // its groups (nav-menu-items.ts) add every selected object
  cut: { visible: (c) => !c.runtime, enabled: writable, run: clip(true) },
  copy: { visible: () => true, enabled: (c) => !c.system, run: clip(false) },
  paste: { visible: (c) => !c.runtime, enabled: (c) => writable(c) && canPasteObjects(), run: (c) => pasteClip(c) },
  export: true, // only its BaseCraft Database child is for several objects
  baseCraft: { visible: (c) => !c.runtime, run: async (c) => { await exportObjects(c, c.multi!.items as { kind: CopyKind; name: string }[]); } },
});
