// Navigation Pane menu for modules: Open is the editor (there is no Run view). The rest comes from the foundation (nav-menu-items.ts).
import { FileCode2, PencilRuler } from 'lucide-react';
import { hasDocumentView } from '../shell/document-views';
import { errorMessage } from '../shell/Modal';
import { runCommandOn } from '../shell/ribbon-model';
import { registerNavMenuItems } from '../shell/nav-menu';
import { convertCommentedModule } from './convert-vba-run';

registerNavMenuItems('module', [
  { id: 'open', group: 'open', order: 10, labelKey: 'nav.menu.open', icon: PencilRuler, visible: (c) => !c.runtime,
    enabled: () => hasDocumentView('module', 'design'), run: (c) => { void c.dispatch({ type: 'open', kind: 'module', name: c.name, mode: 'design' }); } },
  { id: 'design', group: 'open', order: 20, labelKey: 'nav.menu.design', icon: PencilRuler, visible: () => false },
  // An open module is converted from its editor (its text and Ctrl+Z live there): the menu brings it to the front and runs the command there.
  { id: 'convertVba', group: 'open', order: 30, labelKey: 'nav.menu.convertVba', icon: FileCode2, visible: (c) => !c.runtime, enabled: (c) => !c.readOnly,
    run: async (c) => {
      if (c.openTab) { void c.dispatch({ type: 'open', kind: 'module', name: c.name, mode: 'design' }); await runCommandOn(c.openTab, 'convertVba'); return; }
      try {
        if (await convertCommentedModule(c.name, c.modal) === 'notCommented') await c.modal.confirm({ titleKey: 'module.convertVba.title', messageKey: 'module.convertVba.notCommented', buttons: ['ok'] });
      } catch (e) { const m = errorMessage(e); await c.modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: m.key, params: m.params, buttons: ['ok'] }); }
    } },
]);
