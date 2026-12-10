// Menu of a document tab (right-click, Shift+F10): Access's items per object type. The model is pure: DocumentTabs
// turns it into a menu and runs each item as the ribbon's command of the same name, on the tab (activated first).
import { AppWindow, Code, Eye, FileX, Folders, LayoutTemplate, PencilRuler, Save, ScrollText, Sheet, type LucideIcon } from 'lucide-react';
import type { DocKind } from '../state/app-state';
import type { CommandId } from './ribbon-model';

export type TabMenuId = 'save' | 'close' | 'closeAll' | 'viewDesign' | 'viewSql' | 'viewDatasheet' | 'viewForm' | 'viewState' | 'viewPrintPreview' | 'viewLayout';

/** labelKey: an i18n label whose `&` (or `(&X)`) marks the access key. */
export const TAB_MENU_ITEMS: Record<TabMenuId, { labelKey: string; icon: LucideIcon }> = {
  save: { labelKey: 'tabs.menu.save', icon: Save },
  close: { labelKey: 'tabs.menu.close', icon: FileX },
  closeAll: { labelKey: 'tabs.menu.closeAll', icon: Folders },
  viewDesign: { labelKey: 'tabs.menu.viewDesign', icon: PencilRuler },
  viewSql: { labelKey: 'tabs.menu.viewSql', icon: Code },
  viewDatasheet: { labelKey: 'tabs.menu.viewDatasheet', icon: Sheet },
  viewForm: { labelKey: 'tabs.menu.viewForm', icon: AppWindow },
  viewState: { labelKey: 'tabs.menu.viewState', icon: ScrollText },
  viewPrintPreview: { labelKey: 'tabs.menu.viewPrintPreview', icon: Eye },
  viewLayout: { labelKey: 'tabs.menu.viewLayout', icon: LayoutTemplate },
};

/** The views an object switches to, in Access's order. A macro, a module and the Relationships window have none. */
const VIEWS: Record<DocKind, TabMenuId[]> = {
  table: ['viewDesign', 'viewDatasheet'],
  query: ['viewDesign', 'viewSql', 'viewDatasheet'],
  form: ['viewForm', 'viewDatasheet', 'viewLayout', 'viewDesign'],
  report: ['viewState', 'viewPrintPreview', 'viewLayout', 'viewDesign'],
  macro: [], module: [], relations: [], filter: [],
};

export const VIEW_IDS: Extract<TabMenuId, CommandId>[] = ['viewDesign', 'viewSql', 'viewDatasheet', 'viewForm', 'viewState', 'viewPrintPreview', 'viewLayout'];

/** The menu's groups: Save and Close, Close All, then the views. `runMode`: a Runtime base has no Design, SQL or Layout view;
 *  `refused`: the views the object does not allow (Allow Layout View off, a pass-through query's Design...): Access hides them, so they are left out, never greyed. */
export function tabMenuGroups(kind: DocKind, o: { runMode?: boolean; refused?: TabMenuId[] } = {}): TabMenuId[][] {
  const views = VIEWS[kind].filter((v) => !(o.runMode && (v === 'viewDesign' || v === 'viewSql' || v === 'viewLayout')) && !o.refused?.includes(v));
  return ([['save', 'close'], ['closeAll'], views] as TabMenuId[][]).filter((g) => g.length > 0);
}

/** The ribbon command an item runs (Close and Close All are the shell's). */
export const tabMenuCommand = (id: TabMenuId): CommandId | null => (id === 'close' || id === 'closeAll' ? null : id);
