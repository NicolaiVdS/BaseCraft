// "Publish for web" (G2): the whitelist of what a browser may see and use, edited as one table per object kind. The pure rules
// (what an object needs, the default list, the checks) are in web-publish.ts; this is only the form. Resolves with the list, or null.
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../bridge';
import { publishedServerTables } from '../../shared/serve';
import type { ModalApi } from '../shell/Modal';
import { EXPORT_FORMATS, emptyWebApp, parseWebApp, sameName, type ExportFormat, type WebApp } from '../../shared/web-app';
import type { DepKind } from './dependencies';
import { loadDepWorld } from './load-world';
import { closure, defaultApp, readiness, type WebWorld } from './web-publish';
import { unionRoles } from './web-convert';
import type { ReadyWorld } from './web-ready';
import { ConstraintsPanel, WebReadyPanel, loadReadyWorld } from './WebReadyPanel';
import './database-tools.css';

type Kind = DepKind | 'module';
const KINDS: Kind[] = ['form', 'report', 'macro', 'module', 'table', 'query'];
interface Entry { on: boolean; roles: string; fmts: ExportFormat[]; keep: { rights: { edit: boolean; add: boolean; delete: boolean }; more: string[][]; qkind: 'select' | 'action' } }
type Entries = Record<string, Entry>;
const key = (k: Kind, name: string) => `${k}:${name}`;
const listOf = (app: WebApp, k: Kind): { name: string }[] => ({ form: app.forms, report: app.reports, macro: app.macros, module: app.modules, table: app.tables, query: app.queries })[k];
const namesOf = (w: WebWorld, k: Kind): string[] => (k === 'table' ? w.tables : k === 'module' ? w.modules.map((m) => m.name) : w.objects.filter((o) => o.kind === k).map((o) => o.name));
const parseRoles = (s: string): string[] => s.split(',').map((r) => r.trim()).filter(Boolean);

export async function loadWebWorld(): Promise<ReadyWorld> {
  const world = await loadDepWorld(api);
  const mods = (await api.objects.list('module')).map((m) => m.name);
  const modules = await Promise.all(mods.map(async (name) => {
    const def = await api.objects.get('module', name).then((x) => x.definition as { source?: unknown }, () => null);
    return { name, source: typeof def?.source === 'string' ? def.source : '' };
  }));
  return loadReadyWorld({ ...world, modules });
}

/** The entries of every object of the base: those in `app` are on, with their roles; the others off. */
function toEntries(world: WebWorld, app: WebApp): Entries {
  const out: Entries = {};
  for (const k of KINDS) for (const name of namesOf(world, k)) {
    const e = listOf(app, k).find((x) => sameName(x.name, name)) as Record<string, unknown> | undefined;
    const roles = (e ? (k === 'table' ? e.read : e.roles) : ['*']) as string[];
    out[key(k, name)] = { on: !!e, roles: roles.join(', '), fmts: (e?.export as ExportFormat[] | undefined) ?? ['pdf'],
      keep: { rights: (e?.rights as Entry['keep']['rights'] | undefined) ?? { edit: false, add: false, delete: false },
        more: k === 'table' && e ? [e.insert, e.update, e.delete] as string[][] : [[], [], []], qkind: (e?.kind as 'select' | 'action' | undefined) ?? (defaultApp(world).queries.find((q) => sameName(q.name, name))?.kind ?? 'select') } };
  }
  return out;
}

function toApp(world: WebWorld, entries: Entries, title: string, startForm: string): WebApp {
  const on = (k: Kind) => namesOf(world, k).map((name) => ({ name, e: entries[key(k, name)]! })).filter((x) => x.e.on);
  return {
    ...emptyWebApp(), title, startForm: startForm || null,
    forms: on('form').map(({ name, e }) => ({ name, roles: parseRoles(e.roles), rights: e.keep.rights })),
    reports: on('report').map(({ name, e }) => ({ name, roles: parseRoles(e.roles), export: EXPORT_FORMATS.filter((f) => e.fmts.includes(f)) })),
    macros: on('macro').map(({ name, e }) => ({ name, roles: parseRoles(e.roles) })),
    modules: on('module').map(({ name, e }) => ({ name, roles: parseRoles(e.roles) })),
    tables: on('table').map(({ name, e }) => ({ name, read: parseRoles(e.roles), insert: e.keep.more[0]!, update: e.keep.more[1]!, delete: e.keep.more[2]! })),
    queries: on('query').map(({ name, e }) => ({ name, roles: parseRoles(e.roles), kind: e.keep.qkind })),
  };
}

