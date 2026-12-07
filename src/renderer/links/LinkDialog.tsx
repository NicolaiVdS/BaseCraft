// Données externes › Base BaseCraft ou SQLite (C1 R7) : fichier choisi, puis ses tables à lier, chacune sous son nom (R2).
// Le choix « Importer ou lier » d'Access n'est pas proposé : C1 ne fait que lier (Convertir en table locale importe).
// LinkForm sert aussi à la boîte PostgreSQL (C4, ServerLinkDialog) : seuls l'en-tête et la création changent.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LinkFileInfo, LinkResult } from '../../shared/api';
import { api } from '../bridge';
import { i18n } from '../i18n';
import { errorMessage, useFocusFirst, type ModalApi } from '../shell/Modal';

/** Picks a file (cancelled: nothing), reads its tables (a file that cannot be linked rejects with its reason), then asks which
 *  to link. True when links were created. `first`: the file filter shown first (C2 R10). A protected Access file asks its password
 *  inside `inspect` (bridge.ts); Cancel there rejects with the protected-file message. */
export async function linkTables(modal: ModalApi, first?: LinkFileInfo['kind']): Promise<boolean> {
  const path = await api.links.pick(first);
  if (path === null) return false;
  const info = await api.links.inspect(path);
  return (await modal.custom<true>((close) => (
    <LinkForm header={<SourceHeader path={path} kind={info.kind} />} tables={info.tables} create={(names) => api.links.create(path, names)} onClose={close} />
  ), { titleKey: 'link.title' })) === true;
}

/** File > Open on a SQLite file: every table starts ticked; each one ticked is linked, then converted to a local table (as Convert to
 *  Local Table does), so the data is copied. A table that cannot be converted loses its link (this import leaves no link behind),
 *  the others go on, and a message names the tables not imported and why. True when tables were imported. */
export async function importSqliteTables(modal: ModalApi, path: string): Promise<boolean> {
  const info = await api.links.inspect(path);
  const failed: string[] = [];
  let imported = 0;
  const create = async (names: string[]): Promise<LinkResult> => {
    const r = await api.links.create(path, names);
    if (!r.ok) return r;
    for (const n of names) {
      let why: string;
      try {
        const c = await api.links.convert(n);
        if (c.ok) { imported++; continue; }
        why = i18n.t(`relations.error.${c.reason}`);
      } catch (e) { const m = errorMessage(e); why = i18n.t(m.key, m.params); }
      await api.tables.drop(n).catch(() => {}); // the link of a table not copied
      failed.push(`${n} (${why})`);
    }
    return r;
  };
  await modal.custom<true>((close) => (
    <LinkForm header={<SourceHeader path={path} kind={info.kind} />} tables={info.tables} allPicked okKey="import.server.ok" create={create} onClose={close} />
  ), { titleKey: 'import.sqlite.title' });
  if (failed.length) await modal.confirm({ titleKey: 'import.sqlite.title', messageKey: 'import.sqlite.failed', params: { list: failed.join(', ') }, buttons: ['ok'] });
  return imported > 0;
}

/** The source the tables come from: a file's path or a server's label, and its kind. */
export function SourceHeader({ path, kind }: { path: string; kind: string }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="path-text" data-testid="link-path">{t('link.source', { path })}</p>
      <p className="muted" data-testid="link-kind">{t(`link.kind.${kind}`)}</p>
    </>
  );
}

/** A table to link. readOnly (a server's): no primary key. */
export type LinkTable = LinkFileInfo['tables'][number] & { readOnly?: boolean };

/** The tables to tick, linked by `create` (true: links created). `server`: a server's texts (C4: skipped columns, no table, missing).
 *  C7 R17: `okKey` the OK button's label (« Importer »), `create` may answer `cancelled` (Stop: back to the list, no message), `busyNote`
 *  what shows while it runs (the import's progress and « Arrêter »). */
