import { describe, expect, it, vi } from 'vitest';
import { MAX_PRINT_HTML_CHARS, type RecordSourceRef, type SourceInfo, type SourcePage, type SourcePageRequest } from '../../shared/api';
import type { LayoutEnv } from '../../shared/report/types';
import { FACTURES_FIELDS, FACTURES_REPORT, FACTURES_ROWS } from '../../shared/report/fixtures/factures';
import { BUILTIN_THEMES, DEFAULT_THEME, shade } from '../../shared/design/theme';
import type { DesignDoc } from '../../shared/design/model';
import { defaultProps } from '../../shared/field-types';
import { ReportLoadError } from '../../shared/report/types';
import { DATA_PAGE, docParameters, loadDocCharts, layoutSavedReport, loadDocData, loadReportData, printRequestFor, zoomFor } from './load';

const FIELDS = [{ name: 'N', type: 'number' as const, props: { type: 'number' as const } }] as unknown as SourceInfo['fields'];

function fakeSources(total: number, onPage?: (n: number) => void) {
  const calls: SourcePageRequest[] = [];
  const api = {
    calls,
    sources: {
      describe: async (_: RecordSourceRef): Promise<SourceInfo> => ({ fields: FIELDS, updatable: false, parameters: [] }),
      page: async (_: RecordSourceRef, req: SourcePageRequest): Promise<SourcePage> => {
        calls.push(req);
        onPage?.(calls.length);
        const n = Math.max(0, Math.min(req.limit, total - req.offset));
        return { rows: Array.from({ length: n }, (_, i) => [req.offset + i]), rowids: [], total };
      },
    },
  };
  return api;
}

describe('loadReportData', () => {
  it('loads all pages', async () => {
    const api = fakeSources(2 * DATA_PAGE + 203);
    const d = await loadReportData(api, { kind: 'table', name: 'T' });
    expect(d.rows).toHaveLength(2 * DATA_PAGE + 203);
    expect(d.rows[2 * DATA_PAGE + 202]).toEqual([2 * DATA_PAGE + 202]);
    expect(d.fields).toBe(FIELDS);
    expect(api.calls.map((c) => c.offset)).toEqual([0, DATA_PAGE, 2 * DATA_PAGE]);
    expect(api.calls.every((c) => c.limit === DATA_PAGE)).toBe(true);
  });

  it("a report's first page is fresh (C6 R7), later pages are not", async () => {
    const api = fakeSources(DATA_PAGE + 5);
    await loadReportData(api, { kind: 'table', name: 'T' });
    expect(api.calls.map((c) => c.fresh)).toEqual([true, undefined]);
  });

  it('reads the first file of each row of an Attachment column (a table, or an updatable query column of the key table)', async () => {
    const att = [{ name: 'P', type: 'attachment', props: { type: 'attachment' }, origin: { table: 'T', field: 'Pieces' } }] as unknown as SourceInfo['fields'];
    const faces = vi.fn(async () => [{ name: 'a.txt', type: 'txt', src: null }, null]);
    const sources = (updatable: boolean) => ({
      describe: async (): Promise<SourceInfo> => ({ fields: att, updatable, ...(updatable ? { keyTable: 'T' } : {}), parameters: [] }),
      page: async (): Promise<SourcePage> => ({ rows: [[1], [null]], rowids: [4, null], total: 2 }),
    });
    const d = await loadReportData({ sources: sources(true), attachments: { faces } }, { kind: 'query', name: 'Q' });
    expect(faces).toHaveBeenLastCalledWith('T', 'Pieces', [4, 0]);
    expect(d.attachments).toEqual({ P: [{ name: 'a.txt', type: 'txt', src: null }, null] });
    faces.mockClear();
    expect((await loadReportData({ sources: sources(false), attachments: { faces } }, { kind: 'query', name: 'Q' })).attachments).toBeUndefined();
    expect(faces).not.toHaveBeenCalled();
    await loadReportData({ sources: sources(false), attachments: { faces } }, { kind: 'table', name: 'T' });
    expect(faces).toHaveBeenLastCalledWith('T', 'P', [4, 0]);
  });

  it('passes the parameters and stops on an empty source', async () => {
    const api = fakeSources(0);
    const d = await loadReportData(api, { kind: 'table', name: 'T' }, { P: 1 });
    expect(d.rows).toEqual([]);
    expect(api.calls).toEqual([{ offset: 0, limit: DATA_PAGE, params: { P: 1 }, fresh: true }]);
  });

  it('`max` caps the rows read, across pages (Layout view)', async () => {
    const api = fakeSources(2 * DATA_PAGE + 203);
    const d = await loadReportData(api, { kind: 'table', name: 'T' }, undefined, undefined, undefined, DATA_PAGE + 5);
    expect(d.rows).toHaveLength(DATA_PAGE + 5);
    expect(api.calls.map((c) => c.limit)).toEqual([DATA_PAGE, 5]);
  });

  it('stops when aborted', async () => {
    const ac = new AbortController();
    const api = fakeSources(2 * DATA_PAGE + 203, () => ac.abort());
    const e = await loadReportData(api, { kind: 'table', name: 'T' }, undefined, ac.signal).catch((x: unknown) => x);
    expect((e as Error).name).toBe('AbortError');
    expect(api.calls).toHaveLength(1);
  });
});

