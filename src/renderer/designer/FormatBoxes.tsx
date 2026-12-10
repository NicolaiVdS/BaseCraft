// Inscrit, pour la vue hôte, ce que montrent les boîtes du ruban Format et les boutons enfoncés (format-boxes.ts). Sans rendu :
// dans le fournisseur de thème, d'où la police du thème se lit.
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { SectionDef } from '../../shared/design/model';
import { registerCommandStates, type CommandState } from '../shell/ribbon-model';
import { useDocTheme } from '../design/theme-context';
import type { DesignerAction, DesignerState } from './designer-model';
import { formatBoxStates } from './format-boxes';
import { useSystemFamilies } from '../system-fonts';

export function FormatBoxes(p: { tabId: string; behind: boolean; state: DesignerState; dispatch: (a: DesignerAction) => void; sectionLabel(s: SectionDef, i: number): string }) {
  const { t } = useTranslation();
  const { theme } = useDocTheme();
  const installed = useSystemFamilies();
  const states = formatBoxStates(p.state, p.dispatch, p.sectionLabel, theme, t, installed);
  const live = useRef(states);
  live.current = states;
  // what is shown (not the closures, which read `live`): the registration changes with the selection, an undo, the sheet, the painter
  const shown = JSON.stringify(states);
  const { tabId, behind } = p;
  useEffect(() => {
    if (behind) return;
    const frozen: Partial<Record<string, CommandState>> = JSON.parse(shown);
    const own = Object.fromEntries(Object.entries(frozen).map(([id, s]) => {
      const box = s?.box;
      return [id, box ? { ...s, box: { ...box, apply: (x: string) => live.current[id as keyof typeof live.current]?.box?.apply?.(x),
        bind: () => live.current[id as keyof typeof live.current]?.box?.apply, valid: (x: string) => live.current[id as keyof typeof live.current]?.box?.valid?.(x) ?? true,
        note: (d: string) => live.current[id as keyof typeof live.current]?.box?.note?.(d) ?? null } } : s];
    }));
    return registerCommandStates(tabId, own);
  }, [tabId, behind, shown]);
  return null;
}
