// "Publish for web": the rights a browser has over the data (M25), and the roles a required object needs (web-V01). Pure module.
// The whitelist keeps table rights by role (read, insert, update, delete), the forms' rights as a boundary, and optionally the columns a browser may write.
// Everything here only PROPOSES; the owner sees it before it is accepted, and what is ticked is what the server enforces (src/server/authorize.ts).
import type { ControlDef } from '../../shared/design/model';
import { effectiveProp } from '../../shared/design/properties';
import { sameName } from '../../shared/field-types';
import { columnList, columnWritable, type Roles, type WebApp } from '../../shared/web-app';
import { rawRefs, type DepRef } from './dependencies';
import { closure, tablesOfQuery, type WebIssue, type WebWorld } from './web-publish';
import type { ReadyWorld } from './web-ready';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const key = (r: DepRef) => `${r.kind}:${r.name.toLowerCase()}`;

/** Roles added together: a `*` absorbs the others; none stays none. */
export const addRoles = (a: Roles, b: Roles): Roles => (a.includes('*') || b.includes('*') ? ['*'] : [...new Set([...a, ...b])]);
/** Do the roles `w` give nothing more than `n` does? (`*` is everybody.) */
export const coveredBy = (w: Roles, n: Roles): boolean => n.includes('*') || (!w.includes('*') && w.every((r) => n.some((x) => sameName(x, r))));

export interface FormUse {
  source: { kind: 'table' | 'query'; name: string } | null;
  /** what the form's own properties allow (Allow Additions, Allow Edits, Allow Deletions): edit also needs a bound control that is not locked; a Data Entry form only adds */
  rights: { add: boolean; edit: boolean; delete: boolean };
  /** the fields of the bound controls a user can type into: not locked, not disabled, not hidden (nor on a hidden section or page) */
  columns: string[];
  /** its subform controls that can be reached: the form shown and the child fields that link it (written when a record is added there) */
  subforms: { form: string; link: string[] }[];
}

const TYPED = ['textBox', 'checkBox', 'optionGroup', 'comboBox', 'listBox', 'toggleButton', 'attachment'];

/** What a published form really uses of its record source, read from its stored design. */
export function formUse(def: unknown): FormUse {
  const d = isObj(def) ? def : {};
  const rs = isObj(d.recordSource) ? d.recordSource : null;
  const source = rs && (rs.kind === 'table' || rs.kind === 'query') && str(rs.name) ? { kind: rs.kind as 'table' | 'query', name: str(rs.name) } : null;
  const props = isObj(d.props) ? d.props : {};
  const on = (n: string) => effectiveProp(props, n, 'form') !== false;
  const columns: string[] = [];
  const subforms: FormUse['subforms'] = [];
  // `off`: this control, its page or its section cannot be used (hidden or disabled): nothing it is bound to can be typed
  const walk = (list: ControlDef[], off: boolean) => {
    for (const c of list) {
      const p = c.props as Record<string, unknown>;
      const here = off || p.Visible === false || p.Enabled === false;
      if (c.kind === 'subform' && str(p.SourceObject) && !here) subforms.push({ form: str(p.SourceObject).trim(), link: str(p.LinkChildFields).split(/[;,]/).map((x) => x.trim()).filter(Boolean) });
      const src = str(p.ControlSource);
      if (src !== '' && !src.startsWith('=') && TYPED.includes(c.kind) && p.Locked !== true && !here && !columns.some((x) => sameName(x, src))) columns.push(src);
      walk(c.children ?? [], here);
    }
  };
  for (const s of Array.isArray(d.sections) ? d.sections : []) if (isObj(s) && Array.isArray(s.controls)) walk(s.controls as ControlDef[], isObj(s.props) && s.props.Visible === false);
  const dataEntry = effectiveProp(props, 'DataEntry', 'form') === true;
  const typed = source !== null && columns.length > 0;
  return { source, rights: { add: source !== null && on('AllowAdditions'), edit: typed && !dataEntry && on('AllowEdits'), delete: source !== null && !dataEntry && on('AllowDeletions') }, columns, subforms };
}

/** Is this form opened by macros only, and read only each time? Only what the macros say is read: a form that anything else names (a subform, a navigation target, Python code,
 *  the start form) can be opened as it is, so it is not told apart. */
