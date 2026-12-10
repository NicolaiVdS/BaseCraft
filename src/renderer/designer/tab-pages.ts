// Pages of a tab control while designing (Access: a click on a tab shows its page; what is drawn goes onto the shown page).
// The page shown is a state of the designer, never stored. A control of a page is a child of the tab control with PageIndex = its page
// (absent = the first page, as in Form view). Page edits renumber the controls of the pages after the one that changes.
import type { ControlDef, DesignDoc } from '../../shared/design/model';
import { isValidObjectName } from '../../shared/field-types';
import { entries, mapLists, subtree } from '../../shared/design/control-tree';

export type ShownPages = Record<string, number>;

export const pageOf = (c: ControlDef): number => (typeof c.props.PageIndex === 'number' ? c.props.PageIndex : 0);
export const pagesOf = (tab: ControlDef): string[] => (Array.isArray(tab.props.Pages) ? tab.props.Pages.map(String) : []);
/** The page shown in design for `tab` (the first when none was chosen, or when the chosen one is gone). */
export const shownPage = (pages: ShownPages | undefined, tab: ControlDef): number => {
  const n = pages?.[tab.name] ?? 0;
  return n >= 0 && n < Math.max(1, pagesOf(tab).length) ? n : 0;
};
/** The properties of the page objects, parallel to Pages: Name, Visible, Enabled, StatusBarText, ControlTipText (stored only when set). A file
 *  without them reads as pages named Page1, Page2… that are visible and enabled; the caption is the Pages entry. */
export type PageProps = Record<string, unknown>;
export const pagePropsOf = (tab: ControlDef): PageProps[] => {
  const v = tab.props.PageProps;
  return pagesOf(tab).map((_, i) => (Array.isArray(v) && v[i] !== null && typeof v[i] === 'object' ? v[i] as PageProps : {}));
};
/** The name of a page: its own, else the first free `Page<n>` (a name no control and no other page has). */
export function pageName(doc: DesignDoc, tab: ControlDef, i: number): string {
  const own = pagePropsOf(tab)[i]?.Name;
  if (typeof own === 'string' && own) return own;
  const taken = new Set([...entries(doc).map((e) => e.control.name), ...pagePropsOf(tab).flatMap((p) => (typeof p.Name === 'string' ? [p.Name] : []))].map((n) => n.toLowerCase()));
  for (let n = i + 1; ; n++) if (!taken.has(`page${n}`)) return `Page${n}`;
}
/** Whether `name` is a control's, or another page's (the page `except` itself may keep its own). */
export function pageNameTaken(doc: DesignDoc, name: string, except?: { tab: string; page: number }): boolean {
  const low = name.toLowerCase();
  if (entries(doc).some((e) => e.control.name.toLowerCase() === low)) return true;
  return entries(doc).some((e) => e.control.kind === 'tabControl' && pagesOf(e.control).some((_, i) => !(except && e.control.name === except.tab && i === except.page) && pageName(doc, e.control, i).toLowerCase() === low));
}
const keepProps = (tab: ControlDef, order: (number | null)[]): PageProps[] | undefined => {
  const old = pagePropsOf(tab), out = order.map((o) => (o === null ? {} : old[o] ?? {}));
  return out.some((q) => Object.keys(q).length) ? out : undefined;
};

const withPage = (c: ControlDef, page: number): ControlDef => {
  if (pageOf(c) === page && (page > 0) === ('PageIndex' in c.props)) return c;
  const { PageIndex: _p, ...props } = c.props;
  return { ...c, props: page > 0 ? { ...props, PageIndex: page } : props };
};

/** The controls drawn and selectable: everything, but what sits on a page of a tab control that is not the shown one. */
export function shownControls(list: ControlDef[], pages: ShownPages | undefined): ControlDef[] {
  return list.flatMap((c) => [c, ...shownControls(c.kind === 'tabControl' ? (c.children ?? []).filter((k) => pageOf(k) === shownPage(pages, c)) : c.children ?? [], pages)]);
}

/** The pages to show so that the named controls are drawn (a control picked from the property sheet's list sits on a hidden page). */
export function revealing(doc: DesignDoc, pages: ShownPages | undefined, names: string[]): ShownPages | undefined {
  let out = pages;
  const walk = (list: ControlDef[], inTab: { tab: ControlDef; page: number }[]): void => {
    for (const c of list) {
      if (names.includes(c.name)) for (const t of inTab) if (shownPage(out, t.tab) !== t.page) out = { ...out, [t.tab.name]: t.page };
      if (c.kind === 'tabControl') for (const k of c.children ?? []) walk([k], [...inTab, { tab: c, page: pageOf(k) }]);
      else walk(c.children ?? [], inTab);
    }
  };
  doc.sections.forEach((s) => walk(s.controls, []));
  return out;
}

