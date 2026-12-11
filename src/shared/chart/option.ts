// Option ECharts d'un graphique (F4) : histogramme, barres, courbe, zone, secteurs, radar, combiné. Une seule option sert l'écran (instance vivante)
// et l'impression (chartSvg) : aucune valeur aléatoire, animation coupée, jamais de `undefined`, textes échappés par ECharts
// (le titre passe uniquement par `title.text`).
import type { EChartsCoreOption } from 'echarts/core';
import type { SqlValue } from '../coerce';
import { isColorValue, type ColorValue } from '../design/colors';
import { boxStats } from './box';
import { cloudLayout } from './cloud';
import type { ChartPalette } from './palette';
import type { ChartColumn, ChartData } from './query';
import { clipText, fitCategoryLabels, numberText, percentText, textWidth, tickText, valueText, type TextCtx } from './labels';
import { CHART_MAX_TOP, CHART_SORTS, chartFamily, chartStack, singleSeries, typeHintKey, usesAxes, type ChartFamily, type ChartSpec, type ChartType } from './spec';
import { trendlineData } from './trend';

const TEXT = 10;
const TITLE = 14;

export type LegendPosition = 'top' | 'bottom' | 'left' | 'right';
export interface ChartFormat {
  hasTitle: boolean; title: string; hasLegend: boolean; legendPosition: LegendPosition; hasAxisTitles: boolean;
  /** Titres d'axes saisis ('' = automatique : champ d'axe et nom des séries) ; X = axe horizontal, Y = axe vertical. */
  axisTitleX: string; axisTitleY: string;
  /** Libellé d'une catégorie NULL : « (vide) » en fr, « (empty) » en en. */
  emptyLabel: string;
  /** Région et langue de l'utilisateur : nombres, dates et pourcentages s'écrivent comme dans sa feuille de données (charts-03). */
  text: TextCtx;
  /** Quadrillage de l'axe des valeurs (charts-12). */
  gridlines: boolean;
  /** Polices (nom du document, `(Body)` = celle du thème) de la légende et des axes (charts-12). */
  legendFont: string; axisXFont: string; axisFont: string;
  /** Nom des types de courbe de tendance, dans la langue de l'interface (absent : l'identifiant). */
  trendNames: Record<string, string>;
  // Captures 12 et 13 : fond, cadre, polices (couleur ColorValue résolue avec le thème par la palette), axes.
  backStyle: 'normal' | 'transparent'; backColor: ColorValue;
  borderStyle: BorderStyle; borderWidth: number; borderColor: ColorValue;
  legendColor: ColorValue; legendSize: number;
  titleFont: string; titleColor: ColorValue; titleSize: number;
  hasSubtitle: boolean; subtitle: string; subtitleColor: ColorValue; subtitleSize: number;
  /** Axe des abscisses (catégories) ; `axis*` : axe des valeurs. */
  axisXColor: ColorValue; axisXSize: number; axisColor: ColorValue; axisSize: number;
  axisRange: 'auto' | 'manual'; axisMin: number | null; axisMax: number | null; axisFormat: string; axisUnits: AxisUnits;
  /** Axe des valeurs secondaire (combiné) : titre, plage, format, unités, police ; ignoré sans axe secondaire. */
  axis2: { title: string; range: 'auto' | 'manual'; min: number | null; max: number | null; format: string; units: AxisUnits; color: ColorValue; size: number; font: string };
  /** F5 : trou de l'anneau et de l'arc (% du rayon), diamètre de la plus grande bulle (px), couleurs de la cascade. */
  holeSize: number; bubbleMax: number;
  waterfall: { increase: ColorValue; decrease: ColorValue; total: ColorValue; showTotal: boolean };
  /** Libellés localisés : barre du total (cascade) et courbe du cumul (Pareto). */
  total: string; cumulative: string; increase: string; decrease: string;
}

/** `hints` : les textes d'aide par clé i18n (`typeHintKey`, ou `chart.noData`), imprimés quand rien ne se trace malgré des lignes. */
export interface ChartLabels { title: string; empty: string; locale?: string; lang?: 'fr' | 'en'; fourDigitYear?: boolean; trends?: Record<string, string>; total?: string; cumulative?: string; increase?: string; decrease?: string; hints?: Record<string, string> }

const POSITIONS: readonly LegendPosition[] = ['top', 'bottom', 'left', 'right'];
export const BORDER_STYLES = ['transparent', 'solid', 'dashed', 'dotted'] as const;
export type BorderStyle = (typeof BORDER_STYLES)[number];
export const BACK_STYLES = ['normal', 'transparent'] as const;
export const AXIS_RANGES = ['auto', 'manual'] as const;
/** Unités d'affichage : le diviseur des étiquettes de l'axe des valeurs. */
export const AXIS_UNITS = { none: 1, hundreds: 100, thousands: 1e3, millions: 1e6, billions: 1e9 } as const;
export type AxisUnits = keyof typeof AXIS_UNITS;
export const FONT_SIZE = { min: 6, max: 72 } as const;
const isSize = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= FONT_SIZE.min && v <= FONT_SIZE.max;
const isHole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 20 && v <= 90;
const isBubble = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 10 && v <= 100;
const isWidth = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 6;

