// The interactive part of saving a table (shared by the Design view and Table Fields): the answers to the data-loss,
// relation and existing-violation questions, and the error messages.
import { i18n } from '../i18n';
import type { SaveTableRequest, SaveTableResult } from '../../shared/api';
import { api } from '../bridge';
import { designErrorText } from '../expr/error-text';
import type { ModalApi } from '../shell/Modal';
import type { AppAction, DocTab } from '../state/app-state';
import { saveTableChanges } from '../../shared/autocorrect/sql';
import { afterRename, guardRename, offerPropertyUpdates } from '../shell/autocorrect';

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
const message = (modal: ModalApi, messageKey: string, params?: object) => modal.confirm({ titleKey: 'dialog.errorTitle', messageKey, params, buttons: ['ok'] });

/** Explains a failed save; true when the caller should try again (with allowDataLoss after a lossy answer). */
async function explain(modal: ModalApi, r: Exclude<SaveTableResult, { ok: true }>): Promise<boolean> {
  switch (r.reason) {
    case 'lossy': {
      // The first values concerned, as they are now and as they would become (nothing is written before the answer).
      const cut = (v: string) => (v.length > 40 ? `${v.slice(0, 40)}…` : v);
      const list = r.samples.map((x) => t('designer.lossyItem', { field: x.field, row: x.row, from: cut(x.from), to: x.to === null ? t('designer.lossyEmpty') : cut(x.to), interpolation: { escapeValue: false } })).join(String.fromCharCode(10));
      const summary = t('designer.lossy', { count: r.lossyRows });
      return (await modal.confirm({ titleKey: 'designer.lossyTitle', messageKey: 'designer.lossyDetail', params: { summary, first: t('designer.lossyFirst'), list, interpolation: { escapeValue: false } }, buttons: ['yes', 'no'], defaultButton: 'no' })) === 'yes';
    }
    case 'design': {
      const text = (e: (typeof r.errors)[number]) => designErrorText(e);
      const table = (e: (typeof r.errors)[number]) => e.code === 'invalidExpression' || e.code === 'validationTextSize'; // the Property Sheet's
      const lines = r.errors.map((e) => (e.field === undefined ? (table(e) ? t('designer.tableErrors', { message: text(e) }) : text(e))
        : t('designer.fieldError', { field: e.field || t('designer.unnamedField'), message: text(e) })));
      await message(modal, 'designer.designErrors', { detail: [...new Set(lines)].join('\n') });
      return false;
    }
    case 'required': await message(modal, 'designer.required', { count: r.rows, field: r.field }); return false;
    case 'duplicate': await message(modal, 'designer.duplicate', { field: r.field }); return false;
    case 'external': await message(modal, 'designer.external'); return false;
    case 'relationField':
      await message(modal, r.relation ? 'designer.relationField' : 'designer.foreignKeyField', { field: r.field, relation: r.relation, table: r.table });
      return false;
    case 'keyCollision':
      await message(modal, 'designer.keyCollision', { list: r.collisions.map((c) => `${c.field}: ${c.values.map((v) => `“${v}”`).join(', ')}`).join(String.fromCharCode(10)), interpolation: { escapeValue: false } });
      return false;
    case 'viewBroken': await message(modal, 'designer.viewBroken', { name: r.view }); return false;
    case 'validationExisting':
      return (await modal.confirm({ titleKey: 'designer.validationExistingTitle', messageKey: 'designer.validationExisting', params: { count: r.rows }, buttons: ['yes', 'no'], defaultButton: 'no' })) === 'yes';
    case 'readOnly': await message(modal, 'dialog.op.readOnly'); return false;
    case 'nameExists': case 'danglingKey': return true; // handled by the caller: another name is asked
  }
}

/** The save loop: asks the questions and retries; the request that went through, or null (refused or cancelled).
 *  `askName` is the Design view's: another table name after a clash (without it a clash cannot happen). */
export async function runSave(
  modal: ModalApi, tabs: DocTab[], dispatch: (a: AppAction) => void, build: (name: string, flags: { allowDataLoss: boolean; acceptExistingViolations?: boolean }) => SaveTableRequest,
  name: string, askName?: (current: string) => Promise<string | null>,
): Promise<{ req: SaveTableRequest; name: string } | null> {
  let allowDataLoss = false;
  let acceptExistingViolations = false;
  const first = build(name, { allowDataLoss });
  // R10 (Task 7's rule): the renames of the request, asked once; a clash's other name is a new table's, not a rename
  if (first.originalName !== null && !(await guardRename(modal, tabs, saveTableChanges(first), { kind: 'table', name: first.originalName }))) return null;
  for (;;) {
    const req = build(name, { allowDataLoss, ...(acceptExistingViolations ? { acceptExistingViolations } : {}) });
    const r = await api.tables.save(req);
    if (r.ok) {
      if (r.textKeyCollisions) await modal.confirm({ titleKey: 'designer.textKeyTitle', messageKey: 'designer.textKeyCollisions', params: { list: r.textKeyCollisions.map((c) => `${c.field}: ${c.values.map((v) => `“${v}”`).join(', ')}`).join(String.fromCharCode(10)), interpolation: { escapeValue: false } }, buttons: ['ok'] });
      if (r.convertErrors) await modal.confirm({ titleKey: 'designer.lossyTitle', messageKey: 'designer.convertErrorsDone', params: { count: r.convertErrors.rows, table: r.convertErrors.table }, buttons: ['ok'] });
      await afterRename(modal, dispatch, r.autoCorrect); await offerPropertyUpdates(modal, tabs, dispatch, r.propertyUpdates); return { req, name }; }
    if (r.reason === 'nameExists' || r.reason === 'danglingKey') {
      await (r.reason === 'danglingKey' ? message(modal, 'designer.danglingKey', { table: r.table, newName: name }) : message(modal, 'dialog.op.nameExists'));
      const next = askName ? await askName(name) : null;
      if (next === null) return null;
      name = next;
      continue;
    }
    if (!(await explain(modal, r))) return null;
    if (r.reason === 'validationExisting') acceptExistingViolations = true;
    else allowDataLoss = true;
  }
}

/** Saves an existing table's new design; true = saved. Errors from the data process are thrown to the caller. */
export async function saveTableInteractive(modal: ModalApi, tabs: DocTab[], dispatch: (a: AppAction) => void, req: SaveTableRequest): Promise<boolean> {
  return (await runSave(modal, tabs, dispatch, (_n, f) => ({ ...req, allowDataLoss: f.allowDataLoss, ...(f.acceptExistingViolations ? { acceptExistingViolations: true } : {}) }), req.design.name)) !== null;
}