/** The topmost tab control of the section whose box holds the point (shown pages only), or null. */
export function tabAt(list: ControlDef[], pages: ShownPages | undefined, at: { x: number; y: number }): ControlDef | null {
  const hit = shownControls(list, pages).filter((c) => c.kind === 'tabControl' && at.x >= c.left && at.x <= c.left + c.width && at.y >= c.top && at.y <= c.top + c.height);
  return hit[hit.length - 1] ?? null;
}

/** New controls put on a page of the tab control. */
export const onPage = (controls: ControlDef[], page: number): ControlDef[] => controls.map((c) => withPage(c, page));

const edit = (doc: DesignDoc, tab: string, fn: (t: ControlDef, pages: string[]) => ControlDef): DesignDoc =>
  mapLists(doc, (list) => list.map((c) => (c.name === tab && c.kind === 'tabControl' ? fn(c, pagesOf(c)) : c)));
/** `from[newIndex]` = the old index of the page now at newIndex (null: a new page). */
const remap = (t: ControlDef, pages: string[], map: (i: number) => number | null, from: (number | null)[]): ControlDef => ({
  ...t, props: (({ PageProps: _old, ...rest }) => ({ ...rest, Pages: pages, ...(keepProps(t, from) ? { PageProps: keepProps(t, from) } : {}) }))(t.props),
  children: (t.children ?? []).flatMap((k) => { const n = map(pageOf(k)); return n === null ? [] : [withPage(k, n)]; }),
});

/** Insert a page at `index` (the pages from there on move one place). */
export const pageInsert = (doc: DesignDoc, tab: string, index: number, caption: string): DesignDoc => edit(doc, tab, (t, pages) => {
  const at = Math.max(0, Math.min(index, pages.length));
  return remap(t, [...pages.slice(0, at), caption, ...pages.slice(at)], (i) => (i >= at ? i + 1 : i), [...pages.map((_, i) => i).slice(0, at), null, ...pages.map((_, i) => i).slice(at)]);
});
/** Delete a page with its controls; the last page stays (a tab control has at least one). */
export const pageDelete = (doc: DesignDoc, tab: string, index: number): DesignDoc => edit(doc, tab, (t, pages) =>
  pages.length < 2 || index < 0 || index >= pages.length ? t : remap(t, pages.filter((_, i) => i !== index), (i) => (i === index ? null : i > index ? i - 1 : i), pages.map((_, i) => i).filter((i) => i !== index)));
/** Move a page to `to`: its controls go with it. */
export const pageMove = (doc: DesignDoc, tab: string, from: number, to: number): DesignDoc => edit(doc, tab, (t, pages) => {
  if (from === to || from < 0 || to < 0 || from >= pages.length || to >= pages.length) return t;
  const order = pages.map((_, i) => i);
  order.splice(to, 0, order.splice(from, 1)[0]);   // order[newIndex] = old index
  return remap(t, order.map((o) => pages[o]), (i) => order.indexOf(i), order);
});
export const pageRename = (doc: DesignDoc, tab: string, index: number, caption: string): DesignDoc => edit(doc, tab, (t, pages) =>
  index < 0 || index >= pages.length || pages[index] === caption ? t : { ...t, props: { ...t.props, Pages: pages.map((p, i) => (i === index ? caption : p)) } });
/** The names of the controls on a page (for the selection after a page is shown). */
export const namesOnPage = (tab: ControlDef, page: number): string[] => (tab.children ?? []).filter((k) => pageOf(k) === page).flatMap(subtree).map((c) => c.name);

/** A property of a page object: Caption is the Pages entry, PageIndex moves the page, the others live in PageProps. A Name no control has. */
export function setPageProp(doc: DesignDoc, tab: string, index: number, name: string, value: unknown): DesignDoc {
  if (name === 'PageIndex') return typeof value === 'number' && Number.isInteger(value) ? pageMove(doc, tab, index, Math.min(Math.max(value, 0), Number.MAX_SAFE_INTEGER)) : doc;
  if (name === 'Caption') return typeof value === 'string' ? pageRename(doc, tab, index, value) : doc;
  if (name === 'Name' && (typeof value !== 'string' || !isValidObjectName(value) || pageNameTaken(doc, value, { tab, page: index }))) return doc;
  return edit(doc, tab, (t, pages) => {
    if (index < 0 || index >= pages.length) return t;
    const all = pagePropsOf(t), mine = { ...all[index] };
    if (value === undefined || value === '' || (name === 'Visible' || name === 'Enabled') && value === true) delete mine[name]; else mine[name] = value;
    const next = all.map((q, i) => (i === index ? mine : q));
    const { PageProps: _o, ...rest } = t.props;
    return { ...t, props: next.some((q) => Object.keys(q).length) ? { ...rest, PageProps: next } : rest };
  });
}
