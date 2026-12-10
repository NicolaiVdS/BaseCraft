// The published whitelist of a web application (G2): what a browser may see and use, written by the desktop's "Publish for web" into the
// `.basecraftr` (bc_meta options.webApp) and read by the server. Deny by default: only what is listed exists for the web.
//
// A right is a list of roles: `[]` nobody, `['*']` every signed-in account, else the accounts that hold one of the roles.
// Rules written here are the server's (the browser cannot change them); rules in Python, macros and form properties are advice.

import { foldName } from './field-types';

export type Roles = string[];
export type ExportFormat = 'pdf' | 'xlsx' | 'csv' | 'xml' | 'html';
export const EXPORT_FORMATS: readonly ExportFormat[] = ['pdf', 'xlsx', 'csv', 'xml', 'html'];

export interface WebForm { name: string; roles: Roles; rights: { edit: boolean; add: boolean; delete: boolean } }
export interface WebReport { name: string; roles: Roles; export: ExportFormat[] }
export interface WebNamed { name: string; roles: Roles }
/** `writeColumns` (0.9.3): the columns a browser may write (insert or update) through this table; absent: any column the roles allow, as in every whitelist before it. Keys are never changed from the web, whatever this says. */
export interface WebTable { name: string; read: Roles; insert: Roles; update: Roles; delete: Roles; writeColumns?: string[];
  /** 0.9.3, version 2: the columns a new record may set / a change may write, when they differ; each replaces `writeColumns` for its right (absent: `writeColumns`, else any column) */
  insertColumns?: string[]; updateColumns?: string[] }
export interface WebQuery { name: string; roles: Roles; kind: 'select' | 'action' }

export interface WebApp {
  /** 1; 2 when a table lists `writeColumns`: a server that predates the list stops on it (version 1 expected) instead of serving wider than the owner chose */
  version: 1 | 2;
  title: string;
  /** null: the base's own startup form (Options > Current Database), when it is published to the account */
  startForm: string | null;
  forms: WebForm[];
  reports: WebReport[];
  macros: WebNamed[];
  modules: WebNamed[];
  tables: WebTable[];
  queries: WebQuery[];
}

export const emptyWebApp = (): WebApp => ({ version: 1, title: '', startForm: null, forms: [], reports: [], macros: [], modules: [], tables: [], queries: [] });

const MAX_ENTRIES = 5000, MAX_ROLES = 64, MAX_NAME = 255;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fail = (what: string): never => { throw new Error(`webApp: ${what}`); };
const name = (v: unknown, what: string): string => (typeof v === 'string' && v.length > 0 && v.length <= MAX_NAME ? v : fail(`${what} must be a name`));
const roles = (v: unknown, what: string): Roles => {
  if (!Array.isArray(v) || v.length > MAX_ROLES) return fail(`${what} must be a list of roles`);
  return v.map((r) => name(r, `a role of ${what}`));
};
const columns = (v: unknown): string[] => {
  if (!Array.isArray(v) || v.length > MAX_ENTRIES) return fail('writeColumns must be a list of column names');
  return v.map((c) => name(c, 'a writeColumns entry'));
};
const list = <T>(v: unknown, what: string, one: (x: Record<string, unknown>) => T): T[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > MAX_ENTRIES) return fail(`${what} must be a list`);
  return v.map((x) => (isObj(x) ? one(x) : fail(`an entry of ${what} must be an object`)));
};
const lower = foldName;

/** Strict: the server refuses to start on a whitelist it cannot read exactly (a lenient reader here would widen what is served). */
export function parseWebApp(raw: unknown): WebApp {
  if (!isObj(raw) || (raw.version !== 1 && raw.version !== 2)) return fail('version 1 expected (a whitelist that limits writable columns needs a server of 0.9.3 or later)');
  const seen = new Set<string>();
  const once = <T extends { name: string }>(kind: string, l: T[]): T[] => {
    for (const e of l) { const k = `${kind}:${lower(e.name)}`; if (seen.has(k)) fail(`${kind} ${e.name} is listed twice`); seen.add(k); }
    return l;
  };
  const app: WebApp = {
    version: 1,
    title: typeof raw.title === 'string' ? raw.title.slice(0, MAX_NAME) : '',
    startForm: raw.startForm === null || raw.startForm === undefined ? null : name(raw.startForm, 'startForm'),
    forms: once('form', list(raw.forms, 'forms', (x) => {
      const r = isObj(x.rights) ? x.rights : {};
      return { name: name(x.name, 'a form'), roles: roles(x.roles, 'a form'), rights: { edit: r.edit === true, add: r.add === true, delete: r.delete === true } };
    })),
    reports: once('report', list(raw.reports, 'reports', (x) => ({ name: name(x.name, 'a report'), roles: roles(x.roles, 'a report'),
      export: (Array.isArray(x.export) ? x.export : []).map((f) => ((EXPORT_FORMATS as readonly unknown[]).includes(f) ? (f as ExportFormat) : fail('an export format is pdf, xlsx, csv, xml or html'))) }))),
    macros: once('macro', list(raw.macros, 'macros', (x) => ({ name: name(x.name, 'a macro'), roles: roles(x.roles, 'a macro') }))),
    modules: once('module', list(raw.modules, 'modules', (x) => ({ name: name(x.name, 'a module'), roles: roles(x.roles, 'a module') }))),
    tables: once('table', list(raw.tables, 'tables', (x) => ({ name: name(x.name, 'a table'), read: roles(x.read, 'read'), insert: roles(x.insert ?? [], 'insert'),
      update: roles(x.update ?? [], 'update'), delete: roles(x.delete ?? [], 'delete'),
      ...(['writeColumns', 'insertColumns', 'updateColumns'] as const).flatMap((k) => (x[k] === undefined ? [] : [[k, columns(x[k])] as const])).reduce((o, [k, v]) => ({ ...o, [k]: v }), {}) }))),
    queries: once('query', list(raw.queries, 'queries', (x) => ({ name: name(x.name, 'a query'), roles: roles(x.roles, 'a query'),
      kind: x.kind === 'select' || x.kind === 'action' ? x.kind : fail('a query is select or action') }))),
  };
  if (app.tables.some((t) => t.writeColumns !== undefined || t.insertColumns !== undefined || t.updateColumns !== undefined)) app.version = 2;
  if (app.startForm !== null && !app.forms.some((f) => lower(f.name) === lower(app.startForm!))) fail('startForm is not a published form');
  return app;
}

/** Who may: `'*'` any account, else one shared role. Names compare without case (as BaseCraft's object names do). */
export const holds = (granted: Roles, mine: readonly string[]): boolean => granted.includes('*') || granted.some((g) => mine.some((m) => lower(m) === lower(g)));
/** The columns a browser may write for a right (`insert`: a new record; `update`: a change; none named: the common list). undefined: any column. */
export const columnList = (t: WebTable, right?: 'insert' | 'update'): string[] | undefined => (right === 'insert' ? t.insertColumns : right === 'update' ? t.updateColumns : undefined) ?? t.writeColumns;
/** May a browser write this column of the table, for that right? (no list: yes.) */
export const columnWritable = (t: WebTable, column: string, right?: 'insert' | 'update'): boolean => { const l = columnList(t, right); return l === undefined || l.some((c) => lower(c) === lower(column)); };
export const sameName = (a: string, b: string): boolean => lower(a) === lower(b);
export const find = <T extends { name: string }>(l: readonly T[], n: string): T | undefined => l.find((e) => sameName(e.name, n));
