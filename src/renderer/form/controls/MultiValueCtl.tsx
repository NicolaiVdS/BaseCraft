// A combo box or list box on a multivalued field (props.MultiValues): the values are the record's, read and written through the form's records (FormRecords.editMulti).
// The combo box shows them as « b; d » and opens the list of check boxes (MultiValueList); the list box shows the check boxes at once.
import { ChevronDown } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { SqlValue } from '../../../shared/coerce';
import { checkLines, heldInOrder, sameValue, shownValues } from '../../../shared/multi-values';
import { placeList } from '../../shell/combobox-model';
import { controlEnabled } from '../run-model';
import { ctlAttrs, NO_LIST, type CtlProps } from './run-ctx';
import { MultiValueList, type MultiLine } from './MultiValueList';

/** The list's lines (its bound value and its text), with the values held that left it at the end. */
function useLines(c: CtlProps['c'], x: CtlProps['x']) {
  const list = x.lists[c.name] ?? NO_LIST;
  const m = x.snap.multi[c.name];
  const values = m?.pending ?? m?.held ?? [];
  const labelOf = (v: SqlValue): string => list.data.rows.find((r) => sameValue(r.value, v))?.display[0] ?? String(v);
  const lines = (held: readonly SqlValue[]): MultiLine[] => checkLines(list.data.rows.map((r) => r.value), held).map((l) => ({ ...l, label: labelOf(l.value) }));
  return { values, ready: m?.held != null, lines, labelOf, listValues: list.data.rows.map((r) => r.value) };
}

export function MultiComboCtl({ c, x, style }: CtlProps) {
  const { values, ready, lines, labelOf, listValues } = useLines(c, x);
  const { disabled } = controlEnabled(c, x.snap, null);
  const locked = disabled || x.other === true;
  const readOnly = c.props.Locked === true || !x.snap.editable || x.snap.busy;   // the list opens, its boxes are disabled
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({});
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const down = useRef<boolean | null>(null);
  const id = x.id(c.name);
  const attrs = ctlAttrs(c, x);
  const ev = x.events(c);
  const editItems = x.editList?.(c);   // Edit List Items, when the list is the field's and this user may change it
  const text = ready ? shownValues(heldInOrder(listValues, values), labelOf) : '';
  const isOpen = open && !locked;
  useLayoutEffect(() => {
    if (!isOpen) { down.current = null; return; }
    const place = () => {
      if (!box.current || !popup.current) return;
      const r = box.current.getBoundingClientRect();
      const p = placeList(r, innerHeight, popup.current.scrollHeight, down.current);
      const width = Math.max(180, r.width);   // as wide as the control, at least 180 px; kept inside the window at its right edge
      down.current = p.down;
      setPos({ ...p.style, minWidth: undefined, width, left: Math.max(4, Math.min(r.left, innerWidth - width - 4)) });
    };
    place();
    addEventListener('scroll', place, true);
    addEventListener('resize', place);
    return () => { removeEventListener('scroll', place, true); removeEventListener('resize', place); };
  }, [isOpen, ready]);   // `ready`: the list is drawn when its values have come, which may be after the click that opens it
  const close = () => { input.current?.focus({ preventScroll: true }); setOpen(false); };   // the focus is back at once: the next key (Escape undoes the record) goes to the control
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!locked && (e.key === 'F4' || e.key === 'ArrowDown' || (e.key === 'ArrowUp' && e.altKey)) && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); setOpen(true); return; }
    ev.onKeyDown(e);
  };
  return (
    <div ref={box} className="frun-combo frun-multi-combo" style={style}>
      <input ref={input} {...attrs} className="frun-text" value={text} readOnly disabled={disabled} spellCheck={false} autoComplete="off" role="combobox" aria-haspopup="listbox"
        aria-expanded={isOpen} aria-controls={`${id}-multi`} aria-busy={!ready || undefined} title={text || undefined}
        onKeyDown={onKeyDown} onBlur={(e) => { if ((e.relatedTarget as Element | null)?.closest?.('.frun-multi-pop')) return; /* into the list: its ref is not set yet when the list takes the focus */ setOpen(false); ev.onBlur(e); }} />
      <button type="button" className="frun-combo-toggle" tabIndex={-1} disabled={locked} data-testid={`form-ctl-${c.name}-toggle`} aria-label={x.t('app.showList')} aria-expanded={isOpen}
        aria-controls={`${id}-multi`} onMouseDown={(e) => e.preventDefault()} onClick={() => { input.current?.focus({ preventScroll: true }); setOpen(!isOpen); }}>
        <ChevronDown className="ic-sm" aria-hidden />
      </button>
      {isOpen && ready && createPortal(
        <div ref={popup} className="cbx-list frun-multi-pop" style={pos} onMouseDown={(e) => e.preventDefault()}>
          <MultiValueList id={`${id}-multi`} name={c.name} lines={lines(values)} held={values} readOnly={readOnly} {...(editItems ? { editList: () => { close(); editItems(); } } : {})}
            onOk={(v) => { x.editMulti(c, v); close(); }} onCancel={close} />
        </div>, document.body)}
    </div>
  );
}

export function MultiListCtl({ c, x, style }: CtlProps) {
  const { values, ready, lines } = useLines(c, x);
  const { disabled } = controlEnabled(c, x.snap, null);
  const readOnly = disabled || c.props.Locked === true || !x.snap.editable || x.snap.busy || x.other === true;
  const [active, setActive] = useState(0);
  const attrs = ctlAttrs(c, x);
  const ev = x.events(c);
  const all = lines(values);
  const optId = (i: number) => `${x.id(c.name)}-opt-${i}`;
  const on = (v: SqlValue) => values.some((h) => sameValue(h, v));
  const toggle = (i: number) => {
    const l = all[i];
    if (!l || readOnly) return;
    const next = on(l.value) ? values.filter((h) => !sameValue(h, l.value)) : [...values, l.value];
    x.editMulti(c, all.filter((a) => next.some((h) => sameValue(h, a.value))).map((a) => a.value));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const go = (i: number) => { e.preventDefault(); setActive(Math.max(0, Math.min(all.length - 1, i))); };
    if (e.key === 'ArrowDown') return go(active + 1);
    if (e.key === 'ArrowUp') return go(active - 1);
    if (e.key === 'Home') return go(0);
    if (e.key === 'End') return go(all.length - 1);
    if (e.key === ' ') { e.preventDefault(); toggle(active); return; }
    ev.onKeyDown(e);
  };
  return (
    <div className="frun-listbox" style={style}>
      <ul {...attrs} role="listbox" aria-multiselectable="true" className="frun-listbox-rows" aria-busy={!ready || undefined} aria-disabled={disabled || undefined} aria-readonly={readOnly || undefined}
        aria-activedescendant={all.length ? optId(Math.min(active, all.length - 1)) : undefined} onKeyDown={onKeyDown}>
        {(ready ? all : []).map((l, i) => (
          <li key={i} id={optId(i)} role="option" aria-selected={on(l.value)} data-testid={`form-option-${c.name}-${i}`} className={`frun-list-row frun-multi-row${i === active ? ' is-active' : ''}${l.left ? ' is-left' : ''}`}
            onClick={() => { setActive(i); toggle(i); }}>
            <span className={`frun-multi-box${on(l.value) ? ' is-on' : ''}`} aria-hidden="true">{on(l.value) ? '✓' : ''}</span>
            <span className="frun-multi-label">{l.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
