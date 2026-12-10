// Barre de navigation des enregistrements (bas de la feuille) : premier, précédent, numéro, suivant, dernier, nouveau, état
// du filtre (Filtré / Non filtré / Aucun filtre ; un clic l'active ou le désactive, comme dans Access).
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Funnel, FunnelX, Plus, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface Props {
  /** 0-based row of the current record (count = the new record), null when nothing is selected. */
  current: number | null;
  count: number;
  /** A query not counted yet: `count` is a lower bound, shown "200+"; the last record, or a number beyond, counts it first. */
  more?: boolean;
  canAdd: boolean;
  /** none: no criteria; on: applied; off: criteria kept, not applied. */
  filter: 'none' | 'on' | 'off';
  onGo(row: number): void;
  onNew(): void;
  onToggleFilter(): void;
  /** Why records cannot be added or changed (a query that is not updatable). */
  note?: string;
  /** A move under way (a form): the buttons' targets are counted from the record it will leave, so a press meanwhile is not
   *  taken (aria-disabled: no greying, the focus stays). ponytail: dropped, not queued; queue relative moves if a slow server needs it. */
  busy?: boolean;
  /** The form's Navigation Caption: the text before the record number (blank: « Record: »). */
  caption?: string;
}

export function NavigationBar({ current, count, more = false, canAdd, filter, onGo, onNew, onToggleFilter, note, busy = false, caption }: Props) {
  const { t } = useTranslation();
  const shown = current === null ? '' : String(current + 1);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);

  const go = () => {
    const n = Number(draft);
    if (Number.isInteger(n) && n >= 1 && count > 0) onGo((more ? n : Math.min(n, count)) - 1);
    else setDraft(shown);
  };
  const btn = (key: string, Icon: LucideIcon, row: number | null, testid?: string) => (
    <button className="iconbtn" aria-label={t(`datasheet.nav.${key}`)} title={t(`datasheet.nav.${key}`)} data-testid={testid}
      disabled={row === null || row === current} aria-disabled={busy || undefined} onClick={() => { if (!busy && row !== null) onGo(row); }}>
      <Icon className="ic" aria-hidden />
    </button>
  );
  const last = count > 0 ? (more ? Number.MAX_SAFE_INTEGER : count - 1) : null; // more: onGo counts first
  return (
    <div className="recnav" role="group" aria-label={t('datasheet.nav.region')}>
      <span className="lbl" aria-hidden>{caption || t('datasheet.nav.label')}</span>
      {btn('first', ChevronFirst, last === null ? null : 0)}
      {btn('prev', ChevronLeft, current !== null && current > 0 ? Math.min(current, count) - 1 : null)}
      <span className="recpos">
        <input data-testid="nav-record-input" aria-label={t('datasheet.nav.current')} inputMode="numeric" value={draft}
          onChange={(e) => setDraft(e.target.value)} onBlur={() => setDraft(shown)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); go(); }
            else if (e.key === 'Escape') { e.preventDefault(); setDraft(shown); }
          }} />
        <span>{t('datasheet.nav.of')}&nbsp;<span data-testid="nav-record-count">{more ? `${count}+` : count}</span></span>
      </span>
      {btn('next', ChevronRight, current === null ? (last === null ? null : 0) : current + 1 < count + (more ? 1 : 0) ? current + 1 : null)}
      {btn('last', ChevronLast, last)}
      <button className="iconbtn" aria-label={t('datasheet.nav.new')} title={t('datasheet.nav.new')} data-testid="nav-new" disabled={!canAdd} aria-disabled={busy || undefined} onClick={() => { if (!busy) onNew(); }}>
        <Plus className="ic" aria-hidden />
      </button>
      <button className={`recnav-filter${filter === 'on' ? ' is-on' : ''}`} data-testid="nav-filtered" aria-pressed={filter === 'on'}
        disabled={filter === 'none'} title={t('datasheet.nav.filter.toggle')} onClick={onToggleFilter}>
        {filter === 'none' ? <FunnelX className="ic ic-sm" aria-hidden /> : <Funnel className="ic ic-sm" aria-hidden />}
        {t(`datasheet.nav.filter.${filter}`)}
      </button>
      {note && <span className="recnav-note muted" data-testid="nav-readonly">{note}</span>}
      <span className="sr-only" role="status">
        {current === null ? '' : current >= count ? t('datasheet.nav.positionNew') : t('datasheet.nav.position', { current: current + 1, count })}
      </span>
    </div>
  );
}
