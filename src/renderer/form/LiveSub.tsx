// A subform control in a form's Layout view: its records, as the Form view shows them (the subform's own design filled with the rows linked to
// the master's current record), instead of the design drawing. Read only, like the rest of Layout view; a subform whose design, source or link
// cannot be read, or that needs parameters, keeps the design drawing.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../bridge';
import type { SqlValue } from '../../shared/coerce';
import type { ControlDef, DesignDoc, SectionDef } from '../../shared/design/model';
import { sameName } from '../../shared/field-types';
import { SubDesign } from '../design/SubDesign';
import { useSubLook } from '../design/sub-design';
import type { DesignerHost } from '../designer/Designer';
import { selectionCriteria } from '../datasheet/filter-model';
import { twipsToPx } from '../designer/units';
import { formIo, preview } from './form-host';
import { initialView } from './views';
import { liveContent, LIVE_ROWS, type LiveData } from './live-records';
import { splitFields } from './links';
import { prop } from './run-model';

/** The rows of the subform's source that the master's record links to (every row without a link), read once per record. */
export async function loadSubRows(doc: DesignDoc, link: { master: LiveData; row: number; masterFields: string[]; childFields: string[] }): Promise<LiveData | null> {
  const ref = doc.recordSource;
  if (!ref) return null;
  const info = await api.sources.describe(ref);
  if (info.parameters.length) return null;   // Layout view asks nothing
  const filter = link.childFields.map((n, i) => {
    const child = info.fields.find((f) => sameName(f.name, n));
    const at = link.master.info.fields.findIndex((f) => sameName(f.name, link.masterFields[i] ?? ''));
    if (!child || at < 0) throw new Error('badLink');
    const v: SqlValue = link.master.rows[link.row]?.[at] ?? null;
    return { field: child.name, criteria: selectionCriteria('equals', child as never, v) };
  });
  const rows = (await api.sources.page(ref, { offset: 0, limit: LIVE_ROWS, ...(filter.length && { filter }) })).rows.slice(0, LIVE_ROWS);
  return { info, rows, notice: rows.length ? null : 'empty' };
}

export function LiveSub({ c, base, master, row, year4, style }: { c: ControlDef; base: DesignerHost; master: LiveData; row: number; year4: boolean; style: CSSProperties }) {
  const { t } = useTranslation();
  const { display } = base.sheet;
  const name = String(prop(c, 'SourceObject') ?? '').trim();
  const owner = base.sheet.owner?.name ?? '';
  const look = useSubLook('form', name, formIo, [owner]);
  const doc = look.state === 'ready' ? look.doc : null;
  const masterFields = splitFields(String(prop(c, 'LinkMasterFields') ?? '')), childFields = splitFields(String(prop(c, 'LinkChildFields') ?? ''));
  const key = `${name}|${masterFields.join(';')}|${childFields.join(';')}|${master.rows[row]?.join('\u0001')}`;
  const [data, setData] = useState<{ key: string; doc: DesignDoc; data: LiveData } | null>(null);
  useEffect(() => {
    if (!doc || masterFields.length !== childFields.length) return;
    let current = true;
    loadSubRows(doc, { master, row, masterFields, childFields }).then((d) => { if (current) setData(d ? { key, doc, data: d } : null); }, () => { if (current) setData(null); });
    return () => { current = false; };
  }, [doc, key]);   // eslint-disable-line react-hooks/exhaustive-deps -- the master's record by its key
  const unbound = t('form.unbound');
  const live = data && data.key === key && data.doc === doc ? data.data : null;
  const showing = useMemo(() => {
    if (!doc || !live) return null;
    const detail = doc.sections.find((s) => s.kind === 'detail');
    const view = initialView(doc);
    const fits = detail && detail.height > 0 ? Math.ceil(twipsToPx(c.height) / twipsToPx(detail.height)) : 1;
    const ctx = { locale: display.region.locale, lang: display.lang, ...(year4 ? { fourDigitYear: true } : {}) };
    const render = (x: ControlDef, _s: SectionDef, k: number) => {
      try {
        const v = liveContent(x, live, k, ctx);
        if (v.kind !== 'placeholder') return preview(x, display, '', v.kind === 'text' ? { text: v.text } : { checked: v.checked === true });
      } catch { /* a value that cannot be formatted: the design's preview */ }
      return preview(x, display, unbound, undefined, owner);
    };
    return { rows: view === 'single' ? 1 : Math.min(live.rows.length, fits, LIVE_ROWS), render };
  }, [doc, live, display, year4, unbound, owner, c.height]);
  const renderDesign = useMemo(() => (x: ControlDef) => preview(x, display, unbound, undefined, owner), [display, unbound, owner]);
  const label = useMemo(() => (s: SectionDef) => t(`designer.section.${s.kind}`), [t]);
  return <SubDesign kind="form" name={name} owner={owner} io={formIo} render={renderDesign} label={label} style={style} {...(showing && { live: showing })} />;
}
