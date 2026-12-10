// Les boîtes de l'onglet Format (Access) : Objet et Format montrent leur valeur et ouvrent leur liste (un bouton dessiné en boîte) ;
// Police et Taille se modifient sur place : Entrée applique, un choix dans la liste aussi, Échap rend la valeur d'avant ;
// ensuite le focus retourne à la surface de création. Ce qu'elles montrent et font vient du commandState de la vue (BoxState).
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { ComboBox } from './ComboBox';
import { registerBoxFlush, type BoxState, type RibbonCommand } from './ribbon-model';

/** The design surface (a form's or a report's canvas), to give the focus back after a box. */
export function focusSurface(): void {
  [...document.querySelectorAll<HTMLElement>('.dz-canvas, .rl')].find((e) => e.offsetParent)?.focus({ preventScroll: true });
}

export function RibbonBox(p: { c: RibbonCommand; label: string; enabled: boolean; title?: string; state?: BoxState; expanded: boolean; onOpen(e: MouseEvent<HTMLElement>): void }) {
  const { c, label, state } = p;
  const { t } = useTranslation();
  const id = useId();
  const [draft, setDraftState] = useState<string | null>(null);   // the text being typed; null: the value shown by the selection
  const draftRef = useRef<string | null>(null);   // the same, read by blur and flush before a render
  const bound = useRef<((text: string) => void) | undefined>(undefined);   // the selection the text was typed for
  const setDraft = (d: string | null) => { if (d !== null && draftRef.current === null) bound.current = state?.bind?.() ?? state?.apply; draftRef.current = d; setDraftState(d); };
  /** Applies the draft when it is valid (to the selection it was typed for), then drops it. */
  const leave = (): boolean => {
    const d = draftRef.current;
    draftRef.current = null; setDraftState(null);
    if (d === null || state?.valid?.(d) === false || !bound.current) return false;
    bound.current(d);
    return true;
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  useEffect(() => registerBoxFlush(() => leaveRef.current()), []);
  const typing = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  if (c.box === 'select') {
    return (
      <button type="button" data-testid={`cmd-${c.id}`} data-cmd={c.id} className="rbox rbox-select" title={p.title} disabled={!p.enabled}
        aria-label={state?.value ? `${label}: ${state.value}` : label} aria-haspopup={c.popup === 'dialog' ? 'dialog' : 'menu'} aria-expanded={p.expanded} onClick={p.onOpen}>
        <span className="rbox-text">{state?.value}</span><ChevronDown className="rcaret" aria-hidden />
      </button>
    );
  }
  const done = () => { draftRef.current = null; setDraftState(null); focusSurface(); };
  const note = draft !== null ? state?.note?.(draft) : null;
  const r = note ? box.current?.getBoundingClientRect() : undefined;
  return (
    <div ref={box} className="rbox rbox-combo" data-cmd={c.id} title={p.title}
      onInputCapture={() => { typing.current = true; }}
      onFocusCapture={(e) => { if (e.target instanceof HTMLInputElement) e.target.select(); }}
      onKeyDownCapture={(e) => { if (e.key === 'Escape') done(); }}   // the value shown before; the list, if open, closes by its own key
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (draft !== null && state?.valid?.(draft) === false) return;   // stays, with its note
          if (draft !== null) bound.current?.(draft);
          done();
        }
        if (e.key !== 'Tab') e.stopPropagation();   // Delete, arrows, Ctrl+B, Ctrl+Z… belong to the box, never to the designer
      }}
      onBlur={() => { leave(); }}>
      <ComboBox id={id} testId={`cmd-${c.id}`} label={label} named disabled={!p.enabled} value={draft ?? state?.value ?? ''}
        options={state?.optionList ?? (state?.options ?? []).map((o, i) => ({ id: `o${i}`, label: o }))} describedBy={note ? `${id}-note` : undefined}
        onChange={(s) => { if (typing.current) { typing.current = false; setDraft(s); } else { state?.apply?.(s); done(); } }} />
      {note && r && createPortal(<div id={`${id}-note`} role="status" className="rbox-note" data-testid={`cmd-${c.id}-note`} style={{ left: r.left, top: r.bottom + 2 }}>{t(note.key, note.params)}</div>, document.body)}
    </div>
  );
}