export function openedReadOnly(world: WebWorld, app: WebApp, name: string): boolean {
  const modes: string[] = [];
  const scan = (items: unknown) => {
    if (!Array.isArray(items)) return;
    for (const i of items) {
      if (!isObj(i)) continue;
      if (i.k === 'action') { if (str(i.action) === 'OpenForm' && isObj(i.args) && sameName(str(i.args.FormName), name)) modes.push(str(i.args.DataMode)); }
      else { scan(i.items); scan(i.else); for (const b of Array.isArray(i.branches) ? i.branches : []) scan(isObj(b) ? b.items : null); }
    }
  };
  for (const o of world.objects) if (o.kind === 'macro' && isObj(o.definition)) scan(o.definition.items);
  if (!modes.length || modes.some((m) => m !== 'readOnly')) return false;
  if (app.startForm !== null && sameName(app.startForm, name)) return false;
  const other = world.objects.some((o) => o.kind === 'form' && !sameName(o.name, name) && rawRefs(o).some((r) => r.kinds.includes('form') && sameName(r.name, name)));
  return !other && !world.modules.some((m) => m.source.toLowerCase().includes(name.toLowerCase()));
}

const objectOf = (world: WebWorld, r: DepRef) => world.objects.find((o) => o.kind === r.kind && sameName(o.name, r.name));
const rolesOf = (app: WebApp, r: DepRef): Roles | undefined => {
  const l = r.kind === 'form' ? app.forms : r.kind === 'report' ? app.reports : r.kind === 'macro' ? app.macros : r.kind === 'query' ? app.queries : undefined;
  return l?.find((e) => sameName(e.name, r.name))?.roles;
};

/** For each object that published forms, reports, macros and queries need (along the chain: a form needs its subform, which needs its table), the roles of THOSE that need it,
 *  keyed `kind:name` in lower case. An object nothing published reaches is not in the map. A published root is not given its own roles, only those of what reaches it. */
export function neededRoles(world: WebWorld, app: WebApp): Map<string, Roles> {
  const out = new Map<string, Roles>();
  const roots: DepRef[] = (['form', 'report', 'macro', 'query'] as const).flatMap((k) => (k === 'form' ? app.forms : k === 'report' ? app.reports : k === 'macro' ? app.macros : app.queries).map((e) => ({ kind: k, name: e.name })));
  for (const root of roots) {
    const roles = rolesOf(app, root) ?? [];
    for (const r of closure(world, [root])) {
      if (r.kind === root.kind && sameName(r.name, root.name)) continue;
      out.set(key(r), addRoles(out.get(key(r)) ?? [], roles));
    }
  }
  return out;
}

export interface Wider { table: string; roles: Roles; needed: Roles }
/** The published tables whose read roles are wider than the roles of the published objects that need them (a manager's form must not open its table to every account).
 *  A table nothing published needs is the owner's own choice: not listed. */
export function widerThanNeeded(world: WebWorld, app: WebApp): Wider[] {
  const need = neededRoles(world, app);
  return app.tables.flatMap((t) => {
    const n = need.get(key({ kind: 'table', name: t.name }));
    return n && !coveredBy(t.read, n) ? [{ table: t.name, roles: t.read, needed: n }] : [];
  });
}

export interface TableProposal { name: string; /** the table is not published yet: its read roles are the ones given */ publish: boolean; read: Roles; insert: Roles; update: Roles; delete: Roles;
  /** the columns a new record may set, and those a change may write: what the unlocked, visible controls of the forms that add, or change, write there; never "all" */
  insertColumns: string[]; updateColumns: string[];
  /** columns the forms write that the table's list now refuses: the proposal does not widen a list that was narrower */ kept?: string[] }
/** A form the proposal gives nothing to, and why: its query is not one the application writes through, or macros open it read only. */
export interface Skipped { form: string; why: 'query' | 'readOnlyMacros' }
/** A table that has write rights today and that no published form uses: Accept leaves it as it is, or removes those rights when asked. */
export interface Unused { name: string; insert: Roles; update: Roles; delete: Roles }
export interface Proposal { forms: { name: string; rights: { add: boolean; edit: boolean; delete: boolean } }[]; tables: TableProposal[]; skipped: Skipped[]; unused: Unused[] }

