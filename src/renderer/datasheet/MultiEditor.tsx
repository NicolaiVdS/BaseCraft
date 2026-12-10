// Glide's editor for a multivalued column: the cell stays in sight (its text « b; d » and its arrow) and the form's list of check boxes (MultiValueList) opens under it,
// above it when there is no room below, at most one and a half times the column wide, kept inside the window. OK gives the values ticked as the cell's
// edit (an encoded list, datasheet-multi.ts); Cancel, or Escape, leaves the cell as it was.
import type { ProvideEditorCallbackResult, ProvideEditorComponent, TextCell } from '@glideapps/glide-data-grid';
import { ChevronDown } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { checkLines, heldInOrder, shownValues } from '../../shared/multi-values';
import { MultiValueList } from '../form/controls/MultiValueList';
import { encodeHeld, labelOf, type MultiCell, type SheetMulti } from './datasheet-multi';

export function multiEditor(m: SheetMulti, editList: { open(): void; disabled(): boolean } | null): ProvideEditorCallbackResult<TextCell> {
  const Editor: ProvideEditorComponent<TextCell> = ({ value, onFinishedEditing }) => {
    const cell = value as MultiCell;
    const held = cell.held ?? [];
    const lines = checkLines(m.rows.map((r) => r.value), held).map((l) => ({ ...l, label: labelOf(m, l.value) }));
    const text = shownValues(heldInOrder(m.rows.map((r) => r.value), held), (v) => labelOf(m, v));
    const box = useRef<HTMLDivElement>(null);
    const head = useRef<HTMLDivElement>(null);
    const [place, setPlace] = useState<{ up: boolean; shift: number; lift: number }>({ up: false, shift: 0, lift: 0 });
    useLayoutEffect(() => {
      const r = box.current!.getBoundingClientRect(), h = head.current!.offsetHeight;
      const up = r.bottom > innerHeight - 4 && r.top - (r.height - h) >= 4;   // no room below, room above: the cell at the bottom, the list over it
      const shift = Math.min(0, innerWidth - 4 - r.right);                    // at the right edge of the window: moved left
      setPlace({ up, lift: up ? r.height - h : 0, shift: shift + (r.left + shift < 4 ? 4 - (r.left + shift) : 0) });
    }, []);
    const style: CSSProperties = { transform: `translate(${place.shift}px, ${-place.lift}px)` };
    return (
      <div ref={box} className={`ds-multi${place.up ? ' is-up' : ''}`} data-testid="multi-editor" style={style}>
        <div ref={head} className="ds-multi-head" aria-hidden="true"><span className="ds-multi-text">{text}</span><ChevronDown className="ic-sm" /></div>
        <div className="ds-multi-pop">
          <MultiValueList name={m.name} lines={lines} held={held} readOnly={!!cell.readonly}
            {...(editList && !editList.disabled() ? { editList: () => { onFinishedEditing(undefined); editList.open(); } } : {})}
            onOk={(v) => onFinishedEditing({ ...value, data: encodeHeld(v) }, [0, 0])} onCancel={() => onFinishedEditing(undefined)} />
        </div>
      </div>
    );
  };
  return { editor: Editor };
}
