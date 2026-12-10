// Paramètres du graphique (onglet Données) : opérations pures sur la spécification, jamais sur le document.
// Chaque fonction renvoie une nouvelle ChartSpec ; le volet en tire un correctif de propriétés (specPatch).
import { CHART_MAX_AXIS, CHART_MAX_TOP, CHART_MAX_VALUES, chartFamily, chartStack, ignoresLegend, type Agg, type ChartSeries, type ChartSpec, type ChartType } from '../../shared/chart/spec';
import { findControl } from '../../shared/design/control-tree';
import type { ControlDef } from '../../shared/design/model';
import type { RecordSourceRef } from '../../shared/record-source';
import type { ToolState } from './Designer';
import type { DesignerState } from './designer-model';
import { sameName } from '../../shared/field-types';

export type SourceKind = 'tables' | 'queries' | 'both';


/** Cocher ajoute le champ à la suite (l'ordre de cochage est l'ordre des niveaux), décocher le retire ; au plus 8 champs. */
export function toggleAxis(spec: ChartSpec, field: string): ChartSpec {
  const has = spec.axis.some((f) => sameName(f, field));
  return { ...spec, axis: (has ? spec.axis.filter((f) => !sameName(f, field)) : [...spec.axis, field]).slice(0, CHART_MAX_AXIS) };
}

/** Le champ de légende ; '' = aucun. */
export const setLegend = (spec: ChartSpec, field: string): ChartSpec => ({ ...spec, legend: field });

/** Une valeur nouvellement cochée prend la somme (agrégat par défaut) ; au plus 16 valeurs. */
export function toggleValue(spec: ChartSpec, field: string): ChartSpec {
  const has = spec.values.some((v) => sameName(v.field, field));
  const values = (has ? spec.values.filter((v) => !sameName(v.field, field)) : [...spec.values, { field, agg: 'sum' as Agg }]).slice(0, CHART_MAX_VALUES);
  // Une série dont la Valeur disparaît est retirée (le document n'écrit pas de série orpheline).
  return { ...spec, values, ...(spec.series && { series: spec.series.filter((x) => values.some((v) => sameName(v.field, x.field))) }) };
}

export const setAgg = (spec: ChartSpec, field: string, agg: Agg): ChartSpec =>
  ({ ...spec, values: spec.values.map((v) => (sameName(v.field, field) ? { ...v, agg } : v)) });

/** Une autre source : les champs choisis ne valent plus rien, ils sont retirés (sinon la requête refuserait un champ inconnu). */
export const setSource = (spec: ChartSpec, source: RecordSourceRef | null): ChartSpec =>
  ({ ...spec, source, axis: [], dateGroup: 'none', legend: '', values: [], series: [] });

/** Order of the categories (charts-12); `none` = as the source gives them. */
export const setSort = (spec: ChartSpec, sort: NonNullable<ChartSpec['sort']>): ChartSpec => ({ ...spec, sort: sort === 'none' ? undefined : sort });

/** Only the first N categories (by total); anything but a whole number from 1 to the maximum means all. */
export const setTop = (spec: ChartSpec, top: number): ChartSpec => ({ ...spec, top: Number.isInteger(top) && top >= 1 ? Math.min(top, CHART_MAX_TOP) : undefined });

export const setDateGroup = (spec: ChartSpec, dateGroup: ChartSpec['dateGroup']): ChartSpec => ({ ...spec, dateGroup });

/** Les noms proposés par la liste déroulante : tables, requêtes, ou les deux (tables d'abord, sans doublon). */
export function listSources(kind: SourceKind, tables: string[], queries: string[]): string[] {
  if (kind === 'tables') return tables;
  if (kind === 'queries') return queries;
  return [...tables, ...queries.filter((q) => !tables.some((t) => sameName(t, q)))];
}

/** Change la mise en forme d'une série (liée à sa Valeur par le champ) ; une clé `undefined` du correctif l'efface, une série sans plus aucune
 *  option disparaît (le document n'écrit pas de série vide) ; les autres séries ne changent pas. */
