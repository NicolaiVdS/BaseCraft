// The menu of the « Click to Add » column header: the data types Access offers there, and Lookup & Relationship (the existing Lookup box).
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { FieldType, NumberSize } from '../../shared/field-types';

export interface AddChoice { type: FieldType; numberSize?: NumberSize; format?: 'percent' | 'currency'; lookup?: boolean }
const CHOICES: { key: string; choice: AddChoice }[] = [
  { key: 'shortText', choice: { type: 'shortText' } }, { key: 'longText', choice: { type: 'longText' } }, { key: 'number', choice: { type: 'number', numberSize: 'longInteger' } },
  { key: 'currency', choice: { type: 'currency' } }, { key: 'dateTime', choice: { type: 'dateTime' } }, { key: 'yesNo', choice: { type: 'yesNo' } },
  { key: 'hyperlink', choice: { type: 'hyperlink' } }, { key: 'attachment', choice: { type: 'attachment' } },
  { key: 'lookup', choice: { type: 'number', numberSize: 'longInteger', lookup: true } },
];

export function ClickToAddMenu({ at, onPick, onPaste, onClose }: { at: { x: number; y: number }; onPick(c: AddChoice): void; onPaste(): void; onClose(): void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('mousedown', down);
    return () => window.removeEventListener('mousedown', down);
  }, [onClose]);
  return (
    <div ref={ref} className="ctxmenu card" role="menu" aria-label={t('datasheet.clickToAdd')} data-testid="click-to-add-menu" style={{ left: at.x, top: at.y }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const items = [...(ref.current?.querySelectorAll<HTMLElement>('button') ?? [])];
        items[(items.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      }}>
      {CHOICES.map(({ key, choice }) => (
        <button key={key} role="menuitem" data-testid={`click-to-add-${key}`} onClick={() => onPick(choice)}>
          {key === 'lookup' ? t('datasheet.clickToAddLookup') : t(`fieldType.${key}`)}
        </button>
      ))}
      <div className="ctxmenu-sep" />
      <button role="menuitem" data-testid="click-to-add-paste" onClick={onPaste}>{t('datasheet.clickToAddPaste')}</button>
    </div>
  );
}