export async function publishWebDialog(modal: ModalApi, current: WebApp | null, opts: { serve?: boolean } = {}): Promise<WebApp | null> {
  const [world, startup] = await Promise.all([loadWebWorld(), api.base.startup()]);
  return modal.custom<WebApp>((close) => <PublishWebView world={world} baseStart={startup.startupForm} initial={current ?? defaultApp(world)} onDone={close} serve={!!opts.serve} />, { titleKey: 'webpublish.dialogTitle' });
}

function PublishWebView({ world: first, baseStart, initial, onDone, serve }: { world: ReadyWorld; baseStart: string; initial: WebApp; onDone(a: WebApp | null): void; serve: boolean }) {
  const { t } = useTranslation();
  const [world, setWorld] = useState<ReadyWorld>(first);
  const [entries, setEntries] = useState<Entries>(() => toEntries(world, initial));
  const [title, setTitle] = useState(initial.title);
  const [startForm, setStartForm] = useState(initial.startForm ?? '');
  const set = (k: Kind, name: string, patch: Partial<Entry>) => setEntries((x) => ({ ...x, [key(k, name)]: { ...x[key(k, name)]!, ...patch } }));
  const app = useMemo(() => toApp(world, entries, title, startForm), [world, entries, title, startForm]);
  const issues = useMemo(() => readiness(world, app, serve), [world, app, serve]);
  const ownStart = app.forms.find((f) => sameName(f.name, baseStart)); // what the browsers open when none is chosen here
  const blocked = issues.some((i) => i.level === 'error');
  const addRequired = () => {
    const picked = (['form', 'report', 'macro', 'query'] as const).flatMap((k) => listOf(app, k).map((e) => ({ kind: k, name: e.name })));
    // what is added is for the roles of the objects that need it, not for everybody (a manager's form must not open its table to every account)
    setEntries((x) => {
      const n = { ...x };
      const wanted = picked.flatMap((r) => (n[key(r.kind, r.name)]?.roles ?? '').split(',').map((v) => v.trim()).filter(Boolean));
      const roles = wanted.length === 0 || wanted.includes('*') ? '*' : [...new Set(wanted)].join(', ');
      for (const r of closure(world, picked)) {
        const e = n[key(r.kind, r.name)];
        // a query that changes data is never opened to every account by this button: the check below goes on naming it, until it is ticked by hand or its macro has a role
        if (e && !e.on && !(r.kind === 'query' && e.keep.qkind === 'action' && roles === '*')) n[key(r.kind, r.name)] = { ...e, on: true, roles };
      }
      return n;
    });
  };
  // opened from Serve on the network: the browsers reach server-linked tables with this PC's connection (the server's per-user rules do not apply)
  const serverTables = useMemo(() => (serve ? publishedServerTables(app.tables, [...(world.serverTables ?? []), ...(world.odbcTables ?? [])]) : []), [serve, app, world]);
  const detail = (i: (typeof issues)[number]): string => (i.code === 'needs' ? `${t(`webpublish.kind.${i.detail.split(':')[0]}`)} “${i.detail.slice(i.detail.indexOf(':') + 1)}”` : i.detail);
  const publish = () => { try { onDone(parseWebApp(app)); } catch { /* an unreadable name or role: the checks above name the cause */ } };
  return (
    <div className="dbt dbt-web" data-testid="publish-web-dialog">
      <p className="muted">{t('webpublish.intro')}</p>
      <div className="dbt-opts">
        <label>{t('webpublish.appTitle')} <input type="text" data-testid="pw-title" data-autofocus value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label>{t('webpublish.startForm')}
          <select data-testid="pw-start" value={startForm} onChange={(e) => setStartForm(e.target.value)}>
            <option value="">{ownStart ? t('webpublish.baseStartForm', { name: ownStart.name }) : t('webpublish.noStartForm')}</option>
            {app.forms.map((f) => <option key={f.name} value={f.name}>{f.name}</option>)}
          </select>
        </label>
      </div>
      <div className="dbt-picks">
        {KINDS.map((k) => {
          const names = namesOf(world, k);
          if (!names.length) return null;
          return (
            <section key={k} data-testid={`pw-section-${k}`}>
              <h3>{t(`webpublish.kind.${k}`)}</h3>
              <table className="dbt-table">
                <thead><tr><th>{t('webpublish.published')}</th><th>{t('webpublish.name')}</th><th title={t('webpublish.rolesHint')}>{t('webpublish.roles')}</th>{k === 'report' && <th>{t('webpublish.formats')}</th>}</tr></thead>
                <tbody>
                  {names.map((name) => {
                    const e = entries[key(k, name)]!;
                    return (
                      <tr key={name}>
                        <td><input type="checkbox" data-testid={`pw-on-${k}-${name}`} aria-label={`${t('webpublish.published')} ${name}`} checked={e.on} onChange={(ev) => set(k, name, { on: ev.target.checked })} /></td>
                        <td>{name}</td>
                        <td><input type="text" data-testid={`pw-roles-${k}-${name}`} aria-label={`${t('webpublish.roles')} ${name}`} title={t('webpublish.rolesHint')} value={e.roles} disabled={!e.on} onChange={(ev) => set(k, name, { roles: ev.target.value })} /></td>
                        {k === 'report' && <td>{EXPORT_FORMATS.map((f) => (
                          <label key={f} className="dbt-fmt"><input type="checkbox" data-testid={`pw-fmt-${name}-${f}`} checked={e.fmts.includes(f)} disabled={!e.on}
                            onChange={(ev) => set(k, name, { fmts: ev.target.checked ? [...e.fmts, f] : e.fmts.filter((x) => x !== f) })} />{f}</label>))}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          );
        })}
      </div>
      <p className="muted">{t('webpublish.rolesHint')}</p>
      {serverTables.length > 0 && <p className="dbt-issue dbt-warning" data-testid="pw-server-tables">{t('serve.serverTables', { tables: serverTables.join(', ') })}</p>}
      <p className="muted" data-testid="pw-action-note">{t('webpublish.actionNote')}</p>
      <WebReadyPanel world={world} app={app} onChanged={async (run) => {
        const w = await loadWebWorld();
        setWorld(w);
        // a saved query that converted objects now run is published to their roles, beside those it already had; the entries of the others stay as they are
        setEntries((x) => {
          const n = { ...toEntries(w, emptyWebApp()), ...x };
          for (const q of run) {
            const e = n[key('query', q.name)]!;
            n[key('query', q.name)] = { ...e, on: true, roles: (e.on ? unionRoles(parseRoles(e.roles), q.roles) : q.roles).join(', '), keep: { ...e.keep, qkind: q.kind } };
          }
          return n;
        });
      }} />
      <ConstraintsPanel world={world} app={app} />
      <section data-testid="pw-issues">
        <h3>{t('webpublish.checks')}</h3>
        {issues.length === 0 ? <p className="muted" data-testid="pw-no-issues">{t('webpublish.noIssues')}</p> : (
          <ul className="dbt-list">
            {issues.map((i, n) => (
              <li key={n} data-testid={`pw-issue-${i.level}-${i.code}-${i.object.name}`} className={`dbt-issue dbt-${i.level}`}>
                <strong>{t(`webpublish.level.${i.level}`)}</strong> {t(`webpublish.issue.${i.code}`, { name: i.object.name, what: detail(i), detail: detail(i) })}
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="modal-buttons">
        <button type="button" className="btn" data-testid="pw-closure" onClick={addRequired}>{t('webpublish.addRequired')}</button>
        <button type="button" className="btn" data-testid="pw-cancel" onClick={() => onDone(null)}>{t('webpublish.cancel')}</button>
        <button type="button" className="btn btn-primary" data-testid="pw-publish" disabled={blocked} onClick={publish}>{t('webpublish.publish')}</button>
      </div>
    </div>
  );
}
