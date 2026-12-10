// A subform or subreport control in Design view: the saved design of its Source Object drawn inside the frame, as Access does: the
// section bars, the controls (by the same preview code as the main canvas, `render`), the theme and the background of the
// subobject, at the same scale, clipped, with scrollbars when it is larger. It is a picture: nothing in it takes a pointer or the
// focus (the frame is the control), no event, no expression and no Python runs; pictures and charts follow the main canvas' rules.
import { createContext, memo, useContext, useMemo, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Table2 } from 'lucide-react';
import type { ControlDef, DesignDoc, SectionDef } from '../../shared/design/model';
import { cellControl } from '../../shared/design/layout';
import { docWidth, sectionHidden } from '../designer/designer-model';
import { emptyCells } from '../designer/layout-outline';
import { shownControls } from '../designer/tab-pages';
import { gridStep, twipsToPx } from '../designer/units';
import { ChartDocSource } from '../form/controls/ChartCtl';
import { DocThemeProvider, useAppMode } from './theme-context';
import { useSubLook, type SubIo, type SubKind } from './sub-design';

const px = (tw: number): string => `${twipsToPx(tw)}px`;
/** The objects the drawing sits in, from the outermost: a name met again is a subobject that holds itself. */
const Chain = createContext<readonly string[] | null>(null);

export interface SubDesignProps {
  kind: SubKind;
  /** The Source Object, and the name of the object that holds the control. */
  name: string;
  owner: string;
  io: SubIo;
  /** The preview of one control of the subobject, the host's own (stable: the frame is redrawn when the subobject changes only). */
  render(c: ControlDef, s: SectionDef): ReactNode;
  label(s: SectionDef, doc: DesignDoc): string;
  /** Layout view: the records instead of the design: the Detail drawn `rows` times, each control through `render(c, s, row)`. */
  live?: { rows: number; render(c: ControlDef, s: SectionDef, row: number): ReactNode };
  style?: CSSProperties;
}

/** The control's frame. A form is drawn on the application's mode, a report always light (as its own Design view). */
export function SubDesign(p: SubDesignProps) {
  const { t } = useTranslation();
  const outer = useContext(Chain);
  const chain = useMemo(() => outer ?? [p.owner], [outer, p.owner]);
  const look = useSubLook(p.kind, p.name.trim(), p.io, chain);
  const inner = useMemo(() => [...chain, p.name.trim()], [chain, p.name]);
  const note = (key: string, icon?: ReactNode) => <div className="dz-sub-note" data-testid={`sub-note-${look.state}`}>{icon}{t(key, { name: p.name.trim() })}</div>;
  let body: ReactNode = null;
  switch (look.state) {
    case 'ready': body = <Chain.Provider value={inner}><Drawing doc={look.doc} kind={p.kind} render={p.render} label={p.label} live={p.live} /></Chain.Provider>; break;
    case 'table': case 'query': body = <Fields fields={look.fields} />; break;
    case 'missing': body = note('designer.sub.missing'); break;
    case 'recursive': body = note('designer.sub.recursive'); break;
    case 'unreadable': body = note('designer.sub.unreadable'); break;
    default: break;   // loading, or no Source Object: an empty frame, as Access
  }
  return <div className={`dz-sub dz-sub-${look.state}${p.live && look.state === 'ready' ? ' is-live' : ''}`} style={p.style} data-subdesign={look.state} data-testid="sub-design" aria-hidden>{body}</div>;
}

/** A table or a query: its datasheet's header, its field names (Access shows the datasheet). */
function Fields({ fields }: { fields: string[] }) {
  return <div className="dz-sub-fields" data-testid="sub-fields"><Table2 size={14} aria-hidden />{fields.map((f) => <span key={f}>{f}</span>)}</div>;
}

/** The drawing: a form's or report's sections, memoised on the design read (the frame never redraws for the main canvas' gestures). */
const Drawing = memo(function Drawing({ doc, kind, render, label, live }: { doc: DesignDoc; kind: SubKind; render: SubDesignProps['render']; label: SubDesignProps['label']; live: SubDesignProps['live'] }) {
  const width = docWidth(doc, kind);
  const step = twipsToPx(gridStep(doc));
  const appMode = useAppMode();
  return (
    <DocThemeProvider docProps={doc.props} mode={kind === 'report' ? 'light' : appMode}>
      <ChartDocSource.Provider value={doc.recordSource ?? null}>
        <div className="dz-sub-corner" aria-hidden />
        <div className="dz-sub-sheet" style={{ width: px(width) }} {...{ inert: '' }}>
          {doc.sections.map((s, i) => sectionHidden(s) ? null : (
            <div key={i} className="dz-sub-block">
              <div className="dz-sub-band" data-testid={`sub-section-${s.kind}`}>{label(s, doc)}</div>
              {Array.from({ length: live && s.kind === 'detail' ? Math.max(1, live.rows) : 1 }, (_, k) => (
                <div key={k} className="dz-body dz-sub-body" style={{ height: px(s.height), backgroundSize: `${step}px ${step}px`, ...(live ? { backgroundImage: 'none' } : {}) }}>
                  {emptyCells(doc, i).map((c) => (
                    <div key={cellControl(c).name} className="dz-ctl dz-cellfill" style={{ left: px(c.rect.left), top: px(c.rect.top), width: px(c.rect.width), height: px(c.rect.height) }}>{render(cellControl(c), s)}</div>
                  ))}
                  {shownControls(s.controls, undefined).map((c) => (
                    <div key={c.name} className="dz-ctl" style={{ left: px(c.left), top: px(c.top), width: px(c.width), height: px(c.height) }}>{live ? live.render(c, s, k) : render(c, s)}</div>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      </ChartDocSource.Provider>
    </DocThemeProvider>
  );
});
