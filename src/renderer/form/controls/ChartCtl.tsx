// Graphique moderne (F4) en vues Formulaire, Page et Création : une instance ECharts SVG vivante (info-bulles, redimensionnement),
// la même option que l'impression (chartOption), plus l'info-bulle, ajoutée ici seulement pour que l'état imprimé n'en ait jamais.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { echarts } from '../../../shared/chart/echarts';
import { chartFrame, chartHintKey, chartOption, chartTooltip, readChartFormat, sampleFor } from '../../../shared/chart/option';
import { chartPalette, isLightColor } from '../../../shared/chart/palette';
import type { ChartData } from '../../../shared/chart/query';
import { readChartSpec } from '../../../shared/chart/spec';
import { trendLabels } from '../../../shared/chart/trend';
import type { RecordSourceRef } from '../../../shared/record-source';
import { useDocTheme } from '../../design/doc-theme';
import { formulaLang } from '../../../shared/i18n';
import { api } from '../../bridge';
import { fourDigitYear } from '../../settings-store';
import type { SqlValue } from '../../../shared/coerce';
import { masterValues, splitFields } from '../links';
import { prop } from '../run-model';
import { tipOf, type CtlProps } from './run-ctx';
import { chartRequest, useChartData } from './chart-view';

type Ctl = CtlProps['c'];

/** Is what the chart sits on light? Its own back color when it has one, else the first opaque background behind it (a form with a light card in dark mode, the reverse). */
function backgroundIsLight(el: HTMLElement, own: string | null): boolean | null {
  if (own !== null) return isLightColor(own);
  for (let p: HTMLElement | null = el; p; p = p.parentElement) {
    const light = isLightColor(getComputedStyle(p).backgroundColor);
    if (light !== null) return light;
  }
  return null;
}

/** Le graphique dessiné dans `data` ; l'instance naît une fois, meurt au démontage, suit la taille de son cadre. */
/** The region of the user's settings (a design view has no run context): en-US until read. */
function useRegion(): string {
  const [region, setRegion] = useState('en-US');
  useEffect(() => { let live = true; void api.app.getSettings().then((s) => { if (live) setRegion(s.region); }, () => undefined); return () => { live = false; }; }, []);
  return region;
}

function Canvas({ c, data, prefix, region }: { c: Ctl; data: ChartData; prefix: string; region: string }) {
  const { t, i18n } = useTranslation();
  const { theme, mode } = useDocTheme();
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<ReturnType<typeof echarts.init> | null>(null);
  const spec = useMemo(() => readChartSpec(c.props), [c.props]);
  const [dim, setDim] = useState({ w: 0, h: 0 });   // the size of the frame: the names under the axis are fitted to it (charts-02)
  // options-01: the text follows what the chart sits on (the form's colors), not the application's theme
  const [onLight, setOnLight] = useState<boolean | null>(null);
  const year4 = fourDigitYear();
  const labels = useMemo(() => ({ title: t('chart.defaultTitle'), empty: t('chart.emptyCategory'), trends: trendLabels(t), total: t('chart.waterfall.total'), increase: t('chart.waterfall.increase'), decrease: t('chart.waterfall.decrease'),
    cumulative: t('chart.pareto.cumulative'), locale: region, lang: formulaLang(i18n.language), ...(year4 ? { fourDigitYear: true } : {}) }), [t, i18n.language, region, year4]);
  const shown = onLight === null ? mode : onLight ? 'light' : 'dark';
  const format = useMemo(() => readChartFormat(c.props, labels), [c.props, labels]);
  useLayoutEffect(() => {
    const own = format.backStyle === 'normal' ? chartPalette(theme, mode).custom(format.backColor) : null;
    const light = backgroundIsLight(box.current!, own);
    setOnLight(light);
  });   // after each render: cheap, and the page behind may have changed
  const option = useMemo(() => {
    const o = chartOption(spec, data, format, chartPalette(theme, shown), { width: dim.w, height: dim.h });
    return { ...o, tooltip: chartTooltip(spec, o) };
  }, [spec, data, format, theme, shown, dim.w, dim.h]);

  useEffect(() => {
    const el = box.current!;
    const inst = chart.current = echarts.init(el, null, { renderer: 'svg' });
    const fit = () => { inst.resize(); setDim((d) => (d.w === el.clientWidth && d.h === el.clientHeight ? d : { w: el.clientWidth, h: el.clientHeight })); };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    fit();
    return () => { ro.disconnect(); inst.dispose(); chart.current = null; };
  }, []);
  useEffect(() => {
    // Une option qu'ECharts refuse ne doit pas emporter la fenêtre : une erreur levée dans un effet démonte toute l'application
    // (onglets ouverts et saisies en cours perdus). ponytail: cadre vide et erreur en console, sans message à l'écran.
    try { chart.current?.setOption(option, true); } catch (e) { console.error(e); try { chart.current?.clear(); } catch { /* instance inutilisable */ } }
    box.current?.querySelector('svg')?.setAttribute('data-testid', `${prefix}chart-svg`);
  }, [option, prefix]);
  // cadre du graphique (ChartBorder*) : aucun trait quand la bordure est transparente
  const fr = chartFrame(format, chartPalette(theme, shown));
  // des lignes mais rien à tracer (nuage de points sur un X texte, parts toutes négatives...) : le texte d'aide du type ou du problème, sinon « aucune donnée »
  const none = data.rows.length > 0 && ((option as { series?: unknown[] }).series ?? []).length === 0;
  return (
    <>
      <div ref={box} style={{ width: '100%', height: '100%', boxSizing: 'border-box', ...(fr ? { border: `${fr.width}px ${fr.style} ${fr.color}` } : {}) }} />
      {none && <div className="frun-chart-empty muted" style={{ position: 'absolute', inset: 0 }} data-testid={`${prefix}chart-empty`}>{t(chartHintKey(spec, data))}</div>}
    </>
  );
}