describe('Where Condition (R8)', () => {
  const CLIENTS = [['Dupont', 'Lyon'], ['Martin', 'LYON'], ['Durand', 'Paris'], ['Éric', 'Lyôn']];
  const wheres: (string | undefined)[] = [];
  const api = {
    objects: { get: async (_k: string, name: string) => ({ name, definition: FACTURES_REPORT }) },
    sources: {
      describe: async (): Promise<SourceInfo> => ({ fields: [...FIELDS, { name: 'Ville', type: 'shortText', props: defaultProps('shortText') }], updatable: false, parameters: [] }),
      page: async (_: RecordSourceRef, r: SourcePageRequest): Promise<SourcePage> => { // the main process applies it; here one condition
        wheres.push(r.where);
        const rows = r.where === '[Ville] = "Paris"' ? CLIENTS.filter((c) => c[1] === 'Paris') : CLIENTS;
        return { rows: rows.slice(r.offset, r.offset + r.limit), rowids: [], total: rows.length };
      },
    },
  };
  it('report rows restricted by where', async () => {
    expect((await loadReportData(api, { kind: 'table', name: 'Clients' }, undefined, undefined, '[Ville] = "Paris"')).rows).toEqual([['Durand', 'Paris']]);
    expect((await loadReportData(api, { kind: 'table', name: 'Clients' })).rows).toHaveLength(4);
    expect(wheres).toEqual(['[Ville] = "Paris"', undefined]);
  });
  it("OpenReport's condition replaces the report's Filter (Access)", async () => {
    const f = { ...FACTURES_REPORT, props: { ...FACTURES_REPORT.props, Filter: '[Ville] = "Lyon"', FilterOnLoad: true } };
    wheres.length = 0;
    await loadDocData(api, f, undefined, undefined, '[Ville] = "Paris"');
    await loadDocData(api, f);
    expect(wheres).toEqual(['[Ville] = "Paris"', '[Ville] = "Lyon"']);
  });
  it('a condition that names no field of the source says which one (reports-09)', async () => {
    const e = await loadReportData(api, { kind: 'table', name: 'Clients' }, undefined, undefined, '[Nope] = 1').catch((x) => x);
    expect(e).toBeInstanceOf(ReportLoadError);
    expect(e).toMatchObject({ code: 'unknownWhereField', list: ['Nope', '[Nope] = 1'] });
    expect(await loadReportData(api, { kind: 'table', name: 'Clients' }, undefined, undefined, '[Ville] = [TempVars]![x]').catch((x) => x)).toHaveProperty('rows');   // a member is no field
    expect(await loadReportData(api, { kind: 'table', name: 'Clients' }, undefined, undefined, '[Ville] = ').catch((x) => x)).toMatchObject({ code: 'badWhere' });
  });
  it('loadDocData and layoutSavedReport pass it on', async () => {
    wheres.length = 0;
    expect((await loadDocData(api, FACTURES_REPORT, undefined, undefined, '[Ville] = "Paris"')).rows).toEqual([['Durand', 'Paris']]);
    const env: LayoutEnv = { locale: 'fr-FR', lang: 'fr', now: () => new Date(Date.UTC(2026, 9, 22)), errorText: { error: '#Erreur', name: '#Nom?' } };
    await layoutSavedReport(api, 'x', env, async () => null, undefined, undefined, '[Ville] = "Paris"');
    expect(wheres).toEqual(['[Ville] = "Paris"', '[Ville] = "Paris"']);
  });
});