/** The rights that the published forms really use: each form's Allow Additions / Edits / Deletions (edit: some control the user can type into; a Data Entry form only adds), and for
 *  the tables their record sources name, the roles of the forms that add, change or delete there and the columns their controls write, one list for Add and one for Change.
 *  A form on a query is read as the application writes through it (`world.sources`, from `describe`): its key table gets Add and Delete, the tables that own a bound column get
 *  Change with those columns only; a query the application cannot write gives nothing. Columns that have a default value are not added: the data process gives them to a record. */
export function proposeRights(world: ReadyWorld, app: WebApp): Proposal {
  const uses = app.forms.map((f) => ({ f, use: formUse(objectOf(world, { kind: 'form', name: f.name })?.definition) }));
  const skipped: Skipped[] = [];
  const given = (u: (typeof uses)[number]): FormUse['rights'] => {
    if (!u.use.source) return u.use.rights;
    if (openedReadOnly(world, app, u.f.name)) { skipped.push({ form: u.f.name, why: 'readOnlyMacros' }); return { add: false, edit: false, delete: false }; }
    if (u.use.source.kind === 'query' && !writePlan(world, u.use.source.name)) { skipped.push({ form: u.f.name, why: 'query' }); return { add: false, edit: false, delete: false }; }
    return u.use.rights;
  };
  const rights = new Map(uses.map((u) => [u.f.name.toLowerCase(), given(u)]));
  const byForm = new Map(uses.map((u) => [u.f.name.toLowerCase(), u]));
  const tables = new Map<string, TableProposal & { ins: Set<string>; upd: Set<string> }>();
  const slot = (name: string, roles: Roles) => {
    const real = world.tables.find((t) => sameName(t, name)) ?? name;
    if (!tables.has(real.toLowerCase())) {
      const e = app.tables.find((x) => sameName(x.name, real));
      tables.set(real.toLowerCase(), { name: real, publish: !e, read: e?.read ?? [], insert: [], update: [], delete: [], insertColumns: [], updateColumns: [], ins: new Set(), upd: new Set() });
    }
    const t = tables.get(real.toLowerCase())!;
    if (t.publish) t.read = addRoles(t.read, roles);
    return t;
  };
  for (const u of uses) {
    const { f, use } = u, r = rights.get(f.name.toLowerCase())!;
    if (!use.source || !(r.add || r.edit || r.delete)) continue;
    if (use.source.kind === 'table') {
      const t = slot(use.source.name, f.roles);
      if (r.add) { t.insert = addRoles(t.insert, f.roles); use.columns.forEach((c) => t.ins.add(c)); }
      if (r.edit) { t.update = addRoles(t.update, f.roles); use.columns.forEach((c) => t.upd.add(c)); }
      if (r.delete) t.delete = addRoles(t.delete, f.roles);
      continue;
    }
    const plan = writePlan(world, use.source.name)!;
    const owner = (c: string) => plan.fields.find((x) => sameName(x.name, c))?.origin;
    const key = plan.tables[0]!;
    if (r.add) slot(key, f.roles).insert = addRoles(slot(key, f.roles).insert, f.roles);
    if (r.delete) slot(key, f.roles).delete = addRoles(slot(key, f.roles).delete, f.roles);
    for (const c of use.columns) {
      const o = owner(c);
      if (!o) continue;   // a calculation: nothing to write
      const t = slot(o.table, f.roles), isKey = sameName(o.table, key);
      // the key table's row is added by Add and changed by Change; a one table's row is only changed (also when the record is new)
      if (r.add && isKey) t.ins.add(o.field);
      if ((r.edit && isKey) || (!isKey && (r.add || r.edit))) { t.update = addRoles(t.update, f.roles); t.upd.add(o.field); }
    }
  }
  // a subform's link fields are set when a record is added in it
  for (const { use } of uses) for (const s of use.subforms) {
    const child = byForm.get(s.form.toLowerCase());
    if (child?.use.source?.kind === 'table' && rights.get(child.f.name.toLowerCase())!.add) for (const c of s.link) slot(child.use.source.name, child.f.roles).ins.add(c);
  }
  const field = (t: string, n: string) => (world.columns?.[t] ?? []).find((c) => sameName(c, n)) ?? n;
  const out: TableProposal[] = [...tables.values()].filter((t) => t.insert.length || t.update.length || t.delete.length).map(({ ins, upd, ...t }) => {
    const now = app.tables.find((x) => sameName(x.name, t.name));
    // a list that was narrower is not widened: the columns it refuses stay out, and are named
    const limit = (cols: Set<string>, roles: Roles, list: string[] | undefined) => {
      const want = roles.length ? [...cols].map((c) => field(t.name, c)) : [];
      return { keep: list ? want.filter((c) => list.some((x) => sameName(x, c))) : want, out: list ? want.filter((c) => !list.some((x) => sameName(x, c))) : [] };
    };
    const i = limit(ins, t.insert, now && columnList(now, 'insert')), u = limit(upd, t.update, now && columnList(now, 'update'));
    const kept = [...new Set([...i.out, ...u.out])];
    return { ...t, insertColumns: i.keep, updateColumns: u.keep, ...(kept.length ? { kept } : {}) };
  });
  const unused: Unused[] = app.tables.filter((t) => (t.insert.length || t.update.length || t.delete.length) && !out.some((x) => sameName(x.name, t.name))).map((t) => ({ name: t.name, insert: t.insert, update: t.update, delete: t.delete }));
  return { forms: uses.map((u) => ({ name: u.f.name, rights: rights.get(u.f.name.toLowerCase())! })), tables: out, skipped, unused };
}