/** Pourquoi les props de mise en forme brutes d'un graphique sont refusées (CLI : plus strict que la lecture tolérante), ou null. */
export function chartFormatIssue(p: Record<string, unknown>): string | null {
  type Check = [string, (v: unknown) => boolean, string];
  const oneOf = (k: string, list: readonly unknown[]): Check => [k, (v) => list.includes(v), `must be one of ${list.join(', ')}`];
  const each = (ks: string[], ok: (v: unknown) => boolean, what: string): Check[] => ks.map((k) => [k, ok, what]);
  const checks: Check[] = [
    oneOf('ChartBackStyle', BACK_STYLES), oneOf('ChartBorderStyle', BORDER_STYLES), oneOf('LegendPosition', POSITIONS), oneOf('AxisRange', AXIS_RANGES), oneOf('AxisUnits', Object.keys(AXIS_UNITS)), oneOf('AxisSecRange', AXIS_RANGES), oneOf('AxisSecUnits', Object.keys(AXIS_UNITS)),
    oneOf('ChartSort', CHART_SORTS), ['ChartTop', (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= CHART_MAX_TOP, `must be a whole number from 0 to ${CHART_MAX_TOP}`],
    ['ChartBorderWidth', isWidth, 'must be a whole number from 0 to 6'],
    ...each(['LegendFontSize', 'TitleFontSize', 'SubtitleFontSize', 'AxisXFontSize', 'AxisFontSize', 'AxisSecFontSize'], isSize, `must be a whole number from ${FONT_SIZE.min} to ${FONT_SIZE.max}`),
    ...each(['ChartBackColor', 'ChartBorderColor', 'LegendFontColor', 'TitleFontColor', 'SubtitleFontColor', 'AxisXFontColor', 'AxisFontColor', 'AxisSecFontColor'], isColorValue, 'must be a color value (theme:... or #rrggbb)'),
    ['DoughnutHoleSize', isHole, 'must be a whole number from 20 to 90'], ['BubbleMaxSize', isBubble, 'must be a whole number from 10 to 100'],
    ...each(['WaterfallIncreaseColor', 'WaterfallDecreaseColor', 'WaterfallTotalColor'], isColorValue, 'must be a color value (theme:... or #rrggbb)'),
    ...each(['HasTitle', 'HasLegend', 'HasAxisTitles', 'HasSubtitle', 'WaterfallShowTotal', 'ChartGridlines'], (v) => typeof v === 'boolean', 'must be a boolean'),
    ...each(['ChartTitle', 'Subtitle', 'AxisTitleX', 'AxisTitleY', 'TitleFontName', 'LegendFontName', 'AxisXFontName', 'AxisFontName', 'AxisSecFontName', 'AxisFormat', 'AxisSecTitle', 'AxisSecFormat'], (v) => typeof v === 'string', 'must be a string'),
    ...each(['AxisMin', 'AxisMax', 'AxisSecMin', 'AxisSecMax'], (v) => typeof v === 'number' && Number.isFinite(v), 'must be a finite number'),
  ];
  for (const [k, ok, what] of checks) if (p[k] !== undefined && !ok(p[k])) return `${k} ${what}`;
  return null;
}

const col = (v: unknown, d: ColorValue): ColorValue => (isColorValue(v) ? v : d);
const fsize = (v: unknown, d: number): number => (isSize(v) ? v : d);
const units = (v: unknown): AxisUnits => (typeof v === 'string' && Object.hasOwn(AXIS_UNITS, v) ? (v as AxisUnits) : 'none');
const fontName = (v: unknown): string => (typeof v === 'string' && v !== '' ? v : '(Body)');
const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Le cadre du graphique (px, style CSS, couleur résolue), ou null quand la bordure est transparente : aucun trait. 0 = filet de 1 px. */
export function chartFrame(f: ChartFormat, pal: ChartPalette): { width: number; style: 'solid' | 'dashed' | 'dotted'; color: string } | null {
  return f.borderStyle === 'transparent' ? null : { width: Math.max(1, f.borderWidth), style: f.borderStyle, color: pal.custom(f.borderColor) };
}

/** Étiquette d'axe : motif simple (préfixe, `#,##0` ou `0.00`, suffixe) et unités ; un autre texte est ignoré. Jamais de HTML : ECharts échappe le texte. */
function axisFormatter(format: string, div: number): ((v: number) => string) | undefined {
  const m = /^([^0#,]*)([#,]*0(?:\.0+)?)([^0#,]*)$/.exec(format);
  if (!m) return div === 1 ? undefined : (v) => String(Math.round((v / div) * 1e9) / 1e9);
  const [, pre, spec, post] = m as unknown as [string, string, string, string];
  const decimals = spec.includes('.') ? spec.length - spec.indexOf('.') - 1 : 0;
  // en-US : l'impression est déterministe, indépendante de la langue de la machine
  const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: spec.includes(',') });
  return (v) => `${pre}${nf.format(v / div)}${post}`;
}

/** Mise en forme lue des props du contrôle ; lecture tolérante, valeurs par défaut d'Access. */
export function readChartFormat(props: Record<string, unknown>, labels: ChartLabels): ChartFormat {
  const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
  return {
    hasTitle: bool(props.HasTitle, true),
    title: typeof props.ChartTitle === 'string' ? props.ChartTitle : labels.title,
    hasLegend: bool(props.HasLegend, true),
    legendPosition: POSITIONS.find((p) => p === props.LegendPosition) ?? 'top',
    hasAxisTitles: bool(props.HasAxisTitles, true),
    axisTitleX: typeof props.AxisTitleX === 'string' ? props.AxisTitleX : '',
    axisTitleY: typeof props.AxisTitleY === 'string' ? props.AxisTitleY : '',
    emptyLabel: labels.empty, trendNames: labels.trends ?? {},
    text: { locale: labels.locale ?? 'en-US', lang: labels.lang ?? 'en', ...(labels.fourDigitYear ? { fourDigitYear: true } : {}) },
    gridlines: bool(props.ChartGridlines, true),
    legendFont: fontName(props.LegendFontName), axisXFont: fontName(props.AxisXFontName), axisFont: fontName(props.AxisFontName),
    backStyle: props.ChartBackStyle === 'normal' ? 'normal' : 'transparent', backColor: col(props.ChartBackColor, 'theme:surface'),
    borderStyle: BORDER_STYLES.find((s) => s === props.ChartBorderStyle) ?? 'transparent', borderWidth: isWidth(props.ChartBorderWidth) ? props.ChartBorderWidth : 0,
    borderColor: col(props.ChartBorderColor, 'theme:border'),
    legendColor: col(props.LegendFontColor, 'theme:text'), legendSize: fsize(props.LegendFontSize, TEXT),
    titleFont: typeof props.TitleFontName === 'string' && props.TitleFontName !== '' ? props.TitleFontName : '(Body)',
    titleColor: col(props.TitleFontColor, 'theme:text'), titleSize: fsize(props.TitleFontSize, TITLE),
    hasSubtitle: bool(props.HasSubtitle, false), subtitle: typeof props.Subtitle === 'string' ? props.Subtitle : '',
    subtitleColor: col(props.SubtitleFontColor, 'theme:text'), subtitleSize: fsize(props.SubtitleFontSize, TEXT),
    axisXColor: col(props.AxisXFontColor, 'theme:text'), axisXSize: fsize(props.AxisXFontSize, TEXT),
    axisColor: col(props.AxisFontColor, 'theme:text'), axisSize: fsize(props.AxisFontSize, TEXT),
    axisRange: props.AxisRange === 'manual' ? 'manual' : 'auto', axisMin: fin(props.AxisMin), axisMax: fin(props.AxisMax),
    axisFormat: typeof props.AxisFormat === 'string' ? props.AxisFormat : '',
    axisUnits: units(props.AxisUnits),
    axis2: { title: typeof props.AxisSecTitle === 'string' ? props.AxisSecTitle : '', range: props.AxisSecRange === 'manual' ? 'manual' : 'auto', min: fin(props.AxisSecMin), max: fin(props.AxisSecMax),
      format: typeof props.AxisSecFormat === 'string' ? props.AxisSecFormat : '', units: units(props.AxisSecUnits), color: col(props.AxisSecFontColor, 'theme:text'), size: fsize(props.AxisSecFontSize, TEXT), font: fontName(props.AxisSecFontName) },
    holeSize: isHole(props.DoughnutHoleSize) ? props.DoughnutHoleSize : 55, bubbleMax: isBubble(props.BubbleMaxSize) ? props.BubbleMaxSize : 40,
    waterfall: { increase: col(props.WaterfallIncreaseColor, 'theme:accent1'), decrease: col(props.WaterfallDecreaseColor, 'theme:accent2'),
      total: col(props.WaterfallTotalColor, 'theme:accent3'), showTotal: bool(props.WaterfallShowTotal, true) },
    total: labels.total ?? 'Total', cumulative: labels.cumulative ?? 'Cumulative %',
    increase: labels.increase ?? 'Increase', decrease: labels.decrease ?? 'Decrease',
  };
}

/** Données d'exemple de la vue Création : 3 catégories x 2 séries. */
export const SAMPLE_ROWS: ChartData = {
  columns: [{ role: 'category', field: 'Category', name: 'Category' }, { role: 'legend', field: 'Series', name: 'Series' }, { role: 'value', field: 'Value', name: 'SumOfValue' }],
  rows: [['A', 'Series 1', 4], ['A', 'Series 2', 2], ['B', 'Series 1', 6], ['B', 'Series 2', 5], ['C', 'Series 1', 3], ['C', 'Series 2', 7]],
  truncated: false,
};

const sc = (role: ChartColumn['role'], field: string): ChartColumn => ({ role, field, name: field });
const CATS = ['A', 'B', 'C', 'D', 'E'];
// Constantes écrites à la main (jamais aléatoires) : le même dessin à chaque appel, donc à l'impression comme à l'écran.
const SAMPLES: Partial<Record<ChartType, ChartData>> = {
  doughnut: { columns: [sc('category', 'Category'), sc('value', 'Value')], rows: CATS.map((c, i) => [c, [40, 25, 15, 12, 8][i]!]), truncated: false },
  // entonnoir : donné en désordre pour montrer le tri
  funnel: { columns: [sc('category', 'Category'), sc('value', 'Value')], rows: CATS.map((c, i) => [c, [15, 40, 8, 25, 12][i]!]), truncated: false },
  wordCloud: { columns: [sc('category', 'Word'), sc('value', 'Weight')], rows: ['Data', 'Table', 'Query', 'Form', 'Report', 'Chart', 'Field', 'Index'].map((c, i) => [c, [40, 28, 22, 18, 15, 11, 8, 5][i]!]), truncated: false },
  scatter: { columns: [sc('category', 'X'), sc('legend', 'Series'), sc('value', 'Y')],
    rows: [[1, 'Series 1', 3], [2, 'Series 1', 5], [3, 'Series 1', 4], [4, 'Series 1', 7], [5, 'Series 1', 6], [6, 'Series 1', 9],
      [1.5, 'Series 2', 8], [2.5, 'Series 2', 6], [3.5, 'Series 2', 7], [4.5, 'Series 2', 3], [5.5, 'Series 2', 4], [6.5, 'Series 2', 2]], truncated: false },
  // Pareto : donné en désordre pour montrer le tri
  pareto: { columns: [sc('category', 'Category'), sc('value', 'Value')], rows: CATS.map((c, i) => [c, [8, 40, 15, 25, 12][i]!]), truncated: false },
  waterfall: { columns: [sc('category', 'Category'), sc('value', 'Value')], rows: CATS.map((c, i) => [c, [60, -15, 25, -30, 10][i]!]), truncated: false },
  bubble: { columns: [sc('category', 'X'), sc('value', 'Y'), sc('value', 'Size')],
    rows: [[1, 3, 10], [2, 6, 25], [3, 4, 5], [4, 8, 40], [5, 5, 15], [6, 9, 30], [7, 3, 8], [8, 7, 20]], truncated: false },
  // 3 catégories x 12 observations, une valeur aberrante (60) dans la deuxième
  boxWhisker: { columns: [sc('category', 'Category'), sc('value', 'Value')], truncated: false,
    rows: [[12, 14, 15, 15, 16, 17, 18, 18, 19, 20, 21, 23], [20, 22, 23, 24, 24, 25, 26, 27, 27, 28, 29, 60], [8, 10, 11, 12, 13, 13, 14, 15, 16, 16, 17, 19]]
      .flatMap((vs, i) => vs.map((v) => [CATS[i]!, v])) },
};
SAMPLES.arc = SAMPLES.doughnut;

/** Pareto : part cumulée (%) de chaque valeur, arrondie à 2 décimales ; une valeur négative compte 0, un total nul donne des 0 (jamais NaN). */
export function cumulativeShares(values: number[]): number[] {
  const pos = values.map((v) => Math.max(0, v));
  const total = pos.reduce((t, v) => t + v, 0);
  let run = 0;
  return pos.map((v) => { run += v; return total === 0 ? 0 : Math.round((run / total) * 10000) / 100; });
}

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6 + 0;   // + 0 : jamais -0

/** Cascade : un pas par valeur (NULL = 0) avec le cumul avant (`start`) et après (`end`), puis, si demandé, la barre du total (0 jusqu'au cumul final). */
export function waterfallSteps(values: (number | null)[], showTotal: boolean): { start: number; end: number; kind: 'increase' | 'decrease' | 'total' }[] {
  let run = 0;
  const steps = values.map((v) => {
    const start = run;
    run = round6(run + (v ?? 0));
    return { start, end: run, kind: (v ?? 0) >= 0 ? ('increase' as const) : ('decrease' as const) };
  });
  return showTotal ? [...steps, { start: 0, end: run, kind: 'total' as const }] : steps;
}

/** Les données d'exemple de la vue Création pour un type : les types F4 gardent SAMPLE_ROWS. */
export const sampleFor = (type: ChartType): ChartData => SAMPLES[type] ?? SAMPLE_ROWS;

/** Every text the base supplies (names, values, units) is escaped before it goes into a tooltip's HTML. */
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Info-bulle de la vue vivante (jamais à l'impression) ; en 100 % elle montre la valeur réelle (`realShown`), pas la part. Part de l'option : ses formateurs (secteurs, entonnoir). */
export function chartTooltip(spec: ChartSpec, option: EChartsCoreOption): Record<string, unknown> {
  const f = chartFamily(spec.type);
  const own = (option as { tooltip?: Record<string, unknown> }).tooltip ?? {};
  if (!usesAxes(f) || f === 'scatter' || f === 'bubble' || f === 'boxWhisker' || f === 'waterfall') return { ...own, trigger: 'item' };
  if (chartStack(spec.type) !== 'percent') return { ...own, trigger: 'axis' };
  const series = (option as { series?: { realShown?: string[] }[] }).series ?? [];
  return { ...own, trigger: 'axis', formatter: (ps: { seriesIndex: number; dataIndex: number; seriesName: string; axisValueLabel?: string }[]) =>
    [esc(String(ps[0]?.axisValueLabel ?? '')), ...ps.map((p) => `${esc(p.seriesName)}: ${esc(series[p.seriesIndex]?.realShown?.[p.dataIndex] ?? '')}`)].join('<br/>') };
}

/** Noir ou blanc, le plus lisible sur `fill` (#rrggbb, contraste WCAG) ; autre notation de couleur : `fallback`. */
function onFill(fill: string, fallback: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(fill);
  if (!m) return fallback;
  const lin = [0, 2, 4].map((i) => { const c = parseInt(m[1]!.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const L = 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
  return (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? '#000000' : '#ffffff';
}

/** Un nombre fini ou null (NaN, texte non numérique, NULL) : un trou, jamais 0. */
function num(v: SqlValue | undefined): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Le plus petit nombre « rond » (un chiffre significatif) au moins égal à `x` : la forme des graduations que l'axe aura (54 donne 60). */
const niceCeil = (x: number): number => { if (!(x > 0)) return 0; const e = 10 ** Math.floor(Math.log10(x)); return Math.ceil(x / e) * e; };

/** Les familles qui mettent leurs catégories en tableau croisé (donc triables et limitables) ; les autres lisent des lignes brutes. */
const pivoted = (f: ChartFamily): boolean => !(f === 'scatter' || f === 'bubble' || f === 'boxWhisker');

/** La clé d'aide quand rien ne se trace : secteurs, anneau, arc, entonnoir et nuage de mots n'ont que des parts positives (charts-10). */
export function chartHintKey(spec: ChartSpec, data: ChartData | null): string {
  const f = chartFamily(spec.type);
  if (data && data.rows.length > 0 && (f === 'pie' || f === 'doughnut' || f === 'arc' || f === 'funnel' || f === 'wordCloud')) {
    const cat = data.columns.findIndex((c) => c.role === 'category'), val = data.columns.findIndex((c) => c.role === 'value');
    const sums = new Map<string, number>();
    for (const r of data.rows) { const v = val < 0 ? null : num(r[val]); if (v !== null) sums.set(cat < 0 ? '' : String(r[cat]), (sums.get(cat < 0 ? '' : String(r[cat])) ?? 0) + v); }
    if (sums.size > 0 && ![...sums.values()].some((v) => v > 0)) return 'chart.negativeOnly';
  }
  return typeHintKey(spec) ?? 'chart.noData';
}

export function chartOption(spec: ChartSpec, data: ChartData | null, fmt: ChartFormat, pal: ChartPalette,
  size: { width: number; height: number }): EChartsCoreOption { // la taille vient du rendu (conteneur ou svg.ts) ; 0 = inconnue : ECharts choisit seul les noms visibles
  const textStyle = { fontFamily: pal.fontFamily, color: pal.text, fontSize: TEXT };
  const base = { animation: false, color: pal.series, textStyle, ...(fmt.backStyle === 'normal' ? { backgroundColor: pal.custom(fmt.backColor) } : {}) };
  const valueCols = data ? data.columns.flatMap((c, i) => (c.role === 'value' ? [{ c, i }] : [])) : [];
  if (!data || data.rows.length === 0 || valueCols.length === 0) return { ...base, xAxis: { show: false }, yAxis: { show: false }, series: [] };

  const family = chartFamily(spec.type);
  const stack = chartStack(spec.type);
  const catIdx = data.columns.findIndex((c) => c.role === 'category');
  const legIdx = data.columns.findIndex((c) => c.role === 'legend');
  const tc = fmt.text;
  // Un nom de catégorie ou de série : la clé (texte stocké, « (vide) » pour NULL) et ce qu'on en écrit (une date s'écrit comme son champ la met en forme).
  const shownOf = new Map<string, string>();
  const label = (v: SqlValue | undefined, c?: ChartColumn): string => {
    const k = v === null || v === undefined || v === '' ? fmt.emptyLabel : String(v);
    if (!shownOf.has(k)) shownOf.set(k, c?.fmt?.type === 'dateTime' && k !== fmt.emptyLabel ? valueText(v, c.fmt, tc) || k : k);
    return k;
  };
  const show = (k: string): string => { const base = raw ? k.slice(k.indexOf('\u0000') + 1) : k; return shownOf.get(base) ?? base; };

  const raw = pivoted(family) && spec.values.length > 0 && spec.values.every((v) => v.agg === 'none');
  // Pivot : catégories et séries dans l'ordre de première apparition ; un trou reste null.
  let cats: string[] = [];
  const names: string[] = [];
  const catIx = new Map<string, number>();
  const nameIx = new Map<string, number>();
  let cells = new Map<string, number | null>();
  const key = (s: number, c: number): string => `${s}:${c}`;
  data.rows.forEach((r, n) => {
    // None as the aggregate: every record is drawn (a repeated category is not added to or overwritten by the next)
    const cat = catIdx < 0 ? String(n + 1) : raw ? `${n}\u0000${label(r[catIdx], data.columns[catIdx])}` : label(r[catIdx], data.columns[catIdx]);
    let c = catIx.get(cat);
    if (c === undefined) { c = cats.push(cat) - 1; catIx.set(cat, c); }
    // Avec une légende, seule la première valeur est tracée.
    (legIdx >= 0 ? valueCols.slice(0, 1) : valueCols).forEach(({ c: col, i }) => {
      // Secteurs : la légende est ignorée, une seule série.
      const sName = singleSeries(family) ? col.name : legIdx >= 0 ? label(r[legIdx], data.columns[legIdx]) : col.name;
      let s = nameIx.get(sName);
      if (s === undefined) { s = names.push(sName) - 1; nameIx.set(sName, s); }
      const v = num(r[i]);
      const old = cells.get(key(s, c));
      // Secteurs : plusieurs lignes d'une même catégorie (légende ignorée) s'additionnent.
      cells.set(key(s, c), singleSeries(family) && old != null ? old + (v ?? 0) : v);
    });
  });

  // Tri et « N premiers » (charts-12) : sur le total de chaque catégorie, ou sur son nom ; sans effet sur une cascade (le cumul dépend de l'ordre) ni sur des lignes brutes.
  const sortKind = spec.sort ?? 'none', topN = spec.top ?? 0;
  if ((sortKind !== 'none' || topN > 0) && pivoted(family) && family !== 'waterfall') {
    const total = cats.map((_, c) => names.reduce((t, _n, s) => t + (cells.get(key(s, c)) ?? 0), 0));
    let coll: Intl.Collator | undefined;
    try { coll = new Intl.Collator(tc.locale, { numeric: true, sensitivity: 'base' }); } catch { coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }); }
    const byValue = (a: number, b: number): number => total[b]! - total[a]! || a - b;
    let idx = cats.map((_, i) => i);
    if (topN > 0 && topN < idx.length) idx = idx.sort(byValue).slice(0, topN).sort((a, b) => a - b);   // les N plus grandes, dans leur ordre
    if (sortKind === 'valueDesc') idx.sort(byValue);
    else if (sortKind === 'valueAsc') idx.sort((a, b) => total[a]! - total[b]! || a - b);
    else if (sortKind === 'nameAsc') idx.sort((a, b) => coll.compare(show(cats[a]!), show(cats[b]!)) || a - b);
    else if (sortKind === 'nameDesc') idx.sort((a, b) => coll.compare(show(cats[b]!), show(cats[a]!)) || a - b);
    const moved = new Map<string, number | null>();
    idx.forEach((from, to) => names.forEach((_n, s) => moved.set(key(s, to), cells.get(key(s, from)) ?? null)));
    cats = idx.map((i) => cats[i]!);
    cells = moved;
  }

  // A small chart keeps its drawing: below 150 px the title goes, below 120 the legend, below 100 the axis titles.
  const sized = size.width > 0 && size.height > 0;
  const titleOn = fmt.hasTitle && fmt.title !== '' && !(sized && size.height < 150);
  const subOn = fmt.hasSubtitle && fmt.subtitle !== '' && !(sized && size.height < 150);
  const titleH = (titleOn ? fmt.titleSize + 8 : 0) + (subOn ? fmt.subtitleSize + 6 : 0);   // hauteur réservée au titre et au sous-titre (14 pt : 22)
  const font = (name: string, f: { fontSize: number; color: string }) => ({ ...f, fontFamily: pal.font(name) });
  const axisX = font(fmt.axisXFont, { fontSize: fmt.axisXSize, color: pal.custom(fmt.axisXColor) });
  const axisY = font(fmt.axisFont, { fontSize: fmt.axisSize, color: pal.custom(fmt.axisColor) });
  const pos = fmt.hasLegend && !(sized && size.height < 120) ? fmt.legendPosition : null;
  const horizontal = family === 'bar';
  const axisTitles = fmt.hasAxisTitles && usesAxes(family) && !(sized && (size.height < 110 || size.width < 160));
  // La mise en forme de la série vient de la Valeur qu'elle trace (avec une légende, la première) ; le type de série ne compte que pour le combiné.
  const combo = family === 'combo';
  // Avec une légende, une seule Valeur se répartit sur toutes les séries : ni couleur, ni bordure, ni étiquettes, ni tendance par série (le volet les désactive).
  const cfgFor = (f: string | undefined) => (spec.series ?? []).find((x) => x.field.toLowerCase() === f);
  const cfgOf = (s: number) => cfgFor(legIdx >= 0 ? undefined : valueCols[s]?.c.field.toLowerCase());
  // Exception : le type et l'axe de la première Valeur valent pour toutes les séries de la légende (le combiné garde sa courbe et son axe secondaire).
  const shapeOf = (s: number) => (legIdx >= 0 ? cfgFor(valueCols[0]!.c.field.toLowerCase()) : cfgOf(s));
  // Axe secondaire : ni en barres (l'axe des valeurs est l'horizontal), ni empilé (un cumul sur deux échelles n'a pas de sens).
  const secondary = names.map((_, s) => !horizontal && stack === 'none' && shapeOf(s)?.secondary === true);
  const hasSecondary = secondary.some(Boolean);
  const shown = (s: number): string => (legIdx < 0 ? cfgOf(s)?.name : undefined) ?? show(names[s]!);
  // Les valeurs s'écrivent comme la propriété (axe des valeurs) ou le champ les met en forme, dans la région de l'utilisateur (charts-03).
  const colOf = (s: number): ChartColumn => (legIdx >= 0 ? valueCols[0]!.c : (valueCols[s] ?? valueCols[0]!).c);
  const formatOf = (s: number): string => (secondary[s] ? fmt.axis2.format : fmt.axisFormat);
  const vtext = (s: number, v: number | null | undefined): string => (v == null ? '' : numberText(v, formatOf(s), colOf(s).fmt, tc));
  const catTitle = axisTitles && catIdx >= 0 ? data.columns[catIdx]!.field : '';
  const valTitle = axisTitles ? (legIdx >= 0 || family === 'scatter' || family === 'bubble' || singleSeries(family) ? valueCols[0]!.c.name : valueCols.flatMap(({ c }, s) => (secondary[s] ? [] : [shown(s) === names[s] ? c.name : shown(s)])).join(', ')) : '';
  const secTitle0 = family === 'pareto' ? (axisTitles ? (fmt.axis2.title !== '' ? fmt.axis2.title : fmt.cumulative) : '') : axisTitles && hasSecondary && fmt.axis2.title !== '' ? fmt.axis2.title : axisTitles && hasSecondary && legIdx < 0 ? names.flatMap((_, s) => (secondary[s] ? [shown(s)] : [])).join(', ') : '';
  // an axis title is shortened to its axis (never cut by the edge)
  const fitTitle = (t: string, len: number, px: number): string => (sized && t !== '' ? clipText(t, Math.max(30, len), px) : t);
  const secTitle = sized && secTitle0 !== '' ? clipText(secTitle0, Math.max(30, size.height - titleH - 60), fmt.axis2.size) : secTitle0;
  const bottomTitle = fitTitle(axisTitles && fmt.axisTitleX !== '' ? fmt.axisTitleX : horizontal ? valTitle : catTitle, Math.max(30, size.width - 100), fmt.axisXSize);
  const leftTitle = fitTitle(axisTitles && fmt.axisTitleY !== '' ? fmt.axisTitleY : horizontal ? catTitle : valTitle, size.height - titleH - 60, fmt.axisSize);

  // La légende : sa place se mesure sur ses noms (des lignes de plus quand ils ne tiennent pas, jamais l'un sur l'autre), puis les marges du dessin.
  const vertical = pos === 'left' || pos === 'right';
  const legendLine = Math.ceil(fmt.legendSize * 1.25) + 6;
  const legendPlace = (legendNames: string[]): { h: number; w: number } => {
    if (!pos || legendNames.length === 0) return { h: 24, w: 90 };
    const item = (s: string) => textWidth(s, fmt.legendSize) + 56;
    if (vertical) return { h: 24, w: Math.min(Math.max(...legendNames.map(item)), sized ? size.width * 0.4 : 180) };
    const room = (sized ? size.width : 400) * 0.92;
    let rows = 1, used = 0;
    for (const s of legendNames) { const w = item(s); if (used > 0 && used + w > room) { rows++; used = 0; } used += w; }
    return { h: rows * legendLine + 4, w: 90 };
  };
  // a legend that would take more than a third of the height gives way (its names stay in the tooltip)
  const legendShown = (lp: { h: number }): boolean => !!pos && (vertical || !sized || lp.h <= size.height * 0.34);
  const boxFor = (legendNames: string[], leftSize: number, bottomSize: number) => {
    const lp = legendPlace(legendNames);
    const lg = legendShown(lp);
    return {
      top: 8 + titleH + (pos === 'top' && lg ? lp.h : 0),
      bottom: 8 + (pos === 'bottom' && lg ? lp.h : 0) + (bottomTitle !== '' ? bottomSize + 10 : 0),
      left: 8 + (pos === 'left' && lg ? lp.w : 0) + (leftTitle !== '' ? leftSize + 22 : 0),   // 12 px of slack: the graduations' width is an estimate
      right: 12 + (pos === 'right' && lg ? lp.w : 0) + (secTitle !== '' ? fmt.axis2.size + 10 : 0),
      lp,
    };
  };
  const legendOf = (legendNames: string[], lp: { h: number; w: number }, extra: Record<string, unknown> = {}) => pos && legendShown(lp)
    ? { legend: { show: true, [pos]: pos === 'top' && titleH > 0 ? 6 + titleH : 4, orient: vertical ? 'vertical' : 'horizontal', ...(vertical ? { top: 'middle', type: 'scroll' } : { left: 'center', ...(sized ? { width: size.width * 0.92 } : {}) }),
      itemGap: 22, textStyle: { ...font(fmt.legendFont, { fontSize: fmt.legendSize, color: pal.custom(fmt.legendColor) }), ...(sized ? { width: Math.max(30, (vertical ? lp.w : size.width * 0.92) - 52), overflow: 'truncate' } : {}) }, data: legendNames, ...extra } }
    : {};
  const title = titleOn || subOn ? { title: { text: titleOn ? fmt.title : '', ...(subOn ? { subtext: fmt.subtitle, subtextStyle: { fontSize: fmt.subtitleSize, color: pal.custom(fmt.subtitleColor), fontFamily: pal.fontFamily } } : {}),
    left: 'center', top: 4, textStyle: { fontSize: fmt.titleSize, color: pal.custom(fmt.titleColor), fontFamily: pal.font(fmt.titleFont) } } } : {};
  const tipFmt = (s: number) => (v: unknown): string => (typeof v === 'number' ? vtext(s, v) : v == null ? '' : String(v));
  const empty = { ...base, xAxis: { show: false }, yAxis: { show: false }, series: [] };

  if (family === 'pie' || family === 'doughnut' || family === 'arc') {
    // Une part négative ne se dessine pas ; sans part positive, l'aide explique pourquoi (chartHintKey).
    const slices = cats.flatMap((name, c) => { const v = cells.get(key(0, c)); return v == null || v < 0 ? [] : [{ name: show(name), value: v }]; });
    if (!slices.some((d) => d.value > 0)) return empty;
    const legendNames = slices.map((d) => d.name);
    const b = boxFor(legendNames, 0, 0);
    // Étiquettes dehors, reliées par un trait, avec leur pourcentage (jamais tronquées) ; le dessin se réduit pour leur laisser la place.
    // Anneau : trou = holeSize % du rayon externe. Arc : demi-anneau de 9 h à 3 h par le haut, centre bas, jamais de texte au centre.
    // Mesuré en pixels quand la taille est connue : le plus grand rayon qui laisse la place des étiquettes (leur plus long texte) et du titre.
    const rw = size.width - b.left - b.right, rh = size.height - b.top - b.bottom;
    // a long name is shortened (whole in the tooltip), the percent is always written
    const cap = Math.max(80, Math.min(rw * 0.26, 150));
    const pcMax = percentText(100, tc);
    const fullW = Math.min(cap, Math.max(...slices.map((d) => textWidth(`${d.name}: ${pcMax}`, TEXT)))) + 30;
    const pxOf = (lw: number): number => Math.floor(family === 'arc' ? Math.min(rw / 2 - lw, rh * 0.78 - 22) : Math.min(rw / 2 - lw - 6, rh / 2 - 30));
    // when the names leave the ring too small, only the percents stand beside it (the legend and the tooltip keep the names)
    const cramped = sized && pxOf(fullW) < 0.3 * Math.min(rw, rh);
    const labelW = cramped ? textWidth(pcMax, TEXT) + 22 : fullW;
    const pieText = (p: { name: string; percent: number }): string => { const pc = percentText(p.percent, tc); if (cramped) return p.percent < 7 ? '' : pc; return `${sized ? clipText(p.name, Math.max(24, cap - textWidth(`: ${pc}`, TEXT)), TEXT) : p.name}: ${pc}`; };
    // no room even for the percents beside the ring: they sit on the slices
    const inside = cramped;
    const px = sized ? (inside ? Math.max(24, Math.floor(0.92 * (family === 'arc' ? Math.min(rw / 2, rh * 0.8) : Math.min(rw / 2, rh / 2)))) : Math.max(24, pxOf(labelW))) : 0;
    const outer = (k: number): string | number => (sized ? px : `${k}%`);
    const inner = (): string | number => (sized ? Math.round((px * fmt.holeSize) / 100) : `${Math.round(fmt.holeSize * (family === 'arc' ? 72 : 58)) / 100}%`);
    const shape = family === 'pie' ? { radius: outer(58) }
      : family === 'doughnut' ? { radius: [inner(), outer(58)] }
        : { radius: [inner(), outer(72)], startAngle: 180, endAngle: 0, clockwise: true, center: ['50%', '82%'] };
    const text = { fontSize: TEXT, color: pal.text, fontFamily: pal.fontFamily };
    return { ...base, ...title, ...legendOf(legendNames, b.lp), tooltip: { trigger: 'item', formatter: (p: { name: string; value: number; percent: number }) => `${esc(p.name)}: ${esc(vtext(0, p.value))} (${esc(percentText(p.percent, tc))})` },
      series: [{ type: 'pie', name: valueCols[0]!.c.name, ...shape, top: b.top, bottom: b.bottom, left: b.left, right: b.right, avoidLabelOverlap: true,
        label: { show: true, position: inside ? 'inside' : 'outside', overflow: 'none', formatter: pieText, ...text },
        labelLine: { show: true, length: cramped ? 5 : 10, length2: cramped ? 3 : 8 }, labelLayout: { hideOverlap: cramped, moveOverlap: 'shiftY' },
        data: slices.map((d, i) => (inside ? { ...d, label: { color: onFill(pal.series[i % pal.series.length]!, pal.text) } } : d)) }] };
  }

  if (family === 'funnel') {
    // Étapes triées par valeur décroissante puis libellé croissant (points de code, jamais la collation) ; NULL, NaN et négatives écartées.
    const stages = cats.flatMap((name, c) => { const v = cells.get(key(0, c)); return v == null || v < 0 ? [] : [{ name: show(name), value: v }]; })
      .sort((a, b) => b.value - a.value || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    if (stages.length === 0 || !stages.some((d) => d.value > 0)) return empty;
    const legendNames = stages.map((d) => d.name);
    const b = boxFor(legendNames, 0, 0);
    // thin stages: a label on one in k, so that none is written over another
    const labelEvery = sized ? Math.max(1, Math.ceil(15 / ((size.height - b.top - b.bottom - 8) / stages.length))) : 1;
    // ECharts 6 ne contraste pas l'étiquette intérieure avec la couleur de la part (texte du thème sur accent : illisible en sombre) :
    // couleur de part explicite et étiquette noire ou blanche, selon le meilleur contraste.
    return { ...base, ...title, ...legendOf(legendNames, b.lp), tooltip: { trigger: 'item', formatter: (p: { name: string; value: number }) => `${esc(p.name)}: ${esc(vtext(0, p.value))}` },
      series: [{ type: 'funnel', name: valueCols[0]!.c.name, sort: 'none', gap: 2, minSize: '8%', labelLayout: { hideOverlap: true }, top: b.top, bottom: b.bottom + (sized ? 8 : 0), left: b.left, right: b.right,
        label: { position: 'inside', formatter: (p: { name: string; value: number; dataIndex: number }) => { if (p.dataIndex % labelEvery !== 0) return ''; const v = vtext(0, p.value); return sized ? `${clipText(p.name, Math.max(20, (size.width - b.left - b.right) * 0.45 - textWidth(`: ${v}`, TEXT)), TEXT)}: ${v}` : `${p.name}: ${v}`; }, fontSize: TEXT, fontFamily: pal.fontFamily },
        data: stages.map((d, i) => { const fill = pal.series[i % pal.series.length]!; return { ...d, itemStyle: { color: fill }, label: { color: onFill(fill, pal.text) } }; }) }] };
  }

  if (family === 'wordCloud') {
    // Mots = catégories, taille = première Valeur (lignes d'un même mot additionnées) ; la légende est ignorée. La disposition se calcule
    // au rendu, dans la taille réelle du graphique (la vue vivante est redimensionnée) ; sans mot de poids positif, l'aide du type s'affiche.
    const words = cats.flatMap((name, c) => { const v = cells.get(key(0, c)); return v == null || v <= 0 ? [] : [{ name: show(name), value: v }]; });
    if (words.length === 0) return empty;
    const box = boxFor([], 0, 0);
    let cache: { w: number; h: number; placed: ReturnType<typeof cloudLayout> } | null = null;
    return { ...base, ...title, tooltip: { trigger: 'item', formatter: (p: { name: string; value: number }) => `${esc(p.name)}: ${esc(vtext(0, p.value))}` },
      series: [{ type: 'custom', name: valueCols[0]!.c.name, coordinateSystem: 'none', data: words.map((d) => ({ name: d.name, value: d.value })),
        renderItem: (params: { dataIndex: number }, api: { getWidth(): number; getHeight(): number }) => {
          const w = api.getWidth() - box.left - box.right, h = api.getHeight() - box.top - box.bottom;
          if (!cache || cache.w !== w || cache.h !== h) cache = { w, h, placed: cloudLayout(words, w, h) };
          const p = cache.placed.find((q) => q.name === words[params.dataIndex]!.name);
          return p ? { type: 'text', x: box.left + p.x, y: box.top + p.y,
            style: { text: p.name, fontSize: p.size, fontWeight: 'bold', fontFamily: pal.fontFamily, fill: pal.series[params.dataIndex % pal.series.length]!, align: 'center', verticalAlign: 'middle' } } : null;
        } }] };
  }

  if (family === 'radar') {
    if (cats.length === 0) return { ...base, series: [] };   // rien à tracer : un radar sans indicateur ferait échouer ECharts
    const lines = names.map((name, s) => ({ name: show(name), value: cats.map((_, c) => cells.get(key(s, c)) ?? 0) }));
    const all = lines.flatMap((l) => l.value);
    const max = Math.ceil(Math.max(0, ...all)) || 1; // indicateurs à la même échelle ; jamais 0
    const min = Math.floor(Math.min(0, ...all));    // 0, ou le plus petit entier sous la plus petite valeur négative
    const color = (i: number) => pal.series[i % pal.series.length]!;
    const legendNames = lines.map((l) => l.name);
    const box = boxFor(legendNames, 0, 0);
    return { ...base, ...title, ...legendOf(legendNames, box.lp), tooltip: { trigger: 'item' },
      radar: { indicator: cats.map((name) => ({ name: show(name), max, min })), ...(sized ? { center: [box.left + (size.width - box.left - box.right) / 2, box.top + (size.height - box.top - box.bottom) / 2], radius: Math.max(16, Math.min((size.width - box.left - box.right) / 2 - Math.max(...cats.map((n) => textWidth(show(n), TEXT))) - 8, (size.height - box.top - box.bottom) / 2 - TEXT * 2.4)) }
        : { center: ['50%', `${Math.round(50 + (box.top - box.bottom) / 8)}%`], radius: '60%' }),
        axisName: { color: pal.text, fontSize: TEXT, ...(sized ? { formatter: (v: string) => clipText(v, Math.max(24, size.width / 2 - 34), TEXT) } : {}) }, axisLine: { lineStyle: { color: pal.grid } }, splitLine: { show: fmt.gridlines, lineStyle: { color: pal.grid } }, splitArea: { show: false } },
      series: [{ type: 'radar', ...(spec.type === 'radarFilled' ? { areaStyle: { opacity: 0.3 } } : {}),
        data: lines.map((l, i) => ({ ...l, itemStyle: { color: color(i) }, lineStyle: { color: color(i) } })) }] };
  }

  // Les axes. L'étendue des valeurs d'un axe donne la largeur de ses graduations (donc la place de son titre) : jamais l'un sur l'autre (charts-08).
  const anyNegative = stack === 'percent' && [...cells.values()].some((v) => v != null && v < 0);
  const a2 = fmt.axis2;
  const sizeOfAxis = (primary: boolean, xAxis: boolean): number => (xAxis ? fmt.axisXSize : primary ? fmt.axisSize : a2.size);
  let lastRange = 0;   // the range of the extent measured last: the value axis built next spaces its graduations by it
  const tickWidth = (extent: [number, number], primary: boolean, xAxis: boolean, colFormat: string | undefined): number => {
    lastRange = extent[1] - extent[0];
    const ax = xAxis ? { format: '', units: 'none' as const } : primary ? { format: fmt.axisFormat, units: fmt.axisUnits } : { format: a2.format, units: a2.units };
    if (stack === 'percent' && !xAxis) return textWidth(anyNegative ? '-100%' : '100%', sizeOfAxis(primary, xAxis)) + 4;
    const f = ax.format || colFormat || '';
    const strs = [extent[0], extent[1], (extent[0] + extent[1]) / 2].map((v) => tickText(v, AXIS_UNITS[ax.units], f, tc));
    return Math.max(...strs.map((s) => textWidth(s, sizeOfAxis(primary, xAxis)))) + 4;
  };
  // [min, max] arrondi de ce que les séries `idx` dessinent (empilées : les cumuls)
  const extentOf = (idx: number[], primary: boolean): [number, number] => {
    let hi = 0, lo = 0;
    if (stack === 'stack') {
      cats.forEach((_, c) => { let p = 0, n = 0; for (const s of idx) { const v = cells.get(key(s, c)) ?? 0; if (v >= 0) p += v; else n += v; } hi = Math.max(hi, p); lo = Math.min(lo, n); });
    } else for (const s of idx) cats.forEach((_, c) => { const v = cells.get(key(s, c)); if (v != null) { hi = Math.max(hi, v); lo = Math.min(lo, v); } });
    const ax = primary ? { range: fmt.axisRange, min: fmt.axisMin, max: fmt.axisMax } : { range: a2.range, min: a2.min, max: a2.max };
    if (ax.range === 'manual') { if (ax.max !== null) hi = ax.max; if (ax.min !== null) lo = ax.min; }
    return [-niceCeil(-lo), niceCeil(hi)];
  };
  const allIdx = names.map((_, s) => s);
  const primaryIdx = allIdx.filter((s) => !secondary[s]);
  const primaryCol = colOf(primaryIdx[0] ?? 0).fmt?.format;
  const lineH = (px: number): number => Math.ceil(px * 1.25);

  // Plage manuelle, format et unités, par axe des valeurs (en 100 % l'axe est fixe) ; un bord illisible est ignoré, un intervalle vide aussi.
  const value = (name: string, gap: number, primary = true, xAxis = false, colFormat?: string, hw?: number, rng?: number) => {
    // Axe X d'un nuage de points : automatique (ni plage, ni format, ni unités), police des abscisses.
    const ax = xAxis ? { range: 'auto' as const, min: null, max: null, format: '', units: 'none' as const, font: axisX } : primary ? { range: fmt.axisRange, min: fmt.axisMin, max: fmt.axisMax, format: fmt.axisFormat, units: fmt.axisUnits, font: axisY }
      : { range: a2.range, min: a2.min, max: a2.max, format: a2.format, units: a2.units, font: font(a2.font, { fontSize: a2.size, color: pal.custom(a2.color) }) };
    const manual = ax.range === 'manual' && stack !== 'percent' && !(ax.min !== null && ax.max !== null && ax.min >= ax.max);
    const f = ax.format || colFormat || '';
    const formatter = stack === 'percent' && !xAxis ? undefined : (v: number) => tickText(v, AXIS_UNITS[ax.units], f, tc);
    // a short chart gets fewer graduations: never one over the other
    // (a horizontal axis: as many as its labels leave room for)
    const ticks = !sized ? {} : hw !== undefined ? { splitNumber: Math.max(2, Math.min(5, Math.floor((size.width - 70) / (hw * 1.9)))) }
      : !xAxis && !horizontal ? (() => {
        // as many graduations as the height leaves room for, at a round step (never two labels over each other)
        const n = Math.max(1, Math.min(5, Math.floor((size.height - titleH - 90) / (lineH(ax.font.fontSize) * 1.9)))), range = rng ?? lastRange;
        const raw = range / n, e = raw > 0 ? 10 ** Math.floor(Math.log10(raw)) : 1, step = [1, 2, 2.5, 5, 10].map((m) => m * e).find((v) => v >= raw * 0.999) ?? raw;
        return { splitNumber: n, ...(range > 0 && stack !== 'percent' ? { minInterval: step } : {}) };
      })() : {};
    return { type: 'value' as const, ...ticks, ...(stack === 'percent' && !xAxis ? { min: anyNegative ? -100 : 0, max: 100, interval: anyNegative || (sized && size.height < 200) ? 50 : 25 } : {}),
      ...(manual ? { ...(ax.min !== null ? { min: ax.min } : {}), ...(ax.max !== null ? { max: ax.max } : {}) } : {}),
      axisLabel: { ...ax.font, ...(formatter ? { formatter } : {}) }, splitLine: { show: fmt.gridlines, lineStyle: { color: pal.grid } },
      ...(name !== '' ? { name, nameLocation: 'middle' as const, nameGap: gap, nameTextStyle: ax.font } : {}) };
  };
  // Les noms de catégories : tous, en les tournant ou en les passant à la ligne quand ils tiennent ; sinon un sur k, régulièrement, les autres dans l'info-bulle.
  const category = (name: string, labels: string[], o: { vertical: boolean; room: number; across: number; gap: (depth: number) => number }) => {
    const fit = sized ? fitCategoryLabels(labels, { size: fmt.axisXSize, room: o.room, across: o.across, vertical: o.vertical }) : null;
    return { axis: { type: 'category' as const, data: labels, axisLine: { onZero: false, lineStyle: { color: pal.grid } },
      axisLabel: { ...axisX, ...(fit ? { interval: fit.interval, rotate: -fit.rotate, ...(fit.rotate ? { align: 'left', verticalAlign: 'middle' } : {}), lineHeight: Math.ceil(fmt.axisXSize * 1.3), hideOverlap: false, ...(fit.texts !== labels ? { formatter: (_v: string, i: number) => fit.texts[i] ?? '' } : {}) } : {}) },
      ...(name !== '' ? { name, nameLocation: 'middle' as const, nameGap: o.gap(fit?.depth ?? lineH(fmt.axisXSize)), nameTextStyle: axisX } : {}) }, depth: fit?.depth ?? 0 };
  };
  // La place des noms sous l'axe des abscisses (histogrammes, courbes) : la largeur du dessin moins les graduations, la hauteur moins les marges.
  const underAxis = (labels: string[], box: { top: number; bottom: number; left: number; right: number }, tickW: number) =>
    ({ vertical: false, room: size.width - box.left - box.right - tickW - 12, across: Math.max(20, size.height - box.top - box.bottom), gap: (d: number) => 8 + d + 4 });

  if (family === 'scatter' || family === 'bubble') {
    const none = empty;
    if (catIdx < 0) return none;
    const sizeIdx = family === 'bubble' && valueCols[1] ? valueCols[1].i : -1;
    const groups = new Map<string, { x: number; y: number; size: number | null }[]>();
    for (const r of data.rows) {
      const x = num(r[catIdx]);
      const y = num(r[valueCols[0]!.i]);
      if (x === null || y === null) continue;   // un X texte ou NULL, un Y illisible : le point est écarté
      const size = sizeIdx < 0 ? null : num(r[sizeIdx]);
      if (size !== null && size < 0) continue;
      const name = legIdx >= 0 ? label(r[legIdx], data.columns[legIdx]) : valueCols[0]!.c.name;
      let g = groups.get(name);
      if (!g) groups.set(name, g = []);
      g.push({ x, y, size });
    }
    // Bulles : diamètre proportionnel à la racine de la taille (aire), échelle commune à toutes les séries ; taille absente ou nulle (ou
    // une seule Valeur) : diamètre moyen, toutes les bulles égales.
    const bubbleCap = sized ? Math.max(8, Math.min(fmt.bubbleMax, Math.floor(Math.min(size.width, size.height) * 0.25))) : fmt.bubbleMax;   // a small chart gets small bubbles
    const maxSize = Math.max(0, ...[...groups.values()].flatMap((g) => g.map((p) => p.size ?? 0)));
    const dia = (size: number | null): number => (size && maxSize > 0 ? Math.round((4 + (bubbleCap - 4) * Math.sqrt(size / maxSize)) * 100) / 100 : (4 + bubbleCap) / 2);
    const dataLabels = cfgOf(0)?.dataLabels === true;
    const list = [...groups].map(([name, pts]) => ({ name: show(name), pts: pts.sort((a, b) => a.x - b.x || a.y - b.y) }));
    if (list.length === 0) return none;
    const legendNames = list.map((l) => l.name);
    const all = list.flatMap((l) => l.pts);
    const ext = (f: (p: (typeof all)[number]) => number): [number, number] => [-niceCeil(-Math.min(0, ...all.map(f))), niceCeil(Math.max(0, ...all.map(f)))];
    const yW = tickWidth(ext((p) => p.y), true, false, colOf(0).fmt?.format);
    const b = boxFor(legendNames, fmt.axisSize, fmt.axisXSize);
    if (family === 'bubble') { b.top += bubbleCap / 2; b.right += bubbleCap / 2; }   // room for the largest bubble at the edge of the plot
    const yText = (v: number): string => numberText(v, fmt.axisFormat, colOf(0).fmt, tc);
    return { ...base, ...title, ...legendOf(legendNames, b.lp), tooltip: { trigger: 'item' }, grid: { top: b.top, bottom: b.bottom, left: b.left, right: b.right, containLabel: true },
      xAxis: value(bottomTitle, 8 + lineH(fmt.axisXSize) + 6, true, true, undefined, tickWidth(ext((p) => p.x), true, false, undefined) ), yAxis: value(leftTitle, yW + 12, true, false, colOf(0).fmt?.format),
      series: list.map(({ name, pts }) => ({ type: 'scatter', name, itemStyle: { opacity: 0.75 },
        ...(family === 'scatter' ? { symbolSize: 8, data: pts.map((p) => [p.x, p.y]) }
          : { data: pts.map((p) => ({ value: [p.x, p.y, p.size ?? 0], symbolSize: dia(p.size) })) }),
        tooltip: { formatter: (p: { seriesName: string; value: number[] }) => `${esc(p.seriesName)}<br/>${esc(p.value.map((v, i) => (i === 1 ? yText(v) : numberText(v, '', undefined, tc))).join(' ; '))}` },
        ...(dataLabels ? { label: { show: true, fontSize: TEXT, color: pal.text, formatter: (p: { value: number[] }) => yText(p.value[1]!) } } : {}) })) };
  }

  if (family === 'boxWhisker') {
    // Observations par catégorie (une seule boîte sans axe) ; la légende est ignorée. Catégories en points de code ; un texte numérique est lu, un autre ignoré.
    const obs = new Map<string, number[]>();
    for (const r of data.rows) {
      const k = catIdx < 0 ? valueCols[0]!.c.name : label(r[catIdx], data.columns[catIdx]);
      let g = obs.get(k);
      if (!g) obs.set(k, g = []);
      const v = num(r[valueCols[0]!.i]);
      if (v !== null) g.push(v);
    }
    const keys = [...obs.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const stats = keys.map((k) => boxStats(obs.get(k)!));
    if (stats.every((b) => b === null)) return empty;   // rien de numérique : l'aide du type s'affiche
    const accent = cfgOf(0)?.color ? pal.custom(cfgOf(0)!.color!) : pal.series[0]!;
    const edge = cfgOf(0)?.borderColor ? pal.custom(cfgOf(0)!.borderColor!) : accent;
    // remplissage à 35 % d'opacité de l'accent 1 (#rrggbb), sinon la couleur telle quelle
    const m = /^#([0-9a-f]{6})$/i.exec(accent);
    const fill = m ? `rgba(${[0, 2, 4].map((i) => parseInt(m[1]!.slice(i, i + 2), 16)).join(', ')}, 0.35)` : accent;
    const name = valueCols[0]!.c.name;
    const labels = keys.map(show);
    const hi = Math.max(0, ...stats.flatMap((b) => (b ? [b.max, ...b.outliers] : []))), lo = Math.min(0, ...stats.flatMap((b) => (b ? [b.min, ...b.outliers] : [])));
    const tickW = tickWidth([-niceCeil(-lo), niceCeil(hi)], true, false, colOf(0).fmt?.format);
    const b = boxFor([name], fmt.axisSize, fmt.axisXSize);
    const cat = category(bottomTitle, labels, underAxis(labels, b, tickW));
    const b2 = boxFor([name], fmt.axisSize, fmt.axisXSize);
    return { ...base, ...title, ...legendOf([name], b.lp), tooltip: { trigger: 'item' }, grid: { top: b2.top, bottom: b2.bottom, left: b2.left, right: b2.right, containLabel: true },
      xAxis: cat.axis, yAxis: value(leftTitle, tickW + 12, true, false, colOf(0).fmt?.format),
      // une catégorie sans valeur numérique : case vide [], la catégorie reste sur l'axe (un null fait planter ECharts : « reading 'value' »)
      series: [{ type: 'boxplot', name, itemStyle: { color: fill, borderColor: edge }, data: stats.map((s) => (s ? [s.whiskerLow, s.q1, s.median, s.q3, s.whiskerHigh] : [])) },
        // silent : ni survol ni info-bulle (le nom 'outliers' n'est pas localisé)
        { type: 'scatter', name: 'outliers', silent: true, itemStyle: { color: accent }, data: stats.flatMap((s, i) => (s ? s.outliers.map((o) => [i, o]) : [])) }] };
  }

  if (family === 'pareto') {
    // Barres triées par valeur décroissante puis libellé croissant (points de code) ; NULL = barre de hauteur 0 ; la légende est ignorée.
    const bars = cats.map((name, c) => ({ name: show(name), v: Math.round((cells.get(key(0, c)) ?? 0) * 1e6) / 1e6 }))
      .sort((a, b) => b.v - a.v || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const accent = cfgOf(0)?.color ? pal.custom(cfgOf(0)!.color!) : pal.series[0]!;
    const line = pal.series[1 % pal.series.length]!;
    const edgeColor = cfgOf(0)?.borderColor ? pal.custom(cfgOf(0)!.borderColor!) : undefined;
    const labels = bars.map((b) => b.name);
    const legendNames = [valueCols[0]!.c.name, fmt.cumulative];
    const tickW = tickWidth([0, niceCeil(Math.max(0, ...bars.map((b) => b.v)))], true, false, colOf(0).fmt?.format);
    const secW = textWidth('100%', a2.size) + 4;
    const b = boxFor(legendNames, fmt.axisSize, fmt.axisXSize);
    const cat = category(bottomTitle, labels, underAxis(labels, b, tickW + secW));
    const b2 = boxFor(legendNames, fmt.axisSize, fmt.axisXSize);
    return { ...base, ...title, ...legendOf(legendNames, b.lp), tooltip: { trigger: 'axis' }, grid: { top: b2.top, bottom: b2.bottom, left: b2.left, right: b2.right, containLabel: true },
      xAxis: cat.axis,
      yAxis: [value(leftTitle, tickW + 12, true, false, colOf(0).fmt?.format), { type: 'value' as const, min: 0, max: 100, interval: sized && size.height < 200 ? 50 : 25, position: 'right' as const, splitLine: { show: false },
        axisLabel: { ...font(a2.font, { fontSize: a2.size, color: pal.custom(a2.color) }), formatter: '{value}%' },
        ...(secTitle !== '' ? { name: secTitle, nameLocation: 'middle' as const, nameGap: secW + 10, nameTextStyle: font(a2.font, { fontSize: a2.size, color: pal.custom(a2.color) }) } : {}) }],
      series: [{ type: 'bar', name: valueCols[0]!.c.name, itemStyle: { color: accent, ...(edgeColor ? { borderColor: edgeColor, borderWidth: 1 } : {}) }, tooltip: { valueFormatter: tipFmt(0) },
        ...(cfgOf(0)?.dataLabels ? { label: { show: true, fontSize: TEXT, color: pal.text, formatter: (p: { value: number }) => vtext(0, p.value) } } : {}), data: bars.map((x) => x.v) },
        { type: 'line', name: fmt.cumulative, yAxisIndex: 1, symbol: 'circle', smooth: false, itemStyle: { color: line }, lineStyle: { color: line }, tooltip: { valueFormatter: (v: unknown) => (typeof v === 'number' ? `${v} %` : '') }, data: cumulativeShares(bars.map((x) => x.v)) }] };
  }

  if (family === 'waterfall') {
    // Pas = première Valeur par catégorie (la légende est ignorée) ; barres flottantes empilées sur une base transparente. Un pas qui
    // traverse zéro est coupé en une partie positive et une partie négative de la même série (la pile positive et la négative sont séparées).
    const steps = waterfallSteps(cats.map((_, c) => cells.get(key(0, c)) ?? 0), fmt.waterfall.showTotal);
    const labelsOn = cfgFor(valueCols[0]!.c.field.toLowerCase())?.dataLabels === true;
    const parts = steps.map((st) => {
      const lo = Math.min(st.start, st.end), hi = Math.max(st.start, st.end);
      return lo >= 0 ? { base: lo, pos: round6(hi - lo), neg: null } : hi <= 0 ? { base: hi, pos: null, neg: round6(lo - hi) } : { base: 0, pos: hi, neg: lo };
    });
    const stepValue = (st: (typeof steps)[number]): string => vtext(0, st.kind === 'total' ? st.end : round6(st.end - st.start));
    const text = (st: (typeof steps)[number]): string => (st.kind === 'total' ? stepValue(st) : `${st.end >= st.start ? '+' : ''}${stepValue(st)}`);
    const kinds: [string, string, ColorValue][] = [['increase', fmt.increase, fmt.waterfall.increase], ['decrease', fmt.decrease, fmt.waterfall.decrease], ...(fmt.waterfall.showTotal ? [['total', fmt.total, fmt.waterfall.total] as [string, string, ColorValue]] : [])];
    const bars = kinds.flatMap(([kind, name, color]) => {
      const fill = pal.custom(color);
      // étiquette (texte formaté, jamais une fonction), sur la partie principale du pas ; texte noir ou blanc selon le fond
      // info-bulle sur chaque partie visible : la valeur signée du pas (pas la hauteur de la partie empilée)
      const point = (i: number, v: number | null, main: boolean) => (v === null || steps[i]!.kind !== kind ? null
        : { value: v, tooltip: { formatter: `{b}<br/>{a}: ${esc(stepValue(steps[i]!).replace(/[{}]/g, ''))}` },
          ...(labelsOn && main ? { label: { show: true, position: 'inside', fontSize: TEXT, color: onFill(fill, pal.text), formatter: text(steps[i]!).replace(/[{}]/g, '') } } : {}) });
      const posData = parts.map((pt, i) => point(i, pt.pos, true));
      const negData = parts.map((pt, i) => point(i, pt.neg, pt.pos === null));
      return [posData, ...(negData.some((v) => v !== null) ? [negData] : [])].map((data) => ({ type: 'bar' as const, name, stack: 'wf', itemStyle: { color: fill }, data }));
    });
    const labels = [...cats.map(show), ...(fmt.waterfall.showTotal ? [fmt.total] : [])];
    const legendNames = kinds.map((k) => k[1]);
    const run = steps.flatMap((st) => [st.start, st.end]);
    const tickW = tickWidth([-niceCeil(-Math.min(0, ...run)), niceCeil(Math.max(0, ...run))], true, false, colOf(0).fmt?.format);
    const b = boxFor(legendNames, fmt.axisSize, fmt.axisXSize);
    const cat = category(bottomTitle, labels, underAxis(labels, b, tickW));
    const b2 = boxFor(legendNames, fmt.axisSize, fmt.axisXSize);
    return { ...base, ...title, ...legendOf(legendNames, b.lp), tooltip: { trigger: 'item' }, grid: { top: b2.top, bottom: b2.bottom, left: b2.left, right: b2.right, containLabel: true },
      xAxis: cat.axis, yAxis: value(leftTitle, tickW + 12, true, false, colOf(0).fmt?.format),
      series: [{ type: 'bar', name: 'base', stack: 'wf', silent: true, tooltip: { show: false }, itemStyle: { color: 'transparent' }, data: parts.map((pt) => pt.base) }, ...bars] };
  }

  // 100 % : chaque valeur devient sa part du total de la catégorie (total nul : parts à 0, jamais NaN) ; le réel reste dans realData.
  const total = cats.map((_, c) => names.reduce((t, _n, s) => t + Math.abs(cells.get(key(s, c)) ?? 0), 0));
  const series = names.map((name, s) => {
    const real = cats.map((_, c) => cells.get(key(s, c)) ?? null);
    const drawn = stack === 'percent' ? real.map((v, c) => (v == null ? null : total[c] === 0 ? 0 : (v / total[c]!) * 100)) : real;
    const cfg = cfgOf(s);
    const kind = combo ? (shapeOf(s)?.type ?? 'column') : family === 'area' ? 'area' : family === 'line' ? 'line' : 'column';
    const asLine = kind !== 'column';
    const fill = cfg?.color ? pal.custom(cfg.color) : undefined;
    const border = cfg?.borderColor ? pal.custom(cfg.borderColor) : undefined;
    const itemStyle = { ...(fill ? { color: fill } : {}), ...(border ? { borderColor: border, borderWidth: 1 } : {}) };
    const paint = { ...(Object.keys(itemStyle).length ? { itemStyle } : {}), ...(asLine && fill ? { lineStyle: { color: fill } } : {}) };
    // Options de courbe : épaisseur, trait, marqueurs, trous (gap = trou, zero = 0, connect = relié).
    const lineOpts = asLine ? { ...(cfg?.marker === false ? { symbol: 'none' } : {}), ...(cfg?.gap === 'connect' ? { connectNulls: true } : {}),
      ...(cfg?.lineWidth !== undefined || cfg?.dash ? { lineStyle: { ...(fill ? { color: fill } : {}), ...(cfg.lineWidth !== undefined ? { width: cfg.lineWidth } : {}), ...(cfg.dash && cfg.dash !== 'solid' ? { type: cfg.dash } : {}) } } : {}) } : {};
    const shownData = asLine && cfg?.gap === 'zero' ? drawn.map((v) => v ?? 0) : drawn;
    // 100 % : étiquette et info-bulle disent le réel et la part ; sinon la valeur, formatée
    const realShown = stack === 'percent' ? real.map((v, c) => (v == null ? '' : `${vtext(s, v)} (${percentText(drawn[c] ?? 0, tc)})`)) : null;
    const labelFmt = stack === 'percent' ? (p: { dataIndex: number }) => realShown![p.dataIndex] ?? '' : (p: { value: number }) => vtext(s, p.value);
    return { type: asLine ? ('line' as const) : ('bar' as const), name: shown(s), ...(asLine ? { smooth: false } : {}),
      ...(kind === 'area' ? { areaStyle: {} } : {}), ...(stack !== 'none' ? { stack: 'total' } : {}), ...paint, ...lineOpts,
      ...(cfg?.dataLabels ? { label: { show: true, fontSize: TEXT, color: pal.text, formatter: labelFmt } } : {}),
      tooltip: { valueFormatter: tipFmt(s) },
      ...(secondary[s] ? { yAxisIndex: 1 } : {}), ...(realShown ? { realData: real, realShown } : {}), data: shownData };
  });
  // Courbes de tendance : séries pointillées en plus, après les autres (les couleurs des séries ne bougent pas), de la couleur de leur série ;
  // ni en barres horizontales ni empilé. Une courbe impossible (voir trendlineData) n'ajoute rien.
  const trends = stack !== 'none' || horizontal ? [] : names.flatMap((_, s) => {
    const cfg = cfgOf(s);
    if (!cfg?.trendline || cfg.trendline === 'none') return [];
    const ys = cats.map((_c, c) => cells.get(key(s, c)) ?? null);
    const data = trendlineData(cfg.trendline, ys);
    if (data.length === 0) return [];
    const color = cfg.color ? pal.custom(cfg.color) : pal.series[s % pal.series.length]!;
    return [{ type: 'line' as const, name: cfg.trendlineName ?? `${shown(s)} (${fmt.trendNames[cfg.trendline] ?? cfg.trendline})`, silent: true, symbol: 'none', data, tooltip: { valueFormatter: tipFmt(s) },
      lineStyle: { type: 'dashed', width: 2, color }, itemStyle: { color }, ...(secondary[s] ? { yAxisIndex: 1 } : {}) }];
  });
  const legendNames = [...series.map((x) => x.name), ...trends.map((x) => x.name)];
  const primEx = extentOf(primaryIdx.length ? primaryIdx : allIdx, true);
  const primW = tickWidth(primEx, true, false, primaryCol);
  const primRange = primEx[1] - primEx[0];
  const secIdx = allIdx.filter((s) => secondary[s]);
  const secW = hasSecondary ? tickWidth(extentOf(secIdx, false), false, false, colOf(secIdx[0] ?? 0).fmt?.format) : 0;
  const lb = boxFor(legendNames, horizontal ? fmt.axisXSize : fmt.axisSize, horizontal ? fmt.axisSize : fmt.axisXSize);
  const catLabels = cats.map(show);
  let grid, xAxis, yAxis;
  if (horizontal) {
    // Barres : les noms sont à gauche, la place se lit en hauteur ; les graduations des valeurs sont en bas, sur une ligne.
    const cat = category(leftTitle, catLabels, { vertical: true, room: size.height - lb.top - lb.bottom - 30, across: Math.max(20, size.width - lb.left - lb.right), gap: (d: number) => 8 + d + 6 });
    const b = boxFor(legendNames, fmt.axisXSize, fmt.axisSize);
    grid = { top: b.top, bottom: b.bottom, left: b.left, right: b.right, containLabel: true };
    xAxis = value(bottomTitle, 8 + lineH(fmt.axisSize) + 6, true, false, primaryCol, tickWidth(extentOf(primaryIdx.length ? primaryIdx : allIdx, true), true, false, primaryCol)); yAxis = cat.axis;
  } else {
    const cat = category(bottomTitle, catLabels, underAxis(catLabels, lb, primW + secW));
    const b = boxFor(legendNames, fmt.axisSize, fmt.axisXSize);
    grid = { top: b.top, bottom: b.bottom, left: b.left, right: b.right, containLabel: true };
    xAxis = cat.axis;
    // Axe secondaire (combiné) : à droite, sans grille, seulement si une série le demande.
    yAxis = hasSecondary ? [value(leftTitle, primW + 12, true, false, primaryCol, undefined, primRange), { ...value(secTitle, secW + 12, false, false, colOf(secIdx[0] ?? 0).fmt?.format, undefined, secW > 0 ? extentOf(secIdx, false)[1] - extentOf(secIdx, false)[0] : undefined), position: 'right' as const, splitLine: { show: false } }] : value(leftTitle, primW + 12, true, false, primaryCol, undefined, primRange);
  }
  return { ...base, ...title, ...legendOf(legendNames, lb.lp), tooltip: { trigger: 'axis' }, grid, xAxis, yAxis, series: [...series, ...trends] };
}