/** La source d'enregistrements du document en Création : celle d'un graphique sans source propre. */
export const ChartDocSource = createContext<RecordSourceRef | null>(null);

const NO_DATA: ChartData = { columns: [], rows: [], truncated: false };
const FRAME: CSSProperties = { overflow: 'hidden' };

export function ChartCtl({ c, x, style }: CtlProps) {
  const { t } = useTranslation();
  const docSource = x.chart?.source ?? null;
  // Champs père/fils (comme un sous-formulaire) : le graphique suit l'enregistrement courant du formulaire.
  const masterF = useMemo(() => splitFields(String(prop(c, 'LinkMasterFields') ?? '')), [c.props]);   // eslint-disable-line react-hooks/exhaustive-deps -- c.props
  const childF = useMemo(() => splitFields(String(prop(c, 'LinkChildFields') ?? '')), [c.props]);   // eslint-disable-line react-hooks/exhaustive-deps -- c.props
  // les valeurs du père, gardées pendant qu'il se relit (jamais de null de passage, comme SubformCtl)
  const shown = useRef<SqlValue[] | null>(null);
  if (!x.snap.busy) shown.current = masterF.length ? masterValues(masterF, x.snap, x.linkControl) : null;
  const values = shown.current;
  const badLink = masterF.length !== childF.length;
  const key = JSON.stringify(values);
  // Continuous Forms: every row shown draws its own chart (its own data when linked), read once the row is in view; the print-all block stays a static frame.
  const frame = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined' || !x.other);
  useEffect(() => {
    if (seen || !frame.current) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setSeen(true); });
    io.observe(frame.current);
    return () => io.disconnect();
  }, [seen]);
  const req = useMemo(() => x.print || !seen ? null : chartRequest(readChartSpec(c.props), docSource, x.chart?.params, { master: masterF, child: childF, values }),
    [c.props, docSource, x.chart?.params, seen, x.print, masterF, childF, key]);   // eslint-disable-line react-hooks/exhaustive-deps -- les valeurs par leur texte
  const { data } = useChartData(req, x.chart?.version);
  const empty = !data || data.rows.length === 0;
  if (x.print) return <div className="frun-chart" style={{ ...FRAME, ...style }} data-testid={`form-ctl-${c.name}`} />;
  const hasSource = !!(docSource || readChartSpec(c.props).source);
  return (
    <div ref={frame} className="frun-chart" style={{ ...FRAME, ...style }} data-testid={`form-ctl-${c.name}`} {...tipOf(c)}>
      {empty && !seen ? null : empty
        ? <div className="frun-chart-empty muted" data-testid="chart-empty">{t(badLink ? 'chart.badLink' : data?.error === 'notFound' ? 'chart.sourceMissing' : data?.error ? 'chart.readError' : hasSource ? 'chart.noData' : 'chart.noSource')}</div>
        : <Canvas c={c} data={data} prefix="" region={x.display.locale} />}
      {data?.truncated && <div className="frun-chart-hint" data-testid="chart-truncated">{t('chart.truncated')}</div>}
    </div>
  );
}

/** L'aperçu en Création (formulaires et états) : les données quand la source du graphique se résout, sinon l'exemple fixe. */
export function DesignChart({ c, className, style }: { c: Ctl; className: string; style: CSSProperties }) {
  const { t } = useTranslation();
  const region = useRegion();
  const docSource = useContext(ChartDocSource);
  const req = useMemo(() => chartRequest(readChartSpec(c.props), docSource), [c.props, docSource]);
  const { data } = useChartData(req);
  const sample = req === null;   // the fixed sample only without a source or fields; a valid empty source draws the real placeholder
  return (
    <div className={className} style={{ ...FRAME, ...style }} data-testid={sample ? 'design-chart-sample' : undefined}>
      <Canvas c={c} data={sample ? sampleFor(readChartSpec(c.props).type) : data ?? NO_DATA} prefix="design-" region={region} />
      {data?.truncated && <div className="frun-chart-hint" data-testid="design-chart-truncated">{t('chart.truncated')}</div>}
    </div>
  );
}