describe('zoomFor', () => {
  it('zoom', () => {
    expect(zoomFor('actual', { w: 794, h: 1123 }, { w: 500, h: 500 })).toBe(1);
    expect(zoomFor('fitPage', { w: 794, h: 1123 }, { w: 794, h: 561.5 })).toBe(0.5);
    expect(zoomFor('fitPage', { w: 794, h: 1123 }, { w: 0, h: 0 })).toBeGreaterThan(0); // hidden viewport: never 0
  });
});

describe('layoutSavedReport', () => {
  const env: LayoutEnv = { locale: 'fr-FR', lang: 'fr', now: () => new Date(Date.UTC(2026, 9, 22)), errorText: { error: '#Erreur', name: '#Nom?' } };
  const fake = (definition: unknown, parameters: SourceInfo['parameters'] = []) => ({
    objects: { get: async (_k: string, name: string) => ({ name, definition }) },
    sources: {
      describe: async (): Promise<SourceInfo> => ({ fields: FACTURES_FIELDS, updatable: false, parameters }),
      page: async (_: RecordSourceRef, r: SourcePageRequest): Promise<SourcePage> =>
        ({ rows: FACTURES_ROWS.slice(r.offset, r.offset + r.limit), rowids: [], total: FACTURES_ROWS.length }),
    },
  });

  const none = async () => { throw new Error('no parameter expected'); };
  it('reads the definition and the data, then lays the report out', async () => {
    const r = await layoutSavedReport(fake(FACTURES_REPORT), 'Factures par client', env, none);
    expect(r.pages).toHaveLength(3);
  });

  it("rejects with the failing step's code", async () => {
    await expect(layoutSavedReport(fake({ formatVersion: '1.0' }), 'x', env, none)).rejects.toThrow('bc:invalidDefinition');
    const gone = { ...fake(FACTURES_REPORT), objects: { get: async () => { throw new Error('bc:notFound'); } } };
    await expect(layoutSavedReport(gone, 'x', env, none)).rejects.toThrow('bc:notFound');
  });

  it('a source with parameters: asked first (C3), then `ready` (the progress box), then the data with the values', async () => {
    const steps: string[] = [];
    const api = fake(FACTURES_REPORT, P);
    const page = api.sources.page;
    api.sources.page = async (ref, r) => { steps.push(`page ${JSON.stringify(r.params)}`); return page(ref, r); };
    const r = await layoutSavedReport(api, 'x', env, async (ps) => { steps.push(`ask ${ps.map((x) => x.name)}`); return { 'Client voulu': 'Martin' }; }, undefined,
      () => steps.push('ready'));
    expect(steps).toEqual(['ask Client voulu', 'ready', 'page {"Client voulu":"Martin"}']);
    expect(r.pages.length).toBeGreaterThan(0);
  });
});

describe('layoutSavedReport theme (F2)', () => {
  const env: LayoutEnv = { locale: 'fr-FR', lang: 'fr', now: () => new Date(Date.UTC(2026, 9, 22)), errorText: { error: '#Erreur', name: '#Nom?' } };
  const [, ardoise, , , ocean] = BUILTIN_THEMES as unknown as typeof BUILTIN_THEMES[number][];
  const reportWith = (props: Record<string, unknown>) => ({ ...FACTURES_REPORT, props: { ...FACTURES_REPORT.props, ...props },
    sections: FACTURES_REPORT.sections.map((s) => ({ ...s, controls: s.controls.map((c) => ({ ...c, props: { ...c.props, ForeColor: 'theme:accent1@-25', FontName: '(Headings)' } })) })) });
  const api = (definition: unknown, base = ocean!) => ({
    objects: { get: async (_k: string, name: string) => ({ name, definition }) },
    sources: {
      describe: async (): Promise<SourceInfo> => ({ fields: FACTURES_FIELDS, updatable: false, parameters: [] }),
      page: async (_: RecordSourceRef, r: SourcePageRequest): Promise<SourcePage> => ({ rows: FACTURES_ROWS.slice(r.offset, r.offset + r.limit), rowids: [], total: FACTURES_ROWS.length }),
    },
    theme: { get: async () => base },
  });
  const colors = (r: Awaited<ReturnType<typeof layoutSavedReport>>) => new Set(r.pages.flatMap((p) => p.bands.flatMap((b) => b.items.map((i) => i.color))));
  it('lays out with the base default theme', async () => {
    const r = await layoutSavedReport(api(reportWith({})), 'x', env, async () => null);
    expect(colors(r).has(shade(ocean!.colors.light.accent1, 0.25))).toBe(true);
    expect(colors(r).has(shade(DEFAULT_THEME.colors.light.accent1, 0.25))).toBe(false);
  });
  it("an override in doc.props.Theme wins over the base's", async () => {
    const r = await layoutSavedReport(api(reportWith({ Theme: ardoise })), 'x', env, async () => null);
    expect(colors(r).has(shade(ardoise!.colors.light.accent1, 0.25))).toBe(true);
    expect(colors(r).has(shade(ocean!.colors.light.accent1, 0.25))).toBe(false);
  });
});