/** The tables a query is written through, key table first, and which table each column of it belongs to; undefined when the application cannot write through it (or it is not known). */
function writePlan(world: ReadyWorld, query: string): { tables: string[]; fields: { name: string; origin?: { table: string; field: string } }[] } | undefined {
  const i = world.sources?.[query.toLowerCase()];
  if (!i || !i.updatable) return undefined;
  const tables = (i.tables ?? (i.keyTable ? [{ table: i.keyTable }] : [])).map((x) => x.table);
  return tables.length ? { tables, fields: i.fields } : undefined;
}

/** What the rights published do not add up to (warnings): a write role the table's read roles do not cover (it can read nobody it writes for), a form that offers a write its table
 *  refuses to its roles (the page would show the button and the server would refuse), a form whose controls write a column the table does not list. */
export function rightsIssues(world: WebWorld, app: WebApp): WebIssue[] {
  const out: WebIssue[] = [];
  const add = (code: string, object: WebIssue['object'], detail: string) => out.push({ level: 'warning', code, object, detail });
  for (const t of app.tables) if (!coveredBy(addRoles(addRoles(t.insert, t.update), t.delete), t.read)) add('writeBeyondRead', { kind: 'table', name: t.name }, '');
  for (const f of app.forms) {
    const use = formUse(objectOf(world, { kind: 'form', name: f.name })?.definition);
    if (!use.source || !(f.rights.add || f.rights.edit || f.rights.delete)) continue;
    const names = use.source.kind === 'table' ? [use.source.name] : tablesOfQuery(world, objectOf(world, { kind: 'query', name: use.source.name }) ?? { kind: 'query', name: use.source.name, definition: null });
    for (const n of names) {
      const t = app.tables.find((x) => sameName(x.name, n));
      for (const [right, on, roles] of [['add', f.rights.add, t?.insert], ['edit', f.rights.edit, t?.update], ['delete', f.rights.delete, t?.delete]] as const) {
        if (on && !coveredBy(f.roles, roles ?? [])) add(`formNeeds${right === 'add' ? 'Add' : right === 'edit' ? 'Edit' : 'Delete'}`, { kind: 'form', name: f.name }, n);
      }
      if (t && use.source.kind === 'table' && (f.rights.add || f.rights.edit)) {
        const bad = use.columns.filter((c) => (f.rights.add && !columnWritable(t, c, 'insert')) || (f.rights.edit && !columnWritable(t, c, 'update')));
        if (bad.length) add('columnNotWritable', { kind: 'form', name: f.name }, `${t.name}: ${bad.join(', ')}`);
      }
    }
  }
  return out;
}
