// Affichage Formulaire unique : en-tête en haut, Détail défilant au milieu (sélecteur d'enregistrement à gauche), pied en bas,
// barre de messages et barre de navigation.
import { ChevronRight, Pencil } from 'lucide-react';
import { useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { DesignDoc } from '../../shared/design/model';
import { effectiveProp } from '../../shared/design/properties';
import { NavigationBar } from '../datasheet/NavigationBar';
import { twipsToPx } from '../designer/units';
import { type RunCtx, readOnlyNote } from './controls/run-ctx';
import { FormSection } from './FormSection';
import { PrintAllRows } from './PrintAllRows';
import { useAnchored } from './use-anchored';
import { scrollStyle } from './views';

export interface SingleFormProps {
  doc: DesignDoc; x: RunCtx; root: RefObject<HTMLDivElement>;
  messages: string[];                     // errors on fields no control shows (form-message)
  filter: 'none' | 'on' | 'off';
  onGo(row: number): void; onNew(): void; onToggleFilter(): void;
  onSelector?: () => void;   // a click on the record selector: saves the record and selects it
  printRows?: number[] | null;            // E6c: the records the print-only block renders while `print` runs
  rowCtx?(i: number): RunCtx;             // another record's context (the print-only block)
}

export function SingleFormView({ doc: design, x, root, messages, filter, onGo, onNew, onToggleFilter, onSelector, printRows, rowCtx }: SingleFormProps) {
  const { t } = useTranslation();
  const body = useRef<HTMLDivElement>(null);
  const bound = design.recordSource !== null;   // an unbound form has no records: no selector, no navigation bar
  const selectors = bound && effectiveProp(design.props, 'RecordSelectors', 'form') !== false;
  const { doc, width, overflow } = useAnchored(design, body, true, selectors ? 18 : 0);   // anchoring: a derived doc, only rendered
  const shown = (kind: string) => doc.sections.find((s) => s.kind === kind && s.props.Visible !== false);
  const [header, detail, footer] = [shown('formHeader'), shown('detail'), shown('formFooter')];
  const nav = bound && effectiveProp(doc.props, 'NavigationButtons', 'form') !== false;
  const { snap } = x;
  return (
    <div className={selectors ? "frun frun-sel" : "frun"} ref={root} data-testid="form-run" data-record-keys>
      {header && <div className="frun-fixed"><FormSection doc={doc} section={header} x={x} width={width} /></div>}
      <div className="frun-body" ref={body} style={scrollStyle(design, overflow)} data-testid="form-body">
        {detail && (
          <div className="frun-detail">
            {selectors && (
              <div className="frun-selector" data-testid="form-selector" data-selected={x.selected ? "true" : undefined} style={{ height: twipsToPx(detail.height) }} onClick={onSelector}>
                {snap.dirty
                  ? <span data-testid="form-dirty" title={t('form.dirty')}><Pencil className="ic ic-sm" aria-hidden /><span className="sr-only">{t('form.dirty')}</span></span>
                  : <ChevronRight className="ic ic-sm" aria-hidden />}
              </div>
            )}
            <FormSection doc={doc} section={detail} x={x} width={width} />
          </div>
        )}
      </div>
      {rowCtx && <PrintAllRows doc={doc} detail={detail} rows={printRows} x={x} rowCtx={rowCtx} width={width} />}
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
