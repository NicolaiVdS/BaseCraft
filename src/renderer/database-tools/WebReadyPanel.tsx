// "Publish for web" (G6): the web readiness report with one-click conversions (preview, then apply), and the database constraints script for review. Never runs SQL.
import { ChevronDown, ChevronRight, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../bridge';
import { isServerKind } from '../../shared/api';
import { sameName } from '../../shared/field-types';
import { moduleDefForSave, parseModuleDef } from '../../shared/python/module-def';
import type { WebApp } from '../../shared/web-app';
import { generateConstraints, type ConstraintTable, type SqlDialect } from '../../shared/web-ready/constraints';
import { planConversion, type Conversion } from './web-convert';
import { DOC_ICONS } from '../shell/DocumentTabs';
import { groupReport, openGroups, webReport, type ReadyItem, type ReadyWorld } from './web-ready';

/** The report of a world: what the web refuses, with the data the table checks need (server tables, attachments, columns). */
export async function loadReadyWorld(base: { tables: string[]; objects: ReadyWorld['objects']; modules: ReadyWorld['modules'] }): Promise<ReadyWorld> {
  const [links, designs] = await Promise.all([api.links.list().catch(() => []), Promise.all(base.tables.map((n) => api.tables.design(n).catch(() => null)))]);
  const attachments: NonNullable<ReadyWorld['attachments']> = [], columns: Record<string, string[]> = {};
  designs.forEach((d, i) => {
    if (!d) return;
    columns[base.tables[i]!] = d.fields.map((f) => f.name);
    for (const f of d.fields) if (f.props.type === 'attachment') attachments.push({ table: base.tables[i]!, field: f.name });
  });
  return { ...base, serverTables: links.filter((l) => isServerKind(l.kind)).map((l) => l.name), attachments, columns };
}

export function WebReadyPanel({ world, app, onChanged }: { world: ReadyWorld; app: WebApp; onChanged(reload: ReadyWorld, newQuery?: { name: string; kind: 'action' | 'select'; roles: string[] }): void | Promise<void> }) {
  const { t } = useTranslation();
  const items = useMemo(() => webReport(world, app), [world, app]);
  const groups = useMemo(() => groupReport(items), [items]);
  // the groups the reader opened or closed by hand, by object; the others follow the default (all open when few findings, else the first ones)
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const open0 = useMemo(() => openGroups(groups), [groups]);
  const [pending, setPending] = useState<{ item: ReadyItem; c: Conversion } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const preview = (item: ReadyItem) => {
    const c = planConversion(world, item.fix!);
    if ('error' in c) { setFailed(t(`webready.error.${c.error}`)); return; }
    setFailed(null); setPending({ item, c });
  };
  const rolesOf = (o: { kind: string; name: string }): string[] => {
    const l = o.kind === 'module' ? app.modules : o.kind === 'macro' ? app.macros : o.kind === 'form' ? app.forms : o.kind === 'report' ? app.reports : [];
    return (l as { name: string; roles: string[] }[]).find((x) => sameName(x.name, o.name))?.roles ?? ['*'];
  };
  const apply = async () => {
    if (!pending) return;
    const { c } = pending;
    try {
      if (!c.query.reused) { const r = await api.objects.save('query', c.query.name, c.query.definition, null); if (!r.ok) throw new Error(r.reason); }
      const o = c.edit.object;
      if (o.kind === 'module') {
        const cur = parseModuleDef((await api.objects.get('module', o.name)).definition);
        const r = await api.objects.save('module', o.name, moduleDefForSave(cur, c.edit.source!, cur.exports), o.name);
        if (!r.ok) throw new Error(r.reason);
      } else {
        const r = await api.objects.save(o.kind, o.name, c.edit.definition, o.name);
        if (!r.ok) throw new Error(r.reason);
      }
      setPending(null);
      await onChanged(world, { name: c.query.name, kind: c.query.kind, roles: rolesOf(o) });
    } catch (e) { setFailed(e instanceof Error ? e.message : String(e)); }
  };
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
        {i.fix && <button type="button" className="btn wr-convert" aria-label={`${t('webready.convert')} ${i.object.name}, ${at ? `${at}, ` : ''}${t(`webready.short.${i.code}`)}`} data-testid={`pw-convert-${i.code}-${i.object.name}`} onClick={() => preview(i)}>{t('webready.convert')}</button>}
      </li>
    );
  };
  return (
    <section data-testid="pw-report" className="wr">
      <h3>{t('webready.title')}</h3>
      <p className="muted">{t('webready.intro')}</p>
      {items.length === 0 ? <p className="muted" data-testid="pw-report-none">{t('webready.none')}</p> : (
        <>
          <p className="wr-summary" data-testid="pw-report-summary">{t('webready.summary', { findings: items.length, objects: groups.length, convertible })}</p>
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
      {failed && <p className="dbt-error" role="alert" data-testid="pw-convert-error">{failed}</p>}
      {pending && (
        <div className="dbt-preview" data-testid="pw-convert-preview">
          <h4>{t('webready.preview')}</h4>
          <p>{pending.c.query.reused ? t('webready.reusedQuery', { name: pending.c.query.name }) : t('webready.newQuery', { name: pending.c.query.name, kind: t(`webready.queryKind.${pending.c.query.kind}`) })}</p>
          <pre data-testid="pw-convert-sql">{pending.c.query.definition.sql}</pre>
          {pending.c.params.length > 0 && <p>{t('webready.params', { list: pending.c.params.join(', ') })}</p>}
          <div className="dbt-diff">
            <div><strong>{t('webready.before')}</strong><pre data-testid="pw-convert-before">{pending.c.before}</pre></div>
            <div><strong>{t('webready.after')}</strong><pre data-testid="pw-convert-after">{pending.c.after}</pre></div>
          </div>
          <p className="muted">{t('webready.publishNote')}</p>
          <div className="modal-buttons">
            <button type="button" className="btn" data-testid="pw-convert-cancel" onClick={() => setPending(null)}>{t('webready.cancel')}</button>
            <button type="button" className="btn btn-primary" data-testid="pw-convert-apply" onClick={() => void apply()}>{t('webready.apply')}</button>
          </div>
        </div>
      )}
    </section>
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
