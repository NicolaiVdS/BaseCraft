// Registre type de document + mode → vue. Chaque lot inscrit ses vues ici par registerDocumentView ; sans vue, « non disponible ».
// Les vues des concepteurs (et la fenêtre Relations) s'inscrivent depuis design/entry.ts : absentes d'une base runtime (B5).
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { DatasheetView } from '../datasheet/DatasheetView';
import { isReadOnlySystemTable } from '../../shared/nav-view';
import { FormRunView } from '../form/FormRunView';
import { isPopup, type DocTab } from '../state/app-state';
import { QueryRunView } from '../query/QueryRunView';
import { unsavedRunDoc, unsavedRunSql } from '../query/unsaved-run';
import type { DocViewProps } from './DocumentTabs';
import type { AppDispatch } from './nav-menu';
import { DocGuard } from './ErrorGuard';
import { runModeNow } from './ribbon-model';
import { ReportPreviewView } from '../report/ReportPreviewView';

type ViewMode = 'design' | 'run' | 'layout' | 'state';
// `var`, créé au premier usage : design/entry.ts inscrit ses vues par un cycle d'imports (ce module → DatasheetView → design/entry)
// qui peut l'évaluer avant le corps de ce module ; un `const` serait alors encore inaccessible (TDZ), quel que soit l'ordre des imports.
var views: Map<string, ComponentType<DocViewProps>> | undefined;

/** A table's Datasheet is its Run view. */
export function registerDocumentView(kind: DocTab['kind'], mode: ViewMode, view: ComponentType<DocViewProps>): void {
  (views ??= new Map()).set(`${kind}:${mode}`, view);
}

/** A view is registered for `kind` in `mode` (the Navigation Pane's generic Open and Design View are enabled only then). */
export function hasDocumentView(kind: DocTab['kind'], mode: ViewMode): boolean { return !!views?.has(`${kind}:${mode}`); }

/** A bc_ table (Show System Objects) opens read-only through a SELECT (the table engine does not know it); USys* tables open as any table. */
function TableView(p: DocViewProps) {
  if (!isReadOnlySystemTable(p.tab.name)) return <DatasheetView {...p} />;
  return <DatasheetView {...p} readOnly source={{ kind: 'sql' as const, sql: `SELECT * FROM [${p.tab.name}]` }} />;
}
registerDocumentView('table', 'run', TableView);
registerDocumentView('form', 'run', FormRunView);
registerDocumentView('query', 'run', QueryRunView);

export function UnavailableView() {
  const { t } = useTranslation();
  return <div className="doc-empty muted" data-testid="doc-unavailable">{t('doc.unavailable')}</div>;
}

/** What the tab, window, pop-up and dialog hosts show: the document, its display errors kept inside it (ErrorGuard). Design view is offered as the ribbon does. */
export function GuardedDocumentView(p: DocViewProps) {
  const design = (p.tab.kind === 'form' || p.tab.kind === 'report') && p.tab.mode !== 'design' && !!views?.has(`${p.tab.kind}:design`) && !runModeNow();
  return <DocGuard tab={p.tab} dispatch={p.dispatch} design={design}><DocumentView {...p} /></DocGuard>;
}

export function DocumentView(p: DocViewProps) {
  const mode: ViewMode = p.tab.mode === 'datasheet' ? 'run' : p.tab.mode;
  const View = views?.get(`${p.tab.kind}:${mode}`) ?? UnavailableView;
  const Design = p.tab.kind === 'query' || p.tab.kind === 'form' || p.tab.kind === 'report' ? views?.get(`${p.tab.kind}:design`) : undefined;
  if (Design) { // a new or modified object runs as it stands, unsaved (Access): its design stays mounted behind the run view, which a close sends back to it
    const run = mode === 'run' || mode === 'state';
    const id = p.tab.id;
    const keep = !!p.tab.isNew || unsavedRunSql.has(id) || unsavedRunDoc.has(id); // the run view clears the tab's dirty flag: the stash tells
    const back: AppDispatch = (a) => (a.type === 'close' && a.id === id ? p.dispatch({ type: 'setMode', id, mode: 'design' }) : p.dispatch(a));
    const shown = p.active || !!p.drawn || !!p.tab.dialog || isPopup(p.tab); // a dialog form is shown by DialogHost even when another tab is active (a Python error opens its module)
    // inner sections hidden with their tab too: a background tab's design or run view is never a shown `.doc`
    return (
      <>
        {(!run || keep) && <section className="doc-body" hidden={run || !shown}><Design {...p} active={p.active && !run} /></section>}
        {run && <section className="doc-body" hidden={!shown}>{!keep ? <View {...p} /> : p.tab.kind === 'query' ? <QueryRunView {...p} dispatch={back} sql={unsavedRunSql.get(id)} /> : <View {...p} dispatch={back} />}</section>}
      </>
    );
  }
  return <View {...p} />;
}

registerDocumentView('report', 'run', ReportPreviewView);
registerDocumentView('report', 'state', ReportPreviewView);   // Mode État: the same component, its tab mode tells it to draw every page