export function setSeries(series: ChartSeries[], field: string, patch: Partial<ChartSeries>): ChartSeries[] {
  const at = series.findIndex((x) => sameName(x.field, field));
  const merged = Object.fromEntries(Object.entries({ ...(series[at] ?? { field }), ...patch, field: series[at]?.field ?? field }).filter(([, v]) => v !== undefined)) as unknown as ChartSeries;
  const keep = Object.keys(merged).length > 1;
  if (at < 0) return keep ? [...series, merged] : series;
  return keep ? series.map((x, i) => (i === at ? merged : x)) : series.filter((_, i) => i !== at);
}

/** Les propriétés plates du contrôle (ruling « Where the spec lives ») ; une clé `undefined` est retirée par l'édition. */
export const specToProps = (s: ChartSpec): Record<string, unknown> => ({
  ChartType: s.type, ChartSource: s.source ?? undefined, ChartAxis: s.axis, ChartDateGroup: s.dateGroup, ChartLegend: s.legend, ChartValues: s.values,
  ChartSeries: s.series?.length ? s.series : undefined, ChartSort: s.sort && s.sort !== 'none' ? s.sort : undefined, ChartTop: s.top ? s.top : undefined,
});

/** Seulement les propriétés qui changent entre deux spécifications (un document n'écrit pas les valeurs par défaut sans raison). */
export function specPatch(from: ChartSpec, to: ChartSpec): Record<string, unknown> {
  const a = specToProps(from);
  return Object.fromEntries(Object.entries(specToProps(to)).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(a[k])));
}

/** Choisir un type dans Insérer un graphique moderne arme l'outil Graphique : le contrôle dessiné prendra ce type. */
export const armedChartTool = (type: ChartType): ToolState => ({ kind: 'chart', locked: false, props: { ChartType: type } });

/** Le genre de source d'un graphique (radios du volet) : celui de sa source, « les deux » sans source propre. */
export const sourceKindOf = (s: ChartSpec): SourceKind => (s.source?.kind === 'table' ? 'tables' : s.source?.kind === 'query' ? 'queries' : 'both');

/** Le regroupement de dates ne concerne que le premier champ d'axe, s'il est une date. */
export const isDateField = (fields: { name: string; type: string }[], name: string | undefined): boolean =>
  !!name && fields.some((f) => sameName(f.name, name) && f.type === 'dateTime');

/** Le graphique sélectionné quand c'est le seul contrôle sélectionné. */
export function selectedChart(s: DesignerState): ControlDef | null {
  if (s.selection.kind !== 'controls' || s.selection.names.length !== 1) return null;
  const c = findControl(s.doc, s.selection.names[0]!)?.control;
  return c?.kind === 'chart' ? c : null;
}

export { typeHintKey } from '../../shared/chart/spec';   // la vue Formulaire (bundle Runtime) la lit aussi : elle vit dans shared

/** Ce que la mise en forme d'une série peut régler pour ce type (le reste est désactivé avec une astuce, jamais masqué). */
export function seriesFormatApplies(spec: ChartSpec): { fill: boolean; border: boolean; labels: boolean; trend: boolean; secondary: boolean } {
  const family = chartFamily(spec.type);
  const stacked = chartStack(spec.type) !== 'none';
  const legended = spec.legend !== '' && !ignoresLegend(spec.type);   // avec une légende, la mise en forme se règle pour l'ensemble des séries
  const off = { fill: false, border: false, labels: false, trend: false, secondary: false };
  switch (family) {
    case 'pie': case 'radar': case 'doughnut': case 'arc': case 'funnel': case 'wordCloud': return off;
    case 'scatter': case 'bubble': return { ...off, fill: !legended, border: !legended, labels: !legended };
    case 'boxWhisker': return { ...off, fill: true, border: true };
    case 'pareto': return { ...off, fill: true, border: true, labels: true };
    case 'waterfall': return { ...off, labels: true };
    default: return { fill: !legended, border: !legended, labels: !legended, trend: !legended && !stacked && family !== 'bar', secondary: !stacked && family !== 'bar' };
  }
}
