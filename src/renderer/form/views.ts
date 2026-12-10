// Affichages d'un formulaire en mode Exécution (module pur) : affichage selon le mode de l'onglet (M10 : Formulaire = `run`,
// Feuille de données = `datasheet`), fenêtre visible du formulaire continu, colonnes de la feuille de données.
import type { CSSProperties } from 'react';
import type { ControlDef, DesignDoc } from '../../shared/design/model';
import { labelOf } from '../../shared/design/layout';
import { effectiveProp } from '../../shared/design/properties';
import type { SourceInfo } from '../../shared/record-source';
import { pxToTwips, twipsToPx } from '../designer/units';
import { currentBaseOptions } from '../shell/startup';
import { boundField } from './control-values';
import { autoWidth } from './form-def';

export type RunView = 'single' | 'continuous' | 'datasheet';

const holdsSubform = (cs: ControlDef[]): boolean => cs.some((c) => c.kind === 'subform' || holdsSubform(c.children ?? []));

/** Datasheet view is allowed unless props.AllowDatasheetView is false. */
export const allowsDatasheet = (doc: DesignDoc): boolean => effectiveProp(doc.props, 'AllowDatasheetView', 'form') !== false;
/** Form view is allowed unless props.AllowFormView is false. Access refuses both views off (it takes the value back): one stays, Form view here. */
export const allowsFormView = (doc: DesignDoc): boolean => effectiveProp(doc.props, 'AllowFormView', 'form') !== false || !allowsDatasheet(doc);

/** Default View (props.DefaultView), Single Form otherwise; Single Form for Continuous Forms with a subform in the Detail (Access).
 *  A Default View the form does not allow gives way to the one it does (Allow Form View / Allow Datasheet View). */
export function initialView(doc: DesignDoc): RunView {
  const v = effectiveProp(doc.props, 'DefaultView', 'form');
  const r: RunView = v === 'continuous' ? (holdsSubform(doc.sections.find((s) => s.kind === 'detail')?.controls ?? []) ? 'single' : v) : v === 'datasheet' ? v : 'single';
  return r === 'datasheet' ? (allowsDatasheet(doc) ? r : 'single') : allowsFormView(doc) ? r : 'datasheet';
}

/** Datasheet view for the `datasheet` mode; Form view (`run`): the Default View, Single Form in place of Datasheet. */
export function runViewFor(mode: 'run' | 'datasheet', doc: DesignDoc): RunView {
  if (mode === 'datasheet') return 'datasheet';
  const v = initialView(doc);
  return v === 'datasheet' ? 'single' : v;
}

/** The mode a form opens in from the Navigation Pane. */
export function openingMode(doc: DesignDoc): 'run' | 'datasheet' {
  return initialView(doc) === 'datasheet' ? 'datasheet' : 'run';
}

/** Le mode Page d'un formulaire (ou d'un état, L3) est permis sauf si props.AllowLayoutView vaut false. */
/** Also off when the base's Enable Layout View option is off. */
export const allowsLayout = (doc: DesignDoc, kind: 'form' | 'report' = 'form'): boolean => currentBaseOptions().layoutView && effectiveProp(doc.props, 'AllowLayoutView', kind) !== false;

const decided = new Set<string>();
/** True the first time a form view of this tab asks (tab ids are never reused): only then does the opening view apply. */
export function firstRun(tabId: string): boolean {
  if (decided.has(tabId)) return false;
  decided.add(tabId);
  return true;
}

/** The form body's style for its Scroll Bars, over what the anchoring holds (`held`). One bar hidden: its axis is clipped, as in Access (the focus still brings
 *  a control into view). Neither bar: the body still scrolls, by the wheel and the keys, and shows no bar. */
export function scrollStyle(doc: DesignDoc, held?: CSSProperties): CSSProperties | undefined {
  const v = effectiveProp(doc.props, 'ScrollBars', 'form');
  if (v === 'neither') return { ...held, scrollbarWidth: 'none' };
  return v === 'horizontal' || v === 'vertical' ? { ...held, [v === 'vertical' ? 'overflowX' : 'overflowY']: 'hidden' } : held;
}

