// Property sheet of a field list (Access: right-click > Properties): its Alias, editable (the query's SQL follows), and its Source,
// read-only. An alias the query already uses, or an empty one, is refused: the box goes back to the current alias.
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function ListPropertiesPanel({ alias, source, disabled, taken, onAlias }: {
  alias: string; source: string; disabled: boolean; taken(name: string): boolean; onAlias(to: string): void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const [text, setText] = useState(alias);
  useEffect(() => setText(alias), [alias]);
  const commit = () => {
    const v = text.trim();
    if (v && v !== alias && !taken(v)) onAlias(v); else setText(alias);
  };
  return (
    <section className="qd-props" data-testid="list-props" aria-label={t('query.ctx.sheetTitle')}>
      <div className="fprops-head">{t('query.ctx.sheetTitle')}</div>
      <div className="plist">
        <div className="prow"><label htmlFor={uid + 'alias'}>{t('query.ctx.alias')}</label>
          <div className="pval"><input id={uid + 'alias'} data-testid="list-props-alias" spellCheck={false} disabled={disabled} value={text}
            onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} /></div></div>
        <div className="prow"><label htmlFor={uid + 'source'}>{t('query.ctx.source')}</label>
          <div className="pval"><input id={uid + 'source'} data-testid="list-props-source" readOnly value={source} /></div></div>
      </div>
    </section>
  );
}
