// A font field: the list of every font (theme's, bundled, this computer's) and a free name. A pick, Enter or leaving the field applies it.
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isFontName } from '../../shared/fonts';
import { useSystemFamilies } from '../system-fonts';
import { ComboBox } from './ComboBox';
import { fontChoices } from './font-options';

/** `auto`: the label of an extra first choice standing for "no font of its own" (commits ''). `onRefuse`: told of a name that cannot be a font (the page can say so); the field goes back to the stored one. */
export function FontBox({ testId, label, value, auto, onCommit, onRefuse }: { testId: string; label: string; value: string; auto?: string; onCommit(font: string): void; onRefuse?(text: string): void }) {
  const { t } = useTranslation();
  const id = useId();
  const installed = useSystemFamilies();
  const shown = value || auto || '';
  const [draft, setDraft] = useState(shown);
  const typing = useRef(false);
  useEffect(() => { setDraft(shown); }, [shown]);
  const commit = (text: string) => {
    const s = text.trim();
    if (auto !== undefined && (s === '' || s === auto)) { if (value !== '') onCommit(''); setDraft(auto); return; }
    if (!isFontName(s)) { onRefuse?.(s); setDraft(shown); return; }
    if (s !== value) onCommit(s);
    setDraft(s);
  };
  const options = fontChoices([], installed, t);
  return (
    <div onInputCapture={() => { typing.current = true; }} onBlur={() => commit(draft)}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(draft); } }}>
      <ComboBox id={id} testId={testId} label={label} named value={draft} options={auto === undefined ? options : [{ id: 'auto', label: auto }, ...options]}
        onChange={(s) => { if (typing.current) setDraft(s); else { setDraft(s); commit(s); } typing.current = false; }} />
    </div>
  );
}
