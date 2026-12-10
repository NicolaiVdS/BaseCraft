// Affichage Formulaires continus : le Détail répété pour chaque enregistrement (seules les lignes visibles sont dans le DOM,
// placées en absolu ; la ligne courante y reste toujours, pour garder le focus), en-tête et pied fixes, sélecteur
// d'enregistrement sur la ligne courante, le nouvel enregistrement en dernier. Les contrôles sont ceux du formulaire unique.
// Test ids : chaque ligne répète ceux du Détail (form-ctl-<nom>…) ; un test les cherche dans sa ligne (form-row-<i>).
import { ChevronRight, Pencil } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { effectiveProp } from '../../shared/design/properties';
import { NavigationBar } from '../datasheet/NavigationBar';
import { twipsToPx } from '../designer/units';
import { type RunCtx, readOnlyNote } from './controls/run-ctx';
import { FormSection } from './FormSection';
import { PrintAllRows } from './PrintAllRows';
import { useAnchored } from './use-anchored';
import type { SingleFormProps } from './SingleFormView';
import { scrollStyle, visibleRange } from './views';

export interface ContinuousFormProps extends SingleFormProps {
  rowCtx(i: number): RunCtx;   // another row's context (the current row uses x)
  onRowSelector?: (i: number) => void;   // the selector of another row clicked: moves there (saving this one) and selects it
  onRow(i: number): void;      // another row clicked elsewhere than on a control (its selector, a label, its background)
}

/** What takes the focus on a click (its focus makes its row current, the form's goRow): the row's click leaves it alone. */
const TAKES_FOCUS = 'input, textarea, button, label[for], [role="listbox"], [role="radio"], [role="tab"], [tabindex]:not([tabindex="-1"])';

export function ContinuousFormView({ doc: design, x, rowCtx, root, messages, filter, onGo, onNew, onToggleFilter, onSelector, onRowSelector, onRow, printRows }: ContinuousFormProps) {
  const { t } = useTranslation();
  const body = useRef<HTMLDivElement>(null);
  const bound = design.recordSource !== null;   // an unbound form: one row, no selector, no navigation bar
  const selectors = bound && effectiveProp(design.props, 'RecordSelectors', 'form') !== false;
  const { doc, width, overflow } = useAnchored(design, body, false, selectors ? 18 : 0);   // horizontal anchoring only: each row keeps its height
  const shown = (kind: string) => doc.sections.find((s) => s.kind === kind && s.props.Visible !== false);
  const [header, detail, footer] = [shown('formHeader'), shown('detail'), shown('formFooter')];
  const nav = bound && effectiveProp(doc.props, 'NavigationButtons', 'form') !== false;
  const { snap } = x;
  const rowH = Math.max(1, twipsToPx(detail?.height ?? 0));
  const count = !detail ? 0 : bound ? snap.total + (snap.canAdd ? 1 : 0) : 1;
  const current = bound ? snap.index : 0;
  const [port, setPort] = useState({ top: 0, height: 0 });
  const armed = useRef<number | null>(null);   // the row a click began on while it was not current

  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => setPort({ top: el.scrollTop, height: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // the current record kept in view (navigation, Tab past the last control, a new record)
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || snap.status !== 'ready') return;
    const top = current * rowH;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + rowH > el.scrollTop + el.clientHeight) el.scrollTop = top + rowH - el.clientHeight;
  }, [current, snap.status, rowH]);

  const [start, end] = visibleRange(port.top, port.height, rowH, count);
  const rows = Array.from({ length: end - start }, (_, k) => start + k);
  if (current < count && (current < start || current >= end)) rows.push(current);
  const selectorOf = (i: number) => {
    if (i !== current) return <div className="frun-selector" style={{ height: rowH }} />;
    return (
      <div className="frun-selector is-current" data-testid="form-selector" data-selected={x.selected ? "true" : undefined} style={{ height: rowH }} onClick={onSelector}>
        {snap.dirty
          ? <span data-testid="form-dirty" title={t('form.dirty')}><Pencil className="ic ic-sm" aria-hidden /><span className="sr-only">{t('form.dirty')}</span></span>
          : <ChevronRight className="ic ic-sm" aria-hidden />}
      </div>
    );
  };
  return (
    <div className={selectors ? "frun frun-sel" : "frun"} ref={root} data-testid="form-run" data-record-keys>
      {header && <div className="frun-fixed"><FormSection doc={doc} section={header} x={x} width={width} /></div>}
      <div className="frun-body" ref={body} style={scrollStyle(design, overflow)} data-testid="form-rows" onScroll={(e) => setPort({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}>
        {detail && (
          // ponytail: one spacer as tall as every row; Chromium caps an element near 33.5 M px (about 800 000 rows of 40 px),
          // beyond that the last rows cannot be scrolled to: scale the scroll position if forms ever get that many
          // any press forgets the last one's row: a right click or a drag released elsewhere never swallows the next click
          <div className="frun-rows" style={{ height: count * rowH, width: width + (selectors ? 18 : 0) }} onMouseDownCapture={() => { armed.current = null; }}>
            {rows.map((i) => (
              <div key={i} className={effectiveProp(doc.props, 'DividingLines', 'form') === true ? 'frun-detail frun-row frun-divided' : 'frun-detail frun-row'} data-testid={`form-row-${i}`} data-current={i === current} data-row-other={i === current ? undefined : ''}
                style={{ top: i * rowH }}
                onMouseDown={i === current ? undefined : (e) => {
                  if (e.button !== 0) return;
                  armed.current = i;
                  if ((e.target as Element).closest(TAKES_FOCUS)) return;
                  e.preventDefault();   // the focus stays in its control, then follows to the same control on this row
                  if (onRowSelector && (e.target as Element).closest('.frun-selector')) onRowSelector(i); else onRow(i);
                }}
                onClickCapture={(e) => {
                  // a click begun on another row only moves to it: never a check box ticked or an option chosen by it (the
                  // row may already be current when the click ends)
                  if (armed.current === i) { e.preventDefault(); e.stopPropagation(); }
                  armed.current = null;
                }}>
                {selectors && selectorOf(i)}
                <FormSection doc={doc} section={detail} x={i === current ? x : rowCtx(i)} width={width} alt={i % 2 === 1} />
              </div>
            ))}
          </div>
        )}
      </div>
      <PrintAllRows doc={doc} detail={detail} rows={printRows} x={x} rowCtx={rowCtx} width={width} />
      {footer && <div className="frun-fixed"><FormSection doc={doc} section={footer} x={x} width={width} /></div>}
      {messages.length > 0 && (
        <div className="frun-message" role="alert" aria-label={t('form.message')} data-testid="form-message">
          {messages.map((m, i) => <div key={i}>{m}</div>)}
        </div>
      )}
      {nav && (
        <NavigationBar current={snap.status === 'ready' ? snap.index : null} count={snap.total} canAdd={snap.canAdd}
          filter={filter} onGo={onGo} onNew={onNew} onToggleFilter={onToggleFilter} note={readOnlyNote(x)} busy={snap.busy} caption={String(effectiveProp(doc.props, 'NavigationCaption', 'form') ?? '')} />
      )}
    </div>
  );
}