/** Rows [start, end[ shown at scrollTop in a viewport, with `overscan` rows more on each side. */
export function visibleRange(scrollTop: number, viewport: number, rowHeight: number, total: number, overscan = 2): [number, number] {
  const start = Math.max(0, Math.floor(Math.max(0, scrollTop) / rowHeight) - overscan);
  const end = Math.min(total, Math.ceil((Math.max(0, scrollTop) + viewport) / rowHeight) + overscan);
  return [Math.min(start, end), end];
}

export interface SheetColumn { control: string; field: string | null; title: string; width: number /* px */ }

const SHEET_KINDS: ControlDef['kind'][] = ['textBox', 'checkBox', 'optionGroup', 'comboBox', 'listBox', 'attachment'];

/** The Detail's input controls (an option group is one, not its options): those with a Column Order first, by it, then the others
 *  in tab order (TabIndex, then document order; Tab Stop does not matter), as Access (measured: only the order of the values counts,
 *  a gap or a value past the count changes nothing); title: the attached label's Caption without its trailing `:`, else the control's name. */
export function datasheetColumns(doc: DesignDoc, info: SourceInfo): SheetColumn[] {
  const detail = doc.sections.find((s) => s.kind === 'detail');
  const out: ControlDef[] = [];
  const walk = (cs: ControlDef[]) => cs.forEach((c) => {
    if (SHEET_KINDS.includes(c.kind)) out.push(c);
    if (c.kind !== 'optionGroup') walk(c.children ?? []);
  });
  walk(detail?.controls ?? []);
  const key = (c: ControlDef, n: 'ColumnOrder' | 'TabIndex') => (typeof c.props[n] === 'number' ? c.props[n] : Number.MAX_SAFE_INTEGER);
  return out.map((c, i) => ({ c, i })).sort((a, b) => key(a.c, 'ColumnOrder') - key(b.c, 'ColumnOrder') || key(a.c, 'TabIndex') - key(b.c, 'TabIndex') || a.i - b.i).map(({ c }) => {
    // Étiquette attachée, sinon celle qu'une disposition a détachée (Empilé : colonne 0 ; Tabulaire : en-tête).
    const attached = (c.children ?? []).find((k) => k.kind === 'label')?.props.Caption;
    const caption = attached ?? labelOf(doc, c.name)?.props.Caption;
    const title = typeof caption === 'string' && caption.trim() ? caption.replace(/\s*:\s*$/, '') : c.name;
    const f = boundField(c, info);
    // ColumnWidth (twips entiers > 0) d'abord. Sinon un membre de disposition prend la largeur naturelle de son champ (sa Width est celle de la colonne de données), un autre sa Width.
    const cw = c.props.ColumnWidth;
    const w = typeof cw === 'number' && Number.isInteger(cw) && cw > 0 ? cw : c.props.LayoutID && f ? autoWidth(f)?.width ?? c.width : c.width;
    return { control: c.name, field: f?.name ?? null, title, width: twipsToPx(w) };
  });
}

/** The definition with each named control's ColumnWidth set to its dragged width (px -> twips); the same doc when nothing changes. */
/** The Datasheet-view columns in the order given: each named control gets Column Order 1, 2, … (as Access's object model counts them). */
export function withColumnOrder(doc: DesignDoc, order: readonly string[]): DesignDoc {
  const map = (cs: ControlDef[]): ControlDef[] => cs.map((c) => {
    const at = order.indexOf(c.name);
    const kids = c.children && map(c.children);
    return at < 0 && !kids ? c : { ...c, props: at < 0 ? c.props : { ...c.props, ColumnOrder: at + 1 }, ...(kids ? { children: kids } : {}) };
  });
  return { ...doc, sections: doc.sections.map((s) => ({ ...s, controls: map(s.controls) })) };
}

export function withColumnWidths(doc: DesignDoc, widths: Record<string, number>): DesignDoc {
  let changed = false;
  const map = (cs: ControlDef[]): ControlDef[] => cs.map((c) => {
    const w = widths[c.name] === undefined ? undefined : pxToTwips(widths[c.name]);
    const kids = c.children && map(c.children);
    const same = (w === undefined || c.props.ColumnWidth === w) && (!kids || kids.every((k, i) => k === c.children![i]));
    if (same) return c;
    changed = true;
    return { ...c, props: w === undefined ? c.props : { ...c.props, ColumnWidth: w }, ...(kids ? { children: kids } : {}) };
  });
  const sections = doc.sections.map((s) => ({ ...s, controls: map(s.controls) }));
  return changed ? { ...doc, sections } : doc;
}
