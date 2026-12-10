// Paste of several objects (a multiple selection of the pane, Cut or Copy): the names are made unique by themselves and shown in one dialog
// for all, with the way tables are copied; the objects are then pasted one by one, one failure does not stop the others, one report at the end.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ObjectKind } from '../../shared/api';
import { uniqueName } from '../../shared/import-text';
import { api } from '../bridge';
import { i18n } from '../i18n';
import { bcErrorCode, errorMessage, type ModalApi } from '../shell/Modal';
import type { AppDispatch } from '../shell/nav-menu';
import type { DocKind } from '../state/app-state';
import { setClip, type ObjectClip } from './object-clipboard';
import { pasteNames, takenNames, type PasteNames } from './paste';

type Item = { kind: DocKind; name: string };

/** The names the copies get: "Copy Of X", made unique among the base's own and among each other. */
export function copyNames(items: Item[], names: PasteNames, copyOf: (name: string) => string): string[] {
  const taken: PasteNames = { tables: [...names.tables], queries: [...names.queries], forms: [...names.forms], reports: [...names.reports], macros: [...names.macros] };
  return items.map((x) => {
    const to = uniqueName(copyOf(x.name), takenNames(x.kind, taken));
    (x.kind === 'table' || x.kind === 'query' ? taken.tables : x.kind === 'form' ? taken.forms : x.kind === 'macro' ? taken.macros : taken.reports).push(to);
    return to;
  });
}

function PasteManyForm({ items, to, onClose }: { items: Item[]; to: string[]; onClose(v: { data: boolean } | null): void }) {
  const { t } = useTranslation();
  const [data, setData] = useState(true);
  return (
    <form onSubmit={(e) => { e.preventDefault(); onClose({ data }); }}>
      <p className="modal-message">{t('nav.multi.pasteMessage', { count: items.length })}</p>
      <ul data-testid="paste-many-list" style={{ maxHeight: 200, overflow: 'auto', margin: '0 0 8px', paddingLeft: 18 }}>
        {items.map((x, i) => <li key={`${x.kind}:${x.name}`}>{x.name} → <b>{to[i]}</b></li>)}
      </ul>
      {items.some((x) => x.kind === 'table') && (
        <fieldset className="modal-field">
          <label><input type="radio" name="paste-many-mode" data-testid="paste-many-mode-data" checked={data} onChange={() => setData(true)} />{t('nav.paste.mode.data')}</label>
          <label><input type="radio" name="paste-many-mode" data-testid="paste-many-mode-structure" checked={!data} onChange={() => setData(false)} />{t('nav.paste.mode.structure')}</label>
        </fieldset>
      )}
      <div className="modal-buttons">
        <button type="submit" className="btn btn-primary" data-testid="paste-many-ok" autoFocus>{t('dialog.button.ok')}</button>
        <button type="button" className="btn" data-testid="paste-many-cancel" onClick={() => onClose(null)}>{t('dialog.button.cancel')}</button>
      </div>
    </form>
  );
}

/** Paste for a clip of several objects. Cut: they stay where they are (a move in one base keeps the names), only the clip goes. */
export async function pasteMany(env: { modal: ModalApi; dispatch: AppDispatch }, clip: ObjectClip): Promise<void> {
  const items = clip.items!;
  if (clip.cut) return setClip(null);
  const { modal, dispatch } = env;
  const to = copyNames(items, await pasteNames(), (name) => i18n.t('nav.paste.copyOf', { name }) as string);
  const choice = await modal.custom<{ data: boolean }>((close) => <PasteManyForm items={items} to={to} onClose={close} />, { titleKey: 'nav.paste.title' });
  if (!choice) return;
  const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
  const failed: string[] = [];
  let done = 0;
  for (const [i, x] of items.entries()) {
    const name = to[i]!;
    try {
      const r = x.kind === 'table' ? await api.tables.copy(x.name, name, choice.data ? 'data' : 'structure') : await api.objects.copy(x.kind as ObjectKind, x.name, name);
      if (!r.ok) { failed.push(t(`dialog.op.${r.reason}`, { name: x.name, newName: name, table: 'table' in r ? r.table : '', view: 'view' in r ? r.view : '' })); continue; }
      done++;
      dispatch(x.kind === 'table' ? { type: 'tableSaved', name } : { type: 'objectSaved', kind: x.kind as ObjectKind, name });
    } catch (e) {
      if (bcErrorCode(e) === 'hostCrashed') return; // the shell's single notice says it
      const m = errorMessage(e);
      failed.push(`${x.name}: ${t(m.key, m.params)}`);
    }
  }
  if (failed.length) await modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: 'nav.multi.pasteReport', params: { done, total: items.length, list: failed.join('\n') }, buttons: ['ok'] });
}
