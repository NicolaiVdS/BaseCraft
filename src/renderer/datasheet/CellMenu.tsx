// The cell shortcut menu (cell-menu.ts) shown by the shell's NavMenu, and the typed filters' questions.
import type { TFunction } from 'i18next';
import { coerce, type SqlValue } from '../../shared/coerce';
import type { LocaleInfo } from '../../shared/locale-format';
import type { FieldDef } from '../../shared/field-types';
import { NavMenu } from '../shell/NavMenu';
import type { NavMenuContext, NavMenuItem } from '../shell/nav-menu';
import type { ModalApi } from '../shell/Modal';
import { currentBaseOptions } from '../shell/startup';
import { cellKind } from './cell-menu';
import { lookupTextCriteria, typedCriteria, type TypedFilter } from './filter-model';

/** Where the menu opens and what it holds. */
export interface CellMenuState { x: number; y: number; groups: NavMenuItem[][] }

/** The items close over everything they need; the menu's context stays empty. ponytail: NavMenu's context type is the Navigation Pane's. */
const NO_CTX = {} as NavMenuContext;

export function CellMenu({ menu, onClose }: { menu: CellMenuState; onClose(): void }) {
  return <NavMenu x={menu.x} y={menu.y} ctx={NO_CTX} groups={menu.groups} onClose={onClose} testId="cell-menu" />;
}

/** Use Shortcut Menus (Current Database options): off, no menu. */
export const shortcutMenusOn = (): boolean => currentBaseOptions().shortcutMenus;

/** A typed filter's value(s) asked, read as the field's own entry (its locale), and the criterion it makes; null: cancelled. */
export async function askTyped(o: { modal: ModalApi; t: TFunction; field: FieldDef; kind: TypedFilter; locale: LocaleInfo; lookup?: ReadonlyMap<SqlValue, string> }): Promise<string | null> {
  const { modal, t, field, kind, locale, lookup } = o;
  const name = field.props.caption || field.name;
  const type = cellKind(field);
  const entry: FieldDef = field.props.type === 'autoNumber' ? { ...field, props: { ...field.props, type: 'number', numberSize: 'longInteger' } } : field; // an AutoNumber's cell is read-only, its filter is not
  const read = (text: string) => { const r = coerce(entry, text, locale); return r.ok ? r.value : undefined; };
  const ask = async (key: string): Promise<string | null> => {
    const v = await modal.prompt({ titleKey: 'datasheet.filter.fieldTitle', labelKey: `datasheet.cellMenu.${key}`, labelParams: { field: name }, initial: '',
      validate: (s) => (s.trim() !== '' && (type === 'text' || read(s) !== undefined) ? null : t('datasheet.cellMenu.invalid')) });   // an empty entry is refused too
    return v;
  };
  const a = await ask(kind === 'between' ? 'promptFrom' : 'prompt');
  if (a === null) return null;
  const b = kind === 'between' ? await ask('promptTo') : undefined;
  if (kind === 'between' && b === null) return null;
  const val = (s: string) => (type === 'text' ? s : read(s)!);
  if (lookup && kind !== 'between') return lookupTextCriteria(kind, field, a, lookup);   // a Lookup field: the text shown
  return typedCriteria(kind, field, val(a), b === undefined || b === null ? undefined : val(b));
}
