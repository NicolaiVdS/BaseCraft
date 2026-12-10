// The open list of a multivalued field, as Access draws it: one check box per line, then OK and Cancel. Self-contained: it takes the keyboard
// (arrows, Home, End move; the space bar ticks; Enter is OK; Escape is Cancel; F2 edits the list when it can), and gives back what was ticked.
// A value that left the list is at the end, ticked, until it is unticked. Used by forms and by the datasheet.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { SqlValue } from '../../../shared/coerce';
import { sameValue } from '../../../shared/multi-values';

export interface MultiLine { value: SqlValue; label: string; left: boolean }
export interface MultiValueListProps {
  lines: MultiLine[]; held: readonly SqlValue[]; readOnly: boolean; name: string; id?: string;
  editList?: () => void; onOk(values: SqlValue[]): void; onCancel(): void;
}

/** The lines of the list in the order shown, the held values that left it last. */
export function MultiValueList({ lines, held, readOnly, name, id, editList, onOk, onCancel }: MultiValueListProps) {
  const { t } = useTranslation();
  const [ticked, setTicked] = useState<SqlValue[]>(() => [...held]);
  const [active, setActive] = useState(() => Math.max(0, lines.findIndex((l) => held.some((h) => sameValue(h, l.value)))));
  const box = useRef<HTMLUListElement>(null);
  const optId = (i: number) => `${id ?? 'mv'}-opt-${i}`;
  const isTicked = (v: SqlValue) => ticked.some((x) => sameValue(x, v));
  useLayoutEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { document.getElementById(optId(active))?.scrollIntoView({ block: 'nearest' }); }, [active]);   // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (i: number) => {
    const l = lines[i];
    if (!l || readOnly) return;
    setTicked((cur) => (cur.some((x) => sameValue(x, l.value)) ? cur.filter((x) => !sameValue(x, l.value)) : [...cur, l.value]));
  };
  const ok = () => onOk(lines.filter((l) => isTicked(l.value)).map((l) => l.value));   // in the order of the list
  const onKeyDown = (e: KeyboardEvent) => {
    const last = lines.length - 1;
    const go = (i: number) => { e.preventDefault(); setActive(Math.max(0, Math.min(last, i))); };
    switch (e.key) {
      case 'ArrowDown': return go(active + 1);
      case 'ArrowUp': return go(active - 1);
      case 'Home': return go(0);
      case 'End': return go(last);
      case 'PageDown': return go(active + 10);
      case 'PageUp': return go(active - 10);
      case ' ': e.preventDefault(); toggle(active); return;
      case 'Enter': e.preventDefault(); e.stopPropagation(); if (readOnly) onCancel(); else ok(); return;
      case 'Escape': e.preventDefault(); e.stopPropagation(); onCancel(); return;
      case 'F2': if (editList) { e.preventDefault(); editList(); } return;
      default:
    }
  };
  return (
    <div className="frun-multi" data-testid={`form-multi-${name}`} onKeyDown={onKeyDown}>
      <ul ref={box} id={id} role="listbox" aria-multiselectable="true" aria-label={name} aria-readonly={readOnly || undefined} tabIndex={0}
        aria-activedescendant={lines.length ? optId(active) : undefined} className="frun-multi-rows" data-testid={`form-multi-list-${name}`}>
        {lines.map((l, i) => (
          <li key={i} id={optId(i)} role="option" aria-selected={isTicked(l.value)} data-testid={`form-multi-option-${name}-${i}`}
            title={l.left ? t('form.multi.left') : undefined} className={`frun-multi-row${i === active ? ' is-active' : ''}${l.left ? ' is-left' : ''}`}
            onMouseMove={() => { if (i !== active) setActive(i); }} onMouseDown={(e) => e.preventDefault()} onClick={() => { setActive(i); toggle(i); }}>
            <span className={`frun-multi-box${isTicked(l.value) ? ' is-on' : ''}`} aria-hidden="true">{isTicked(l.value) ? '✓' : ''}</span>
            <span className="frun-multi-label">{l.label}</span>
          </li>
        ))}
      </ul>
      {editList && !readOnly && (   // a line of its own under the items: its text wraps, nothing is cut
        <div className="frun-multi-editrow">
          <button type="button" className="frun-multi-edit" data-testid={`form-multi-edit-${name}`} tabIndex={-1} aria-keyshortcuts="F2" onMouseDown={(e) => e.preventDefault()} onClick={editList}>{t('fieldProp.editList.action')}</button>
        </div>
      )}
      <div className="frun-multi-buttons">
        <button type="button" tabIndex={-1} data-testid={`form-multi-ok-${name}`} disabled={readOnly} onMouseDown={(e) => e.preventDefault()} onClick={ok}>{t('dialog.button.ok')}</button>
        <button type="button" tabIndex={-1} data-testid={`form-multi-cancel-${name}`} onMouseDown={(e) => e.preventDefault()} onClick={onCancel}>{t('dialog.button.cancel')}</button>
      </div>
    </div>
  );
}
