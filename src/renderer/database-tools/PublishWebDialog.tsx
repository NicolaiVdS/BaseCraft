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
import { neededRoles, proposeRights, rightsIssues, widerThanNeeded, type Proposal } from './web-rights';
import type { ReadyWorld } from './web-ready';
import { ConstraintsPanel, WebReadyPanel, loadReadyWorld } from './WebReadyPanel';
import './database-tools.css';

type Kind = DepKind | 'module';
const KINDS: Kind[] = ['form', 'report', 'macro', 'module', 'table', 'query'];
/** `w`: the roles that may add, change and delete (texts; `keep.more` the lists they came from: a text that was not edited gives its list back as it was); `cols`: the columns a browser may write (to add, or both when `ucols` is undefined), null for all; `ucols`: the columns a change may write when they differ from the adding ones */
interface Entry { on: boolean; roles: string; fmts: ExportFormat[]; w: [string, string, string]; cols: string[] | null; ucols?: string[] | null; keep: { rights: { edit: boolean; add: boolean; delete: boolean }; more: string[][]; qkind: 'select' | 'action' } }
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
    const more = k === 'table' && e ? [e.insert, e.update, e.delete] as string[][] : [[], [], []];
    out[key(k, name)] = { on: !!e, roles: roles.join(', '), fmts: (e?.export as ExportFormat[] | undefined) ?? ['pdf'], w: more.map((r) => r.join(', ')) as Entry['w'], cols: ((e?.insertColumns ?? e?.writeColumns) as string[] | undefined) ?? null, ...(e?.insertColumns !== undefined || e?.updateColumns !== undefined ? { ucols: ((e.updateColumns ?? e.writeColumns) as string[] | undefined) ?? null } : {}),
      keep: { rights: (e?.rights as Entry['keep']['rights'] | undefined) ?? { edit: false, add: false, delete: false },
        more, qkind: (e?.kind as 'select' | 'action' | undefined) ?? (defaultApp(world).queries.find((q) => sameName(q.name, name))?.kind ?? 'select') } };
  }
  return out;
}

const rolesOut = (text: string, orig: string[]): string[] => (text === orig.join(', ') ? orig : parseRoles(text));

