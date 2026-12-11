// "Publish for web" (G6): the web readiness report with one-click conversions (preview, then apply), and the database constraints script for review. Never runs SQL.
import { ChevronDown, ChevronRight, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../bridge';
import { isHostServerKind, isServerKind } from '../../shared/api';
import { sameName } from '../../shared/field-types';
import { moduleDefForSave, parseModuleDef } from '../../shared/python/module-def';
import type { WebApp } from '../../shared/web-app';
import { generateConstraints, type ConstraintTable, type SqlDialect } from '../../shared/web-ready/constraints';
import { convertAll, planOne, planWrites, runRoles, unionRoles, type ConversionPlan } from './web-convert';
import { Frame } from '../relations/RelationDialog';
import { DOC_ICONS } from '../shell/DocumentTabs';
import { errorMessage } from '../shell/Modal';
import { groupReport, openGroups, webReport, type ReadyItem, type ReadyWorld } from './web-ready';

/** The report of a world: what the web refuses, with the data the table checks need (server tables, attachments, columns). */
export async function loadReadyWorld(base: { tables: string[]; objects: ReadyWorld['objects']; modules: ReadyWorld['modules'] }): Promise<ReadyWorld> {
  const [links, designs] = await Promise.all([api.links.list().catch(() => []), Promise.all(base.tables.map((n) => api.tables.design(n).catch(() => null)))]);
  const attachments: NonNullable<ReadyWorld['attachments']> = [], columns: Record<string, string[]> = {}, sources: NonNullable<ReadyWorld['sources']> = {};
  designs.forEach((d, i) => {
    if (!d) return;
    columns[base.tables[i]!] = d.fields.map((f) => f.name);
    for (const f of d.fields) if (f.props.type === 'attachment') attachments.push({ table: base.tables[i]!, field: f.name });
  });
  // what the application says of each query a form is bound to: the web rights follow the way it writes through it
  const queries = [...new Set(base.objects.flatMap((o) => { const rs = o.kind === 'form' && typeof o.definition === 'object' && o.definition ? (o.definition as { recordSource?: { kind?: string; name?: string } }).recordSource : null; return rs?.kind === 'query' && rs.name ? [rs.name] : []; }))];
  await Promise.all(queries.map(async (name) => {
    const i = await api.sources.describe({ kind: 'query', name }).catch(() => null);
    if (i) sources[name.toLowerCase()] = { updatable: i.updatable, keyTable: i.keyTable, tables: i.tables, fields: i.fields.map((f) => ({ name: f.name, origin: f.origin })) };
  }));
  return { ...base, serverTables: links.filter((l) => isHostServerKind(l.kind)).map((l) => l.name), fileTables: links.filter((l) => !isServerKind(l.kind) && l.kind !== 'odbc' && l.kind !== 'basecraft').map((l) => l.name), dataFileTables: links.filter((l) => l.kind === 'basecraft').map((l) => l.name), attachments, columns, sources };
}

export function WebReadyPanel({ world, app, serve = false, onChanged }: { world: ReadyWorld; app: WebApp; serve?: boolean; onChanged(run: { name: string; kind: 'action' | 'select'; roles: string[] }[]): void | Promise<void> }) {
  const { t } = useTranslation();
  const items = useMemo(() => webReport(world, app, serve), [world, app, serve]);
  const groups = useMemo(() => groupReport(items), [items]);
  // the groups the reader opened or closed by hand, by object; the others follow the default (all open when few findings, else the first ones)
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const open0 = useMemo(() => openGroups(groups), [groups]);
  const [plan, setPlan] = useState<ConversionPlan | null>(null);
  // a conversion takes its finding, and the button that had the focus, out of the list: the focus stays in the report
  const root = useRef<HTMLElement>(null);
  const converted = useRef(false);
  useEffect(() => {
    if (!converted.current) return;
    converted.current = false;
    if (document.activeElement === document.body) (root.current?.querySelector<HTMLElement>('.wr-convert, button') ?? root.current)?.focus({ preventScroll: true });
  }, [items]);
  const rolesOf = (o: { kind: string; name: string }): string[] | null => {
    const l = o.kind === 'module' ? app.modules : o.kind === 'macro' ? app.macros : o.kind === 'form' ? app.forms : o.kind === 'report' ? app.reports : [];
    return (l as { name: string; roles: string[] }[]).find((x) => sameName(x.name, o.name))?.roles ?? null;
  };
  /** Who may run a query of the plan from a browser: the roles it has already, and those of the published objects that now run it. */
  const audience = (p: ConversionPlan) => (name: string, openToAll: boolean): string[] =>
    unionRoles(app.queries.find((q) => sameName(q.name, name))?.roles ?? [], runRoles(p, rolesOf, openToAll).find((q) => q.name === name)?.roles ?? []);
  /** The queries first: stopped half way, the base holds queries that nothing runs yet, never an object that runs a missing one. */
  const apply = async (p: ConversionPlan, openToAll: boolean) => {
    const w = planWrites(p);
    const written = new Set<string>();
    const save = async (kind: 'query' | 'module' | 'macro' | 'form' | 'report', name: string, definition: unknown, original: string | null) => {
      const r = await api.objects.save(kind, name, definition, original).catch((e: unknown) => { throw new Error(`${name}: ${said(e)}`); });
      if (!r.ok) throw new Error(`${name}: ${t(`dialog.op.${r.reason}`, { name })}`);
      written.add(`${kind}:${name}`);
    };
    const publish = () => onChanged(runRoles({ ...p, done: p.done.filter(({ c }) => written.has(`${c.edit.object.kind}:${c.edit.object.name}`)) }, rolesOf, openToAll));
    try {
      for (const q of w.queries) await save('query', q.name, q.definition, null);
      for (const o of w.objects) {
        const cur = o.kind === 'module' ? parseModuleDef((await api.objects.get('module', o.name)).definition) : null;
        await save(o.kind, o.name, cur ? moduleDefForSave(cur, o.source!, cur.exports) : o.definition, o.name);
      }
    } catch (e) { await publish(); throw e; } // what was written before it stays, and the list shows what is left
    converted.current = true;
    setPlan(null);
    await publish();
  };
  const said = (e: unknown) => { const m = errorMessage(e); return t(m.key, m.params); };
  const convertible = items.filter((i) => i.fix).length;
  const finding = (i: ReadyItem, n: number, hint: boolean) => {
    const at = typeof i.line === 'number' ? t('webready.at', { n: i.line }) : i.where;
    return (
      <li key={n} className="wr-finding" data-testid={`pw-report-${i.code}-${i.object.name}`}>
        <div className="wr-main">
          <p className="wr-what"><TriangleAlert className="ic wr-warn" aria-hidden />{at ? <span className="wr-at">{at}</span> : null}<span>{t(`webready.short.${i.code}`)}</span></p>
          {i.snippet && !i.where?.includes(i.snippet) && <code className="wr-code" tabIndex={0} title={i.snippet}>{i.snippet}</code>}
          {hint && <p className="wr-hint muted">{t(`webready.hint.${i.code}`)}</p>}
        </div>
        {i.fix && <button type="button" className="btn wr-convert" aria-label={`${t('webready.convert')} ${i.object.name}, ${at ? `${at}, ` : ''}${t(`webready.short.${i.code}`)}`} data-testid={`pw-convert-${i.code}-${i.object.name}`} onClick={() => setPlan(planOne(world, i))}>{t('webready.convert')}</button>}
      </li>
    );
  };
  return (
    <section ref={root} tabIndex={-1} data-testid="pw-report" className="wr">
      <h3>{t('webready.title')}</h3>
      <p className="muted">{t('webready.intro')}</p>
      {items.length === 0 ? <p className="dialog-empty" data-testid="pw-report-none">{t('webready.none')}</p> : (
        <>
          <div className="wr-top">
            <p className="wr-summary" data-testid="pw-report-summary">{t('webready.summary', { findings: items.length, objects: groups.length, convertible })}</p>
            {convertible > 1 && <button type="button" className="btn" data-testid="pw-convert-all" onClick={() => setPlan(convertAll(world))}>{t('webready.convertAll')}</button>}
          </div>
          {groups.map((g, n) => {
            const key = `${g.object.kind}:${g.object.name}`;
            const open = toggled[key] ?? open0.has(n);
            const Icon = DOC_ICONS[g.object.kind];
            const id = `wr-g-${n}`;
            return (
              <div key={key} className="wr-group" data-testid={`pw-group-${g.object.name}`}>
                <h4 className="wr-head">
                  <button type="button" className="wr-toggle" aria-expanded={open} aria-controls={id} data-testid={`pw-group-toggle-${g.object.name}`} onClick={() => setToggled({ ...toggled, [key]: !open })}>
                    {open ? <ChevronDown className="ic" aria-hidden /> : <ChevronRight className="ic" aria-hidden />}
                    <Icon className="ic" aria-hidden />
                    <span className="wr-kind muted">{t(`webready.kind.${g.object.kind}`)}</span>
                    <span className="wr-name" title={g.object.name}>{g.object.name}</span>
                    <span className="wr-count muted">{t('webready.groupCount', { count: g.items.length })}</span>
                  </button>
                </h4>
                {open && (
                  <div id={id} className="wr-body">
                    {g.shared && <p className="wr-hint muted" data-testid={`pw-group-hint-${g.object.name}`}>{t(`webready.hint.${g.shared}`)}</p>}
                    <ul className="wr-list">{g.items.map((i, k) => finding(i, k, !g.shared))}</ul>
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}
      {plan && <ConversionDialog plan={plan} audience={audience(plan)} onCancel={() => setPlan(null)} onApply={apply} />}
    </section>
  );
}

/** What will be converted, over the Publish for web dialog: each change before and after, who will be able to run each query,
 *  what cannot be converted, then Convert or Cancel. */
function ConversionDialog({ plan, audience, onCancel, onApply }: { plan: ConversionPlan; audience(query: string, openToAll: boolean): string[]; onCancel(): void; onApply(p: ConversionPlan, openToAll: boolean): Promise<void> }) {
  const { t } = useTranslation();
  const busy = useRef(false); // not `disabled`: the button pressed would lose the focus, and the next key go to the dialog behind
  const [writing, setWriting] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { done, skipped } = plan;
  // the queries that change data and that the code's own `*` would open to every account: only when the user ticks it (those open already are not asked about)
  const [openToAll, setOpenToAll] = useState(false);
  const toAll = [...new Set(done.filter(({ c }) => c.query.kind === 'action' && audience(c.query.name, true).includes('*') && !audience(c.query.name, false).includes('*')).map(({ c }) => c.query.name))];
  const place = (i: ReadyItem) => [`${t(`webready.kind.${i.object.kind}`)} ${i.object.name}`, typeof i.line === 'number' ? t('webready.at', { n: i.line }) : i.where].filter(Boolean).join(' \u00b7 ');
  const who = (c: ConversionPlan['done'][number]['c']) => {
    const roles = audience(c.query.name, openToAll);
    if (!roles.length) return <p className="muted" data-testid="pw-convert-who">{t(toAll.includes(c.query.name) ? 'webready.queryHeld' : 'webready.queryUnpublished')}</p>;
    const all = roles.includes('*');
    return <p className={all && c.query.kind === 'action' ? 'dbt-warning' : 'muted'} data-testid="pw-convert-who">{t('webready.queryPublished', { roles: all ? t('webready.everyAccount') : roles.join(', ') })}</p>;
  };
  const apply = () => {
    if (busy.current) return;
    busy.current = true;
    setWriting(true);
    onApply(plan, openToAll).catch((e: unknown) => { setFailed(e instanceof Error ? e.message : String(e)); busy.current = false; setWriting(false); });
  };
  const cancel = () => { if (!busy.current) onCancel(); };
  const over = failed !== null || !done.length; // nothing (more) to convert from here: the plan is no longer the list's
  return (
    <Frame titleKey="webready.preview" testId="pw-convert-preview" className="wr-preview" onCancel={cancel}>
      {done.length > 1 && <p className="wr-summary" data-testid="pw-convert-count">{t('webready.planSummary', { conversions: done.length, queries: planWrites(plan).queries.length })}</p>}
      {toAll.length > 0 && (
        <label className="wr-open dbt-warning" data-testid="pw-convert-open">
          <input type="checkbox" data-testid="pw-convert-open-all" checked={openToAll} onChange={(e) => setOpenToAll(e.target.checked)} />
          <span>{t('webready.openToAll', { list: toAll.length > 8 ? `${toAll.slice(0, 8).join(', ')}\u2026 (+${toAll.length - 8})` : toAll.join(', ') })}</span>
        </label>
      )}
      <div className="wr-plan" tabIndex={0} role="group" aria-label={t('webready.preview')}>
        {done.map(({ item, c }, n) => (
          <details key={n} className="wr-change" open={done.length <= 3} data-testid={`pw-change-${n}`}>
            <summary><strong>{place(item)}</strong> <span className="muted">{c.query.name}</span></summary>
            <p>{c.query.reused ? t('webready.reusedQuery', { name: c.query.name }) : t('webready.newQuery', { name: c.query.name, kind: t(`webready.queryKind.${c.query.kind}`) })}</p>
            <pre data-testid="pw-convert-sql">{c.query.definition.sql}</pre>
            {c.params.length > 0 && <p>{t('webready.params', { list: c.params.join(', ') })}</p>}
            <div className="wr-diff">
              <div><strong>{t('webready.before')}</strong><pre data-testid="pw-convert-before">{c.before}</pre></div>
              <div><strong>{t(item.fix!.k === 'source' ? 'webready.afterSource' : 'webready.after')}</strong><pre data-testid="pw-convert-after">{c.after}</pre></div>
            </div>
            {who(c)}
          </details>
        ))}
        {skipped.length > 0 && (
          <div data-testid="pw-convert-skipped">
            <h3>{t('webready.notConverted')}</h3>
            <ul className="wr-list">{skipped.map(({ item, error }, n) => (
              <li key={n} className="wr-skipped"><strong>{place(item)}</strong><code className="wr-code">{item.snippet}</code><span>{t(`webready.error.${error}`)}</span></li>))}</ul>
          </div>
        )}
      </div>
      {failed && <p className="dbt-error" role="alert" data-testid="pw-convert-error">{t('webready.stopped', { cause: failed })}</p>}
      <div className="modal-buttons">
        <button type="button" className="btn" data-autofocus data-testid="pw-convert-cancel" aria-disabled={writing} onClick={cancel}>{t(over ? 'dialog.button.ok' : 'webready.cancel')}</button>
        {!over && <button type="button" className="btn btn-primary" data-testid="pw-convert-apply" aria-disabled={writing} onClick={apply}>{t('webready.apply')}</button>}
      </div>
    </Frame>
  );
}

/** The constraints script of the server tables, shown for review: copy or save, never run. */
export function ConstraintsPanel({ world, app }: { world: ReadyWorld; app: WebApp }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [script, setScript] = useState<{ sql: string; statements: number; untranslated: number } | null>(null);
  const [dialect, setDialect] = useState<SqlDialect>('postgres');
  const [none, setNone] = useState(false);
  const [copied, setCopied] = useState(false);
  const make = async (d: SqlDialect) => {
    setDialect(d);
    const links = (await api.links.list()).filter((l) => isServerKind(l.kind));
    const kinds = links.filter((l) => (d === 'postgres' ? l.kind === 'postgresql' : l.kind === 'sqlserver'));
    const tables: ConstraintTable[] = [];
    for (const l of kinds) tables.push({ name: l.name, remote: l.remote ?? l.name, ...(l.schema ? { schema: l.schema } : {}), design: await api.tables.design(l.name) });
    if (!tables.length) { setNone(true); setScript(null); return; }
    setNone(false);
    const published = tables.filter((x) => app.tables.some((p) => sameName(p.name, x.name)));
    const r = generateConstraints({ dialect: d, tables: published.length ? published : tables, all: tables,
      grants: app.tables.map((x) => ({ table: x.name, select: x.read, insert: x.insert, update: x.update, delete: x.delete })) });
    setScript({ sql: r.sql, statements: r.statements, untranslated: r.untranslated.length });
  };
  const copy = async () => { if (script) { await api.app.writeClipboard(script.sql); setCopied(true); } };
  const save = () => {
    if (!script) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([script.sql], { type: 'text/plain;charset=utf-8' }));
    a.download = `basecraft-constraints-${dialect === 'postgres' ? 'postgresql' : 'sqlserver'}.sql`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  void world;
  return (
    <section data-testid="pw-constraints">
      <button type="button" className="btn" data-testid="pw-constraints-open" onClick={() => { setOpen(true); void make(dialect); }}>{t('webconstraints.open')}</button>
      {open && (
        <div className="dbt-preview">
          <h4>{t('webconstraints.title')}</h4>
          <p className="muted">{t('webconstraints.intro')}</p>
          <label>{t('webconstraints.dialect')}{' '}
            <select data-testid="pw-constraints-dialect" value={dialect} onChange={(e) => void make(e.target.value as SqlDialect)}>
              <option value="postgres">PostgreSQL</option><option value="sqlserver">SQL Server</option>
            </select>
          </label>
          {none && <p className="muted" data-testid="pw-constraints-none">{t('webconstraints.none')}</p>}
          {script && (
            <>
              <p className="muted" data-testid="pw-constraints-count">{t('webconstraints.statements', { count: script.statements })}{script.untranslated > 0 && ` ${t('webconstraints.untranslated', { count: script.untranslated })}`}</p>
              <textarea readOnly data-testid="pw-constraints-sql" rows={14} spellCheck={false} style={{ width: '100%', fontFamily: 'monospace' }} value={script.sql} />
              <div className="modal-buttons">
                <button type="button" className="btn" data-testid="pw-constraints-copy" onClick={() => void copy()}>{copied ? t('webconstraints.copied') : t('webconstraints.copy')}</button>
                <button type="button" className="btn" data-testid="pw-constraints-save" onClick={save}>{t('webconstraints.save')}</button>
                <button type="button" className="btn" data-testid="pw-constraints-close" onClick={() => setOpen(false)}>{t('webconstraints.close')}</button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
