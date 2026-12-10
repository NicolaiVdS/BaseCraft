// Zone de liste : role="listbox" à sélection simple, les colonnes visibles à leurs largeurs, sans en-têtes ; ↑/↓ et ←/→ (Origine, Fin)
// et le clic choisissent la ligne, dont la valeur liée va au champ.
import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { controlEnabled, prop } from '../run-model';
import { LIST_MAX, listWindow } from '../row-source';
import { beyondRows } from './run-ctx';
import { columns } from './ComboBoxCtl';
import { ctlAttrs, fieldOf, hasLabel, listChoose, listCurrent, NO_LIST, type CtlProps } from './run-ctx';

export function ListBoxCtl({ c, x, style }: CtlProps) {
  const list = x.lists[c.name] ?? NO_LIST;
  const { rows } = list.data;
  const b = fieldOf(c, x);
  const { disabled, readOnly } = controlEnabled(c, x.snap, b?.f ?? null);
  const multi = prop(c, 'MultiSelect') === 'extended' ? 'extended' : prop(c, 'MultiSelect') === 'simple' ? 'simple' : null;   // Multi Select: rows picked, no single value
  const picked = x.picks[c.name] ?? [];
  const cursor = useRef(0), anchor = useRef(0);   // the row with the focus rectangle, and where a Shift range starts
  const { row: single } = listCurrent(c, x);
  const row = multi ? cursor.current : single;
  const [start, end] = listWindow(rows.length, row, !!x.other);   // another row of Continuous Forms: a few rows, not thousands each
  const id = x.id(c.name);
  const beyond = beyondRows(c, x, row);
  useEffect(() => { if (beyond !== undefined) x.valueRow?.(c.name, beyond); }, [beyond, rows.length]);   // eslint-disable-line react-hooks/exhaustive-deps
  const optId = (i: number) => `${id}-opt-${i}`;
  const ev = x.events(c);
  // a new list (a requery): nothing is picked any more
  useEffect(() => { if (multi && x.picks[c.name]?.length) x.setPicks(c.name, []); cursor.current = 0; anchor.current = 0; }, [rows]);   // eslint-disable-line react-hooks/exhaustive-deps
  const range = (a: number, b: number) => Array.from({ length: Math.abs(a - b) + 1 }, (_, k) => Math.min(a, b) + k);
  /** Access's rules: Simple toggles the row; Extended picks only it, Ctrl toggles it, Shift picks the range from the anchor (Ctrl+Shift adds it). */
  const pick = (i: number, how: { ctrl?: boolean; shift?: boolean }) => {
    if (disabled || readOnly || i < 0 || i >= rows.length) return;
    const has = picked.includes(i);
    if (multi === 'simple' || (multi === 'extended' && how.ctrl && !how.shift)) { x.setPicks(c.name, has ? picked.filter((r) => r !== i) : [...picked, i]); anchor.current = i; }
    else if (how.shift) x.setPicks(c.name, how.ctrl ? [...picked, ...range(anchor.current, i)] : range(anchor.current, i));
    else { x.setPicks(c.name, [i]); anchor.current = i; }
    cursor.current = i;
  };
  const multiKeys = (e: KeyboardEvent) => {
    const last = rows.length - 1;
    const to = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? Math.min(cursor.current + 1, last) : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? Math.max(cursor.current - 1, 0)
      : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
    if (e.key === ' ' && rows.length) { e.preventDefault(); const i = cursor.current, has = picked.includes(i); if (multi === 'extended' && !e.ctrlKey && !e.shiftKey) pick(i, {}); else x.setPicks(c.name, e.shiftKey ? range(anchor.current, i) : has ? picked.filter((r) => r !== i) : [...picked, i]); return; }
    if (to === null || e.altKey || !rows.length) { ev.onKeyDown(e); return; }
    e.preventDefault();
    if (multi === 'extended' && !e.ctrlKey) pick(to, { shift: e.shiftKey });   // the arrows pick; Ctrl+arrow only moves the rectangle
    else { cursor.current = to; x.setPicks(c.name, picked); document.getElementById(optId(to))?.scrollIntoView({ block: 'nearest' }); }
  };
  const choose = (i: number) => { if (!disabled && !readOnly && i !== row) x.update(c, () => listChoose(c, x, i, rows[i].display[0] ?? '')); };
  useEffect(() => { if (row >= 0) document.getElementById(optId(row))?.scrollIntoView({ block: 'nearest' }); }, [row]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (multi) { multiKeys(e); return; }
    const to = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? Math.min(row + 1, rows.length - 1) : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? Math.max(row - 1, 0)
      : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
    if (to === null || e.altKey || e.ctrlKey || !rows.length) { ev.onKeyDown(e); return; }
    e.preventDefault();
    choose(to);
  };
  return (
    <div className="frun-listbox" style={style}>
      {list.data.heads && <div className="frun-list-row frun-list-heads" aria-hidden="true" data-testid={`form-list-heads-${c.name}`}>{columns(list.data.heads, list.data.widths)}</div>}
      <div {...ctlAttrs(c, x)} role="listbox" className="frun-listbox-rows" {...(hasLabel(c, x) ? { 'aria-labelledby': `${id}-label` } : {})} aria-activedescendant={row >= 0 ? optId(row) : undefined} {...(multi ? { 'aria-multiselectable': true } : {})}
        aria-disabled={disabled || undefined} aria-readonly={readOnly || undefined} onKeyDown={onKeyDown}
        onScroll={(e) => { const t = e.currentTarget; if (list.truncated && t.scrollTop + t.clientHeight >= t.scrollHeight - 40) x.moreRows?.(c.name); }}>
        {rows.slice(start, end).map((r, k) => { const i = start + k; return (
          <div key={i} id={optId(i)} role="option" aria-selected={multi ? picked.includes(i) : i === row} aria-label={r.display.join(' ')} data-testid={`form-option-${c.name}-${i}`}
            className={`frun-list-row${(multi ? picked.includes(i) : i === row) ? ' is-selected' : ''}${multi && i === row ? ' is-cursor' : ''}`}
            onClick={(e: MouseEvent) => (multi ? pick(i, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey }) : choose(i))}>
            {columns(r.display, list.data.widths)}
          </div>
        ); })}
      </div>
      {list.truncated && <div className="frun-list-note" data-testid={`form-list-truncated-${c.name}`}>{x.t('form.list.truncated', { count: LIST_MAX })}</div>}
    </div>
  );
}