const P = [{ name: 'Client voulu', type: 'shortText' }] as unknown as SourceInfo['parameters'];
describe('report parameters (C3, promptParameters)', () => {
  const doc = { ...FACTURES_REPORT, recordSource: { kind: 'query' as const, name: 'Q' } };
  const withParams = (total: number) => {
    const api = fakeSources(total);
    return { ...api, sources: { ...api.sources, describe: async (): Promise<SourceInfo> => ({ fields: FIELDS, updatable: false, parameters: P }) } };
  };
  it('docParameters: the values typed; none asked without parameters or without a source', async () => {
    expect(await docParameters(withParams(0), doc, async () => ({ 'Client voulu': 'Martin' }))).toEqual({ 'Client voulu': 'Martin' });
    expect(await docParameters(fakeSources(0), doc, async () => { throw new Error('asked'); })).toBeUndefined();
    expect(await docParameters(fakeSources(0), { ...doc, recordSource: null }, async () => { throw new Error('asked'); })).toBeUndefined();
  });
  it('Cancel rejects with an AbortError, before any row is read', async () => {
    const api = withParams(10);
    const e = await docParameters(api, doc, async () => null).catch((x: unknown) => x);
    expect((e as Error).name).toBe('AbortError');
    expect(api.calls).toEqual([]);
  });
  it('the values reach every sources.page call', async () => {
    const api = withParams(2 * DATA_PAGE + 203);
    await loadDocData(api, doc, { 'Client voulu': 'Martin' });
    expect(api.calls.map((c) => [c.offset, c.params])).toEqual([0, DATA_PAGE, 2 * DATA_PAGE].map((o) => [o, { 'Client voulu': 'Martin' }]));
  });
});

describe('printRequestFor (final review I3)', () => {
  const page = { number: 1, bands: [] };
  const portrait = { width: 11906, height: 16838, pages: [page], issues: [] };
  it('the document, its name and its orientation', () => {
    const r = printRequestFor(portrait, 'Factures');
    expect(r).toMatchObject({ name: 'Factures', landscape: false }); expect(r.html.startsWith('<!doctype html>')).toBe(true);
    expect(printRequestFor({ ...portrait, width: 16838, height: 11906 }, 'x').landscape).toBe(true);
  });
  it('a document past the IPC cap rejects with tooLarge, before anything is sent', () => {
    expect(() => printRequestFor(portrait, 'Factures', 100)).toThrow(expect.objectContaining({ code: 'tooLarge' }));
    expect(MAX_PRINT_HTML_CHARS).toBe(64 * 1024 ** 2);
  });
});

describe('layoutSavedReport : images partagées', () => {
  const env: LayoutEnv = { locale: 'fr-FR', lang: 'fr', now: () => new Date(Date.UTC(2026, 9, 22)), errorText: { error: '#Erreur', name: '#Nom?' } };
  const withImage = (name: string) => ({ ...FACTURES_REPORT, sections: FACTURES_REPORT.sections.map((s, i) => i === 0 ? { ...s,
    controls: [...s.controls, { kind: 'image' as const, name: 'Logo', left: 0, top: 0, width: 500, height: 500, props: { PictureType: 'shared', Picture: name } }] } : s) });
  const fake = (definition: unknown, gets: string[][]) => ({
    objects: { get: async (_k: string, name: string) => ({ name, definition }) },
    sources: {
      describe: async (): Promise<SourceInfo> => ({ fields: FACTURES_FIELDS, updatable: false, parameters: [] }),
      page: async (_: RecordSourceRef, r: SourcePageRequest): Promise<SourcePage> =>
        ({ rows: FACTURES_ROWS.slice(r.offset, r.offset + r.limit), rowids: [], total: FACTURES_ROWS.length }),
    },
    resources: { get: async (names: string[]) => { gets.push(names); return {} as Record<string, string>; } },
  });
  const none = async () => null;
  it('demande exactement les noms utilisés, une fois', async () => {
    const gets: string[][] = [];
    const r = await layoutSavedReport(fake(withImage('logo'), gets), 'x', env, none);
    expect(gets).toEqual([['logo']]);
    expect(r.issues).toContainEqual({ code: 'pictureMissing', control: 'Logo', detail: 'logo' });
  });
  it("n'appelle pas la galerie quand l'état n'en utilise aucune", async () => {
    const gets: string[][] = [];
    await layoutSavedReport(fake(FACTURES_REPORT, gets), 'x', env, none);
    expect(gets).toEqual([]);
  });
});