function toApp(world: ReadyWorld, entries: Entries, title: string, startForm: string): WebApp {
  const on = (k: Kind) => namesOf(world, k).map((name) => ({ name, e: entries[key(k, name)]! })).filter((x) => x.e.on);
  return {
    ...emptyWebApp(), title, startForm: startForm || null,
    forms: on('form').map(({ name, e }) => ({ name, roles: parseRoles(e.roles), rights: e.keep.rights })),
    reports: on('report').map(({ name, e }) => ({ name, roles: parseRoles(e.roles), export: EXPORT_FORMATS.filter((f) => e.fmts.includes(f)) })),
    macros: on('macro').map(({ name, e }) => ({ name, roles: parseRoles(e.roles) })),
    modules: on('module').map(({ name, e }) => ({ name, roles: parseRoles(e.roles) })),
    tables: on('table').map(({ name, e }) => {
      // a column with a default value is not added here: the data process gives a new record its defaults
      const lists = e.ucols === undefined ? (e.cols ? { writeColumns: e.cols } : {}) : { ...(e.cols ? { insertColumns: e.cols } : {}), ...(e.ucols ? { updateColumns: e.ucols } : {}) };
      return { name, read: parseRoles(e.roles), insert: rolesOut(e.w[0], e.keep.more[0]!), update: rolesOut(e.w[1], e.keep.more[1]!), delete: rolesOut(e.w[2], e.keep.more[2]!), ...lists };
    }),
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
  const issues = useMemo(() => [...readiness(world, app, serve), ...rightsIssues(world, app)], [world, app, serve]);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const wider = useMemo(() => widerThanNeeded(world, app), [world, app]);
  const isOn = (e: Entry, i: 0 | 1 | 2) => parseRoles(e.w[i]).length > 0;
  /** ticking a right gives it to the roles that may read (the owner can narrow them); unticking gives it to nobody */
  const [noReader, setNoReader] = useState<string | null>(null);
  const tick = (name: string, i: 0 | 1 | 2, on: boolean) => {
    const e = entries[key('table', name)]!;
    // nobody may read it: a right given to "the roles that may read" would be given to nobody, or (as an empty list was once read) to everybody; none is given until a reader is named
    if (on && !e.roles.trim()) { setNoReader(name); return; }
    setNoReader(null);
    set('table', name, { w: e.w.map((x, j) => (j === i ? (on ? e.roles.trim() : '') : x)) as Entry['w'] });
  };
  const setWrite = (name: string, i: 0 | 1 | 2, v: string) => { const e = entries[key('table', name)]!; set('table', name, { w: e.w.map((x, j) => (j === i ? v : x)) as Entry['w'] }); };
  /** `which`: the list of Add (and of both while they are one) or the list of Change */
  const toggleColumn = (name: string, all: string[], c: string, on: boolean, which: 'cols' | 'ucols' = 'cols') => {
    const e = entries[key('table', name)]!;
    const next = ((which === 'cols' ? e.cols : e.ucols) ?? all).filter((x) => !sameName(x, c)).concat(on ? [c] : []);
    set('table', name, { [which]: all.every((a) => next.some((x) => sameName(x, a))) ? null : next });
  };
  const splitColumns = (name: string, on: boolean) => { const e = entries[key('table', name)]!; set('table', name, on ? { ucols: e.cols } : { ucols: undefined }); };
  const propose = () => setProposal(proposeRights(world, app));
  const accept = (removeUnused: boolean) => {
    if (!proposal) return;
    setEntries((x) => {
      const n = { ...x };
      for (const f of proposal.forms) { const e = n[key('form', f.name)]; if (e) n[key('form', f.name)] = { ...e, keep: { ...e.keep, rights: { edit: f.rights.edit, add: f.rights.add, delete: f.rights.delete } } }; }
      for (const t of proposal.tables) {
        const e = n[key('table', t.name)];
        if (!e) continue;
        const roles = t.publish ? t.read.join(', ') : e.roles;
        // one list when Add and Change write the same columns (or only one of them is given), else one each; never "all columns"
        const split = t.insert.length > 0 && t.update.length > 0 && !(t.insertColumns.length === t.updateColumns.length && t.insertColumns.every((c) => t.updateColumns.some((u) => sameName(u, c))));
        const cols = t.update.length && !t.insert.length ? t.updateColumns : t.insertColumns;
        n[key('table', t.name)] = { ...e, on: true, roles, w: [t.insert.join(', '), t.update.join(', '), t.delete.join(', ')], cols, ucols: split ? t.updateColumns : undefined };
      }
      if (removeUnused) for (const u of proposal.unused) { const e = n[key('table', u.name)]; if (e) n[key('table', u.name)] = { ...e, w: ['', '', ''] }; }
      return n;
    });
    setProposal(null);
  };
  const narrow = () => setEntries((x) => { const n = { ...x }; for (const w of wider) { const e = n[key('table', w.table)]; if (e) n[key('table', w.table)] = { ...e, roles: w.needed.join(', ') }; } return n; });
  // local tables with a write right: the separate web server only reads them (not when serving on the network, which writes them as the window does)
  const localWrites = useMemo(() => (serve || !world.serverTables ? [] : app.tables.filter((x) => (x.insert.length || x.update.length || x.delete.length) && !world.serverTables!.some((n) => sameName(n, x.name)) && !world.dataFileTables?.some((n) => sameName(n, x.name))).map((x) => x.name)), [serve, app, world]);
  const ownStart = app.forms.find((f) => sameName(f.name, baseStart)); // what the browsers open when none is chosen here
  const blocked = issues.some((i) => i.level === 'error');
  const addRequired = () => {
    const picked = (['form', 'report', 'macro', 'query'] as const).flatMap((k) => listOf(app, k).map((e) => ({ kind: k, name: e.name })));
    // what is added is for the roles of the objects that need it, not for everybody (a manager's form must not open its table to every account)
    // each required object gets the roles of the objects that need it, along the chain (web-V01), not those of everything published
    const need = neededRoles(world, app);
    setEntries((x) => {
      const n = { ...x };
      for (const r of closure(world, picked)) {
        const e = n[key(r.kind, r.name)];
        const wanted = need.get(`${r.kind}:${r.name.toLowerCase()}`);
        const roles = wanted ? wanted.join(', ') : e?.roles ?? '*';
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
      <p className="muted" data-testid="pw-where">{t(serve ? 'webpublish.rights.whereServe' : 'webpublish.rights.whereServer')}</p>
      {proposal && <ProposalView proposal={proposal} t={t} onAccept={accept} onDismiss={() => setProposal(null)} />}
      {wider.length > 0 && (
        <section data-testid="pw-wider" className="dbt-issue dbt-warning">
          <strong>{t('webpublish.rights.widerTitle')}</strong>
          <ul className="dbt-list">{wider.map((w) => <li key={w.table}>{t('webpublish.rights.widerLine', { name: w.table, roles: rolesText(t, w.roles), needed: rolesText(t, w.needed) })}</li>)}</ul>
          <button type="button" className="btn" data-testid="pw-narrow" onClick={narrow}>{t('webpublish.rights.narrow')}</button>
        </section>
      )}
      <div className="dbt-picks">
        {KINDS.map((k) => {
          const names = namesOf(world, k);
          if (!names.length) return null;
          return (
            <section key={k} data-testid={`pw-section-${k}`}>
              <h3>{t(`webpublish.kind.${k}`)}</h3>
              <table className="dbt-table">
                <thead><tr><th>{t('webpublish.published')}</th><th>{t('webpublish.name')}</th><th title={t('webpublish.rolesHint')}>{k === 'table' ? t('webpublish.rights.read') : t('webpublish.roles')}</th>{k === 'report' && <th>{t('webpublish.formats')}</th>}{k === 'form' && <th>{t('webpublish.rights.forms')}</th>}{k === 'table' && <><th>{t('webpublish.rights.add')}</th><th>{t('webpublish.rights.change')}</th><th>{t('webpublish.rights.delete')}</th><th>{t('webpublish.rights.columns')}</th></>}</tr></thead>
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
                        {k === 'form' && <td>{(['add', 'edit', 'delete'] as const).map((r) => (
                          <label key={r} className="dbt-fmt"><input type="checkbox" data-testid={`pw-right-${name}-${r}`} checked={e.keep.rights[r]} disabled={!e.on}
                            onChange={(ev) => set(k, name, { keep: { ...e.keep, rights: { ...e.keep.rights, [r]: ev.target.checked } } })} />{t(`webpublish.rights.${r === 'edit' ? 'change' : r}`)}</label>))}</td>}
                        {k === 'table' && <TableRights name={name} e={e} all={world.columns?.[name] ?? []} t={t} isOn={isOn} tick={tick} setWrite={setWrite} toggleColumn={toggleColumn} splitColumns={splitColumns} />}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {k === 'query' && names.some((n) => entries[key('query', n)]!.keep.qkind === 'action') && <p className="muted" data-testid="pw-action-beyond">{t('webpublish.actionBeyond')}</p>}
            </section>
          );
        })}
      </div>
      {noReader && <p className="dbt-issue dbt-warning" role="status" data-testid="pw-noreader">{t('webpublish.rights.noReader', { name: noReader })}</p>}
      {localWrites.length > 0 && <p className="dbt-issue dbt-warning" data-testid="pw-local">{t('webpublish.rights.localNote', { tables: localWrites.join(', ') })}</p>}
      <p className="muted">{t('webpublish.rolesHint')}</p>
      {serverTables.length > 0 && <p className="dbt-issue dbt-warning" data-testid="pw-server-tables">{t('serve.serverTables', { tables: serverTables.join(', ') })}</p>}
      <p className="muted" data-testid="pw-action-note">{t('webpublish.actionNote')}</p>
      <WebReadyPanel world={world} app={app} serve={serve} onChanged={async (run) => {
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
        <button type="button" className="btn" data-testid="pw-asforms" onClick={propose}>{t('webpublish.rights.asForms')}</button>
        <button type="button" className="btn" data-testid="pw-closure" onClick={addRequired}>{t('webpublish.addRequired')}</button>
        <button type="button" className="btn" data-testid="pw-cancel" onClick={() => onDone(null)}>{t('webpublish.cancel')}</button>
        <button type="button" className="btn btn-primary" data-testid="pw-publish" disabled={blocked} onClick={publish}>{t('webpublish.publish')}</button>
      </div>
    </div>
  );
}

type Tr = (k: string, o?: Record<string, unknown>) => string;

/** One table's cells: who may add, change, delete (roles; ticking proposes the roles that may read), and the columns a browser may write: one list, or one for Add and one for Change. */
function TableRights({ name, e, all, t, isOn, tick, setWrite, toggleColumn, splitColumns }: { name: string; e: Entry; all: string[]; t: Tr; isOn(e: Entry, i: 0 | 1 | 2): boolean; tick(n: string, i: 0 | 1 | 2, on: boolean): void; setWrite(n: string, i: 0 | 1 | 2, v: string): void; toggleColumn(n: string, all: string[], c: string, on: boolean, which?: 'cols' | 'ucols'): void; splitColumns(n: string, on: boolean): void }) {
  const anyWrite = [0, 1, 2].some((i) => isOn(e, i as 0 | 1 | 2));
  const split = e.ucols !== undefined;
  const list = (which: 'cols' | 'ucols', label: string) => {
    const cols = e[which] ?? null, shown = cols ?? all;
    return (
      <details>
        <summary data-testid={which === 'cols' ? `pw-cols-${name}` : `pw-ucols-${name}`}>{label}{cols === null ? t('webpublish.rights.allColumns') : t('webpublish.rights.someColumns', { count: shown.length, total: all.length })}</summary>
        {all.map((c) => <label key={c} className="dbt-fmt" style={{ display: 'block' }}><input type="checkbox" data-testid={`pw-${which === 'cols' ? 'col' : 'ucol'}-${name}-${c}`} checked={shown.some((x) => sameName(x, c))} onChange={(ev) => toggleColumn(name, all, c, ev.target.checked, which)} />{c}</label>)}
      </details>
    );
  };
  return (
    <>
      {([0, 1, 2] as const).map((i) => {
        const r = (['add', 'change', 'delete'] as const)[i];
        return (
          <td key={i}>
            <label className="dbt-fmt"><input type="checkbox" data-testid={`pw-${r}-${name}`} aria-label={`${t(`webpublish.rights.${r}`)} ${name}`} checked={isOn(e, i)} disabled={!e.on} onChange={(ev) => tick(name, i, ev.target.checked)} /></label>
            {isOn(e, i) && <input type="text" className="dbt-roles-small" data-testid={`pw-${r}-roles-${name}`} aria-label={`${t(`webpublish.rights.${r}`)} ${t('webpublish.roles')} ${name}`} title={t('webpublish.rolesHint')} value={e.w[i]} disabled={!e.on} onChange={(ev) => setWrite(name, i, ev.target.value)} />}
          </td>
        );
      })}
      <td>
        {e.on && (anyWrite || split) && (
          <>
            {list('cols', split ? `${t('webpublish.rights.add')}: ` : '')}
            {split && list('ucols', `${t('webpublish.rights.change')}: `)}
            <button type="button" className="btn dbt-split" data-testid={`pw-split-${name}`} onClick={() => splitColumns(name, !split)}>{t(split ? 'webpublish.rights.columnsSame' : 'webpublish.rights.columnsSplit')}</button>
          </>
        )}
      </td>
    </>
  );
}

/** Roles in words: `*` is every signed-in account, an empty list nobody. */
const rolesText = (t: Tr, r: string[]): string => (r.includes('*') ? t('webpublish.rights.everyone') : r.length ? r.join(', ') : t('webpublish.rights.nobody'));

/** What "As the forms allow" would set, shown before it is accepted: what Accept changes, and what it leaves. */
function ProposalView({ proposal, t, onAccept, onDismiss }: { proposal: Proposal; t: Tr; onAccept(removeUnused: boolean): void; onDismiss(): void }) {
  const [remove, setRemove] = useState(false);
  const rightsText = (r: { add: boolean; edit: boolean; delete: boolean }) => ([r.add && t('webpublish.rights.add'), r.edit && t('webpublish.rights.change'), r.delete && t('webpublish.rights.delete')].filter(Boolean).join(', ') || t('webpublish.rights.readOnly'));
  const cols = (c: string[]) => (c.length ? c.join(', ') : t('webpublish.rights.noColumn'));
  return (
    <section data-testid="pw-proposal" className="dbt-issue">
      <strong>{t('webpublish.rights.proposalTitle')}</strong>
      <ul className="dbt-list">
        {proposal.forms.map((f) => <li key={f.name}>{t('webpublish.rights.proposalForm', { name: f.name, rights: rightsText(f.rights) })}</li>)}
        {proposal.tables.map((x) => (
          <li key={x.name} data-testid={`pw-proposal-table-${x.name}`}>{t('webpublish.rights.proposalTable', { name: x.name, add: rolesText(t, x.insert), change: rolesText(t, x.update), delete: rolesText(t, x.delete) })}
            {x.insert.length > 0 ? ` ${t('webpublish.rights.proposalColumnsAdd', { columns: cols(x.insertColumns) })}` : ''}{x.update.length > 0 ? ` ${t('webpublish.rights.proposalColumnsChange', { columns: cols(x.updateColumns) })}` : ''}
            {x.publish ? ` ${t('webpublish.rights.proposalPublish', { roles: rolesText(t, x.read) })}` : ''}{x.kept ? ` ${t('webpublish.rights.proposalKept', { columns: x.kept.join(', ') })}` : ''}</li>
        ))}
        {proposal.skipped.map((s) => <li key={s.form} data-testid={`pw-proposal-skipped-${s.form}`}>{t(s.why === 'query' ? 'webpublish.rights.skippedQuery' : 'webpublish.rights.skippedReadOnly', { name: s.form })}</li>)}
      </ul>
      {proposal.unused.length > 0 && (
        <div data-testid="pw-proposal-unused">
          <p>{t('webpublish.rights.unusedTitle')}</p>
          <ul className="dbt-list">{proposal.unused.map((u) => <li key={u.name}>{t('webpublish.rights.proposalTable', { name: u.name, add: rolesText(t, u.insert), change: rolesText(t, u.update), delete: rolesText(t, u.delete) })}</li>)}</ul>
          <label className="dbt-fmt"><input type="checkbox" data-testid="pw-proposal-remove" checked={remove} onChange={(ev) => setRemove(ev.target.checked)} />{t('webpublish.rights.unusedRemove')}</label>
        </div>
      )}
      <div className="modal-buttons">
        <button type="button" className="btn btn-primary" data-testid="pw-proposal-accept" onClick={() => onAccept(remove)}>{t('webpublish.rights.accept')}</button>
        <button type="button" className="btn" data-testid="pw-proposal-dismiss" onClick={onDismiss}>{t('webpublish.rights.dismiss')}</button>
      </div>
    </section>
  );
}
