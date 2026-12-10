// Une section d'un formulaire en mode Formulaire : ses contrôles à leur place (twips -> px), dans l'ordre du document (z-order),
// chaque étiquette attachée liée à son contrôle, chaque erreur sous le contrôle lié au champ.
import { Fragment, type ReactNode } from 'react';
import { colorCss, isColorValue, type ColorValue } from '../../shared/design/colors';
import type { ControlDef, DesignDoc, SectionDef } from '../../shared/design/model';
import { pictureCss } from '../../shared/design/picture-css';
import { defaultFor, effectiveProp, PROPERTY_CATALOG } from '../../shared/design/properties';
import { useDocPicture } from '../design/resources';
import { twipsToPx } from '../designer/units';
import { errorMessage } from '../shell/Modal';
import { CheckBoxCtl } from './controls/CheckBoxCtl';
import { ComboBoxCtl } from './controls/ComboBoxCtl';
import { MultiComboCtl, MultiListCtl } from './controls/MultiValueCtl';
import { isMultiValues } from '../../shared/multi-values';
import { CommandButtonCtl } from './controls/CommandButtonCtl';
import { ChartCtl } from './controls/ChartCtl';
import { ImageCtl } from './controls/ImageCtl';
import { LabelCtl } from './controls/LabelCtl';
import { NavigationCtl } from './controls/NavigationCtl';
import { ListBoxCtl } from './controls/ListBoxCtl';
import { OptionGroupCtl } from './controls/OptionGroupCtl';
import { labelTarget, placed, type RunCtx } from './controls/run-ctx';
import { AttachmentCtl } from './controls/AttachmentCtl';
import { ShapeCtl } from './controls/ShapeCtl';
import { SubformCtl } from './controls/SubformCtl';
import { TabCtl } from './controls/TabCtl';
import { ToggleButtonCtl } from './controls/ToggleButtonCtl';
import { TextBoxCtl } from './controls/TextBoxCtl';
import { EmptyCells } from './EmptyCells';
import { useDocTheme } from '../design/doc-theme';
import { conditionStyle, gridlineStyle, prop, tabSequence, type ThemeCtx } from './run-model';

const BACK = PROPERTY_CATALOG.find((d) => d.name === 'BackColor')!;

/** One control (and its attached labels), placed relative to `origin` (a container) or to the section. */
function renderControl(c: ControlDef, x: RunCtx, tc: ThemeCtx, origin: ControlDef | null, z?: number, forId?: string): ReactNode {
  if (prop(c, 'Visible') === false) return null;
  const base = placed(c, origin, tc);
  const style = { ...base, ...conditionStyle(c, x.results, base), ...(z === undefined ? {} : { zIndex: z }) };
  const child = (k: ControlDef, o: ControlDef, id?: string) => renderControl(k, x, tc, o, undefined, id);
  const p = { c, x, style };
  let el: ReactNode;
  switch (c.kind) {
    case 'textBox': el = <TextBoxCtl {...p} />; break;
    case 'label': el = <LabelCtl {...p} forId={forId} />; break;
    case 'checkBox': case 'optionButton': el = <CheckBoxCtl {...p} />; break;
    case 'optionGroup': el = <OptionGroupCtl {...p} renderChild={child} />; break;
    case 'commandButton': el = <CommandButtonCtl {...p} />; break;
    case 'toggleButton': el = <ToggleButtonCtl {...p} />; break;
    case 'image': el = <ImageCtl {...p} />; break;
    case 'line': case 'rectangle': case 'pageBreak': el = <ShapeCtl {...p} />; break;
    case 'tabControl': el = <TabCtl {...p} renderChild={child} />; break;
    case 'comboBox': el = isMultiValues(c.props.MultiValues) ? <MultiComboCtl {...p} /> : <ComboBoxCtl {...p} />; break;
    case 'listBox': el = isMultiValues(c.props.MultiValues) ? <MultiListCtl {...p} /> : <ListBoxCtl {...p} />; break;
    case 'subform': el = <SubformCtl {...p} />; break;
    case 'navigationControl': el = <NavigationCtl {...p} />; break;
    case 'chart': el = <ChartCtl {...p} />; break;
    case 'attachment': el = <AttachmentCtl {...p} />; break;
    default: el = null;
  }
  const container = c.kind === 'optionGroup' || c.kind === 'tabControl';
  const err = x.errors[c.name];
  const listError = x.lists[c.name]?.error;
  const note = listError === undefined ? undefined : (() => { const m = errorMessage(listError); return x.t('form.list.sourceError', { message: x.t(m.key, m.params) }); })();
  const grid = gridlineStyle(c, origin ?? undefined, tc);
  const s = style as { left: number; top: number; height: number; width: number };
  return (
    <Fragment key={c.name}>
      {el}
      {grid && <div aria-hidden data-testid={`form-grid-${c.name}`} style={z === undefined ? grid : { ...grid, zIndex: z }} />}
      {!container && (c.children ?? []).map((k) => renderControl(k, x, tc, origin, z, x.id(c.name)))}
      {err !== undefined && (
        <div role="alert" id={`${x.id(c.name)}-err`} className="frun-error" data-testid={`form-error-${c.name}`}
          style={{ left: s.left, top: s.top + s.height + 2, minWidth: s.width }}>{err}</div>
      )}
      {note !== undefined && (
        <div role="status" id={`${x.id(c.name)}-note`} className="frun-note" data-testid={`form-list-note-${c.name}`}
          style={{ left: s.left, top: s.top + s.height + (err === undefined ? 2 : 24), minWidth: s.width }}>{note}</div>
      )}
    </Fragment>
  );
}

/** `alt`: every other row of a continuous or printed form, drawn on the section's Alternate Back Color when it has one. */
export function FormSection({ doc, section, x, width, alt }: { doc: DesignDoc; section: SectionDef; x: RunCtx; width: number; alt?: boolean }) {
  const tc = useDocTheme();
  const picture = useDocPicture(doc.props);
  const own = alt && isColorValue(section.props.AlternateBackColor) ? section.props.AlternateBackColor : effectiveProp(section.props, 'BackColor', section.kind, 'form');
  const back = colorCss(own, (defaultFor(BACK, section.kind, 'form') ?? 'theme:surface') as ColorValue, tc);
  // DOM order: the tab stops in tab order, then the rest; the paint order stays the document's (z-index)
  const seq = tabSequence(section, x.pages);
  const rank = (i: number) => { const k = seq.indexOf(section.controls[i].name); return k < 0 ? seq.length + i : k; };
  const order = section.controls.map((_, i) => i).sort((a, b) => rank(a) - rank(b));
  return (
    // a click on the section itself, not on a control: the form's On Click / On Dbl Click
    <div className="frun-section" data-testid={`form-section-${section.kind}`} style={{ height: twipsToPx(section.height), width, backgroundColor: back, ...(picture && pictureCss(picture)) }}
      onClick={(e) => { if (e.target === e.currentTarget) void x.raise('OnClick'); }}
      onDoubleClick={(e) => { if (e.target === e.currentTarget) void x.raise('OnDblClick'); }}>
      <EmptyCells doc={doc} section={section} />
      {order.map((i) => {   // a layout label: linked to its control (<label for>), hidden with it
        const to = labelTarget(section.controls[i], section, x);
        return to && prop(to, 'Visible') === false ? null : renderControl(section.controls[i], x, tc, null, i, to && x.id(to.name));
      })}
    </div>
  );
}