export function LinkForm({ header, tables, create, onClose, server = false, okKey = 'link.ok', busyNote, missingKey = 'link.server.missingTables', skippedKey, allPicked = false, canSubmitEmpty = false }: {
  header: ReactNode; tables: LinkTable[]; create(names: string[]): Promise<LinkResult | { ok: false; reason: 'cancelled' }>; onClose(v: true | null): void;
  server?: boolean; okKey?: string; busyNote?: ReactNode; missingKey?: string; skippedKey?: string; allPicked?: boolean; canSubmitEmpty?: boolean;
}) {
  const { t } = useTranslation();
  const free = tables.filter((x) => !x.taken && !x.unsupported).map((x) => x.name);
  const [picked, setPicked] = useState<string[]>(allPicked ? free : []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useFocusFirst<HTMLFormElement>(); // shown after the server form (C4): the focus comes here
  const toggle = (name: string, on: boolean) => { setPicked((p) => (on ? [...p, name] : p.filter((x) => x !== name))); setError(null); };
  const link = async () => {
    setBusy(true);
    try {
      const r = await create(tables.map((x) => x.name).filter((n) => picked.includes(n)));
      if (r.ok) return onClose(true);
      if (r.reason === 'cancelled') return;
      setError(t(server && r.reason === 'missingTables' ? missingKey : `link.error.${r.reason}`, { names: r.names.join(', ') }));
    } catch (e) {
      const m = errorMessage(e);
      setError(t(m.key, m.params));
    } finally { setBusy(false); }
  };
  return (
    <form ref={ref} data-testid="link-dialog" className="link-dialog" onSubmit={(e) => { e.preventDefault(); void link(); }}>
      {header}
      {tables.length === 0 ? <p className="muted">{t(server ? 'link.server.noTables' : 'link.noTables')}</p> : (
        <fieldset className="modal-field">
          <legend>{t('link.tables')}</legend>
          <div className="link-list" data-testid="link-list">
          {tables.map((x, i) => (
            <div key={x.name}>
              <label title={x.taken ? t('link.taken') : undefined}>
                <input type="checkbox" data-testid={`link-table-${x.name}`} disabled={x.taken || !!x.unsupported} checked={picked.includes(x.name)}
                  aria-describedby={x.unsupported || x.skipped?.length ? `link-notes-${i}` : undefined}
                  onChange={(e) => toggle(x.name, e.target.checked)} />
                {x.name}{x.taken && <em className="muted"> — {t('link.taken')}</em>}
                {x.readOnly && <em className="muted" data-testid={`link-readonly-${x.name}`}> — {t('link.server.readOnly')}</em>}
              </label>
              {(x.unsupported || !!x.skipped?.length) && <div className="link-notes muted" id={`link-notes-${i}`}>
              {x.unsupported && <p data-testid={`link-unsupported-${x.name}`}>{t('link.unsupported', { reason: t(`designError.${x.unsupported}`) })}</p>}
              {!!x.skipped?.length && <p data-testid={`link-skipped-${x.name}`}>{t(skippedKey ?? 'link.server.skipped', { names: x.skipped.join(', ') })}</p>}
              </div>}
            </div>
          ))}
          </div>
          {!server && tables.some((x) => x.skipped?.length) && <p className="muted" data-testid="link-skipped-note">{t('link.skippedNote')}</p>}
        </fieldset>
      )}
      {error && <p className="modal-error" role="alert" data-testid="link-error">{error}</p>}
      {busy && busyNote}
      <div className="modal-buttons">
        <button type="button" className="btn" data-testid="link-select-all" disabled={busy || free.length === 0} onClick={() => { setPicked(free); setError(null); }}>{t('link.selectAll')}</button>
        <button type="submit" className="btn btn-primary" data-testid="link-ok" disabled={busy || (picked.length === 0 && !canSubmitEmpty)}>{t(okKey)}</button>
        <button type="button" className="btn" data-testid="link-cancel" disabled={busy} onClick={() => onClose(null)}>{t('dialog.button.cancel')}</button>
      </div>
    </form>
  );
}
