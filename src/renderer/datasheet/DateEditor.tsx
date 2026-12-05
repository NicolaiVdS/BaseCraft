// Glide cell editor of a Date/Time field (Show Date Picker = For dates): the text box and, at its right, a calendar button.
// A picked day replaces the day of the text and keeps its time. Enter, Tab and Esc stay Glide's (glide-keyboard acts on any editor).
import type { ProvideEditorCallbackResult, ProvideEditorComponent, TextCell } from '@glideapps/glide-data-grid';
import { CalendarDays } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FieldDef } from '../../shared/field-types';
import { pickedText, pickerDay } from '../form/date-picker';
import { editText } from './datasheet-cells';
import { takeFirstChar } from './glide-keyboard';

const editors = new Map<string, ProvideEditorCallbackResult<TextCell>>();

/** Glide's editor for a date field; one component per locale and field (Glide keeps it while the cell is edited). */
export function dateEditor(fd: FieldDef, locale: string): ProvideEditorCallbackResult<TextCell> {
  const key = `${locale}|${fd.name}|${JSON.stringify(fd.props)}`;
  if (!editors.has(key)) {
    const Editor: ProvideEditorComponent<TextCell> = ({ value, onChange, initialValue }) => {
      const { t } = useTranslation();
      const [text, setText] = useState(() => (initialValue !== undefined ? takeFirstChar() ?? initialValue : value.data));
      const input = useRef<HTMLInputElement>(null);
      const date = useRef<HTMLInputElement>(null);
      const change = (next: string) => { setText(next); onChange({ ...value, data: next }); };
      // Layout effect, as MaskedEditor: it runs before the mutation observers of glide-keyboard (editCellFrom, openEditorWith)
      // that place the caret and apply a typed key afterwards.
      useLayoutEffect(() => {
        if (initialValue !== undefined) onChange({ ...value, data: text });   // the typed key is the entry
        const el = input.current!;
        el.setSelectionRange(el.value.length, el.value.length);
      }, []);   // eslint-disable-line react-hooks/exhaustive-deps
      const openCalendar = () => {
        const d = date.current!;
        d.value = pickerDay(text, locale);
        try { d.showPicker(); } catch { /* not allowed without a user gesture */ }
      };
      return (
        <div className="ds-date">
          <input ref={input} autoFocus className="ds-mask-input" data-testid="date-editor" spellCheck={false} autoComplete="off" value={text}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => { if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); openCalendar(); } }} />   {/* Access: Alt+Down opens the calendar */}
          <button type="button" className="ds-date-btn" tabIndex={-1} data-testid="date-editor-calendar" aria-label={t('app.showCalendar')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={openCalendar}>
            <CalendarDays className="ic-sm" aria-hidden />
          </button>
          <input ref={date} type="date" className="ds-date-hidden" tabIndex={-1} aria-hidden data-ds-hidden data-testid="date-editor-date"
            onChange={(e) => {
              if (!e.target.value) return;
              const picked = pickedText(e.target.value, text, locale);
              change(editText(fd, picked.length === 10 ? `${picked} 00:00:00` : picked, locale));
              input.current?.focus({ preventScroll: true });
            }} />
        </div>
      );
    };
    editors.set(key, { editor: Editor });
  }
  return editors.get(key);
}