describe('loadDocCharts (F4)', () => {
  const chart = (name: string, values: unknown[] = [{ field: 'N', agg: 'sum' }]) => ({ kind: 'chart', name, left: 0, top: 0, width: 100, height: 100, props: { ChartValues: values } });
  const doc = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'T' }, props: {}, sections: [{ kind: 'detail', height: 100, props: {},
    controls: [chart('G1'), { kind: 'rectangle', name: 'R', left: 0, top: 0, width: 1, height: 1, props: {}, children: [chart('G2')] }, chart('G3', [])] }] } as unknown as DesignDoc;
  const data = { columns: [], rows: [[1]], truncated: false };
  it('une demande par graphique dont la demande n\'est pas nulle', async () => {
    const calls: string[] = [];
    const out = await loadDocCharts({ charts: { data: async (r) => { calls.push(JSON.stringify(r.params)); return data; } } }, doc, { p: 1 });
    expect(Object.keys(out).sort()).toEqual(['G1', 'G2']); expect(calls).toEqual(['{"p":1}', '{"p":1}']);
  });
  it("un graphique d'état ignore la liaison", async () => {
    const linked = { ...doc, sections: [{ kind: 'detail', height: 100, props: {}, controls: [{ ...chart('G1'), props: { ChartValues: [{ field: 'N', agg: 'sum' }], LinkMasterFields: 'Id', LinkChildFields: 'Client' } }] }] } as unknown as DesignDoc;
    const reqs: unknown[] = [];
    await loadDocCharts({ charts: { data: async (r) => { reqs.push(r); return data; } } }, linked);
    expect(reqs).toHaveLength(1); expect(reqs[0]).not.toHaveProperty('link');
  });
  it('F5 : un appel par graphique ; le nuage de points demande des lignes brutes', async () => {
    const f5 = { ...doc, sections: [{ kind: 'detail', height: 100, props: {}, controls: ['doughnut', 'arc', 'funnel', 'scatter', 'bubble'].map((ty) => ({
      kind: 'chart', name: `C_${ty}`, left: 0, top: 0, width: 100, height: 100, props: { ChartType: ty, ChartAxis: ['X'], ChartValues: [{ field: 'Y', agg: 'none' }, { field: 'Z', agg: 'none' }] } })) }] } as unknown as DesignDoc;
    const reqs: { spec?: unknown; columns?: unknown }[] = [];
    const out = await loadDocCharts({ charts: { data: async (r) => { reqs.push(r as never); return data; } } }, f5);
    expect(Object.keys(out)).toHaveLength(5); expect(reqs).toHaveLength(5);
    const spec = reqs[3].spec as { type: string; axis: unknown };
    expect(spec.type).toBe('scatter'); expect(spec.axis).toEqual(['X']);
  });
  it('un appel refusé donne des données vides qui disent pourquoi (la source est introuvable, ou la lecture a échoué)', async () => {
    const out = await loadDocCharts({ charts: { data: () => Promise.reject(new Error('bc:notFound')) } }, doc);
    expect(Object.values(out).map((d) => [d.rows.length, d.error])).toEqual(Object.values(out).map(() => [0, 'notFound']));
    expect(Object.keys(out).length).toBeGreaterThan(0);
    expect(Object.values(await loadDocCharts({ charts: { data: () => Promise.reject(new Error('boom')) } }, doc)).map((d) => d.error)[0]).toBe('failed');
  });
});
