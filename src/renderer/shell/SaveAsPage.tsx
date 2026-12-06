// File › Save As, laid out as Access's « Enregistrer sous » page: file types on the left, the choices of the selected type on the right,
// one Save As button under them. Save Database As: the BaseCraft file, Save for runtime (Access's Make ACCDE) and Back Up Database.
// Save Object As: a copy of the open (or selected) object under a new name; Access's « as Report » conversion does not exist here.
import { Archive, Database, FileOutput, Globe, Play, Save } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

export type SaveChoice = 'basecraft' | 'runtime' | 'web' | 'backup' | 'accdb';
interface Props {
  hasBase: boolean;
  /** The object Save Object As acts on (the open document, else the selected object); null: none. */
  objectName: string | null;
  onSaveDatabase(choice: SaveChoice): void;
  onSaveObject(): void;
}

export function SaveAsPage(p: Props) {
  const { t } = useTranslation();
  const [type, setType] = useState<'database' | 'object'>('database');
  const [choice, setChoice] = useState<SaveChoice>('basecraft');
  const run = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (type === 'object') run.current?.focus(); }, [type]);   // the Object page has no list: the focus goes to its button
  const choices: { id: SaveChoice; Icon: typeof Save; advanced: boolean }[] = [
    { id: 'basecraft', Icon: Database, advanced: false }, { id: 'runtime', Icon: Play, advanced: true }, { id: 'web', Icon: Globe, advanced: true }, { id: 'backup', Icon: Archive, advanced: true }, { id: 'accdb', Icon: FileOutput, advanced: true },
  ];
  // arrow keys move through the choices of the list, as Access's page
  const arrows = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); p.onSaveDatabase(choice); return; }   // as a double-click
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = choices.findIndex((c) => c.id === choice);
    const n = choices[(i + (e.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length]!;
    setChoice(n.id);
    document.querySelector<HTMLElement>(`[data-testid="saveas-${n.id}"]`)?.focus();
  };
  const row = (c: (typeof choices)[number]) => (
    <button key={c.id} type="button" role="radio" aria-checked={choice === c.id} data-testid={`saveas-${c.id}`} tabIndex={choice === c.id ? 0 : -1}
      className={`bs-choice${choice === c.id ? ' is-active' : ''}`} onClick={() => setChoice(c.id)} onDoubleClick={() => p.onSaveDatabase(c.id)} onKeyDown={arrows}>
      <c.Icon className="ic" aria-hidden />
      <span className="bs-choice-text"><span className="bs-choice-name">{t(`backstage.saveAsPage.${c.id}`)}</span><span className="muted">{t(`backstage.saveAsPage.${c.id}Desc`)}</span></span>
    </button>
  );
  return (
    <section className="bs-panel bs-saveas" data-testid="saveas-page">
      <h1>{t('backstage.saveAs')}</h1>
      <div className="bs-saveas-body">
        <div className="bs-saveas-types">
          <h2>{t('backstage.saveAsPage.fileTypes')}</h2>
          <button type="button" data-testid="saveas-type-database" className={`bs-item${type === 'database' ? ' is-active' : ''}`} aria-current={type === 'database' || undefined} onClick={() => setType('database')}>
            <Database className="ic" aria-hidden /><span>{t('backstage.saveAsPage.saveDatabase')}</span>
          </button>
          <button type="button" data-testid="saveas-type-object" className={`bs-item${type === 'object' ? ' is-active' : ''}`} aria-current={type === 'object' || undefined} onClick={() => setType('object')}>
            <Save className="ic" aria-hidden /><span>{t('backstage.saveAsPage.saveObject')}</span>
          </button>
        </div>
        <div className="bs-saveas-choices">
          {type === 'database' ? (
            <div role="radiogroup" aria-label={t('backstage.saveAsPage.saveDatabase')}>
              <h2>{t('backstage.saveAsPage.dbTypes')}</h2>
              {row(choices[0]!)}
              <h2>{t('backstage.saveAsPage.advanced')}</h2>
              {choices.filter((c) => c.advanced).map(row)}
            </div>
          ) : (
            <div>
              <h2>{t('backstage.saveAsPage.objectTypes')}</h2>
              <p className="muted" data-testid="saveas-object-name">{p.objectName === null ? t('backstage.saveAsPage.noObject') : t('backstage.saveAsPage.objectDesc', { name: p.objectName })}</p>
            </div>
          )}
          <button type="button" ref={run} className="btn btn-primary" data-testid="saveas-run" disabled={!p.hasBase || (type === 'object' && p.objectName === null)}
            onClick={() => (type === 'database' ? p.onSaveDatabase(choice) : p.onSaveObject())}>{t('backstage.saveAsPage.button')}</button>
        </div>
      </div>
    </section>
  );
}
