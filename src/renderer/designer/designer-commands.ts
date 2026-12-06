// Ruban › Organiser › Taille et classement : menus Taille/Espace et Aligner, Premier plan, Arrière-plan -> actions du concepteur.
import type { CommandHandlers } from '../shell/ribbon-model';
import { updateControl } from '../../shared/design/control-tree';
import { findControl, type ArrangeOp, type DesignerAction, type DesignerState } from './designer-model';

export type ArrangeMenu = 'sizeSpace' | 'align';

/** Dans l'ordre d'Access ; Aimanter à la grille est un élément du menu Taille/Espace. */
export const ARRANGE_MENUS: Record<ArrangeMenu, (ArrangeOp | 'toggleSnap')[]> = {
  sizeSpace: ['sizeToFit', 'sizeToTallest', 'sizeToShortest', 'sizeToWidest', 'sizeToNarrowest', 'sizeToGrid', 'spaceHorizontalEqual', 'spaceHorizontalIncrease',
    'spaceHorizontalDecrease', 'spaceVerticalEqual', 'spaceVerticalIncrease', 'spaceVerticalDecrease', 'toggleSnap'],
  align: ['alignToGrid', 'alignLeft', 'alignRight', 'alignTop', 'alignBottom'],
};

/** …ToGrid dès 1 contrôle, space…Equal dès 3, les autres dès 2 ; toggleSnap toujours. */
export function arrangeItemEnabled(op: ArrangeOp | 'toggleSnap', selected: number): boolean {
  if (op === 'toggleSnap') return true;
  return selected >= (op.endsWith('ToGrid') || op === 'sizeToFit' ? 1 : op.endsWith('Equal') ? 3 : 2);
}

export const selectedCount = (s: DesignerState): number => (s.selection.kind === 'controls' ? s.selection.names.length : 0);

/** Subform / Subreport in New Window: the Source Object of the one selected subform (or subreport) control, else null. */
export function subObjectOf(s: DesignerState): string | null {
  if (s.selection.kind !== 'controls' || s.selection.names.length !== 1) return null;
  const c = findControl(s.doc, s.selection.names[0]!)?.control;
  return c?.kind === 'subform' && typeof c.props.SourceObject === 'string' && c.props.SourceObject.trim() ? c.props.SourceObject.trim() : null;
}

/** À fusionner dans l'unique `registerCommands` de la vue hôte. Sans sélection, seul Taille/Espace reste (pour Aimanter à la grille ;
 *  ses autres éléments sont désactivés par arrangeItemEnabled) : les autres ne sont pas enregistrés, le ruban les désactive. */
export function designerCommands(dispatch: (a: DesignerAction) => void, openMenu: (m: ArrangeMenu) => void, selected: number): CommandHandlers {
  const sizeSpace = () => openMenu('sizeSpace');
  if (!selected) return { sizeSpace };
  return {
    sizeSpace,
    align: () => openMenu('align'),
    bringToFront: () => dispatch({ type: 'arrange', op: 'bringToFront' }),
    sendToBack: () => dispatch({ type: 'arrange', op: 'sendToBack' }),
  };
}

/** Paramètres du graphique : un seul pas d'annulation pour tout le correctif sur les graphiques nommés ; une valeur `undefined` retire la clé. */
export function setChartProps(names: string[], patch: Record<string, unknown>): DesignerAction {
  return { type: 'edit', apply: (doc) => names.reduce((d, n) => updateControl(d, n, (c) => {
    if (c.kind !== 'chart') return c;
    const props = { ...c.props };
    for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete props[k]; else props[k] = v; }
    return { ...c, props };
  }), doc) };
}
/** Annuler / Rétablir de la barre d'outils Accès rapide : l'historique du concepteur (Ctrl+Z / Ctrl+Y le font aussi). */
export function historyCommands(dispatch: (a: DesignerAction) => void): CommandHandlers {
  return { undo: () => dispatch({ type: 'undo' }), redo: () => dispatch({ type: 'redo' }) };
}
/** Leurs états : grisés sans passé, sans futur. */
export const historyStates = (s: Pick<DesignerState, 'past' | 'future'>): { undo: { enabled: boolean }; redo: { enabled: boolean } } =>
  ({ undo: { enabled: s.past.length > 0 }, redo: { enabled: s.future.length > 0 } });
