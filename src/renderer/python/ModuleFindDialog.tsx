// Find and Replace in All Modules (python-12): the occurrences of a text in every module with their line, a click opens the module there; Replace All
// writes the modules that are not open in an editor (an open one holds its own unsaved text: it is named, not touched).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { moduleDefForSave, parseModuleDef } from '../../shared/python/module-def';
import { api } from '../bridge';
import type { DocTab } from '../state/app-state';
import { findMatches, replaceAll, type Match } from './module-search';
import { pythonHost } from './python-host';

export interface FindTarget { open(module: string, line: number): void; openTabs(): readonly DocTab[]; readOnly: boolean; confirm(count: number, modules: number): Promise<boolean> }
type Hit = Match & { module: string };

/** Every module's saved source, by name (the editors' unsaved text is not read: what Run and the events use is what is saved). */
async function allModules(): Promise<{ name: string; source: string; def: ReturnType<typeof parseModuleDef> }[]> {
  const names = (await api.objects.list('module')).map((o) => o.name);
  return Promise.all(names.map(async (name) => { const def = parseModuleDef((await api.objects.get('module', name)).definition); return { name, source: def.source, def }; }));
}

export function ModuleFindBody({ target, close }: { target: FindTarget; close(): void }) {
  const { t } = useTranslation();
  const [what, setWhat] = useState('');
  const [with_, setWith] = useState('');
  const [matchCase, setMatchCase] = useState(true);   // as the VBA editor's: case counts unless you say so
  const [wholeWord, setWholeWord] = useState(false);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [note, setNote] = useState('');
  const [undo, setUndo] = useState<{ name: string; def: ReturnType<typeof parseModuleDef> }[] | null>(null);   // the modules as they were before the last Replace All
  const opts = { matchCase, wholeWord };
  const find = async () => {
    const found: Hit[] = (await allModules()).flatMap((m) => findMatches(m.source, what, opts).map((x) => ({ ...x, module: m.name })));
    setHits(found);
    setNote(found.length ? t('module.findCount', { count: found.length, modules: new Set(found.map((h) => h.module)).size }) : t('module.findNone'));
  };
  const save = async (name: string, def: ReturnType<typeof parseModuleDef>, source: string): Promise<boolean> => {
    let exports = def.exports;
    try { const p = await pythonHost().exports(source); if (p.error === null) exports = p.exports; } catch { /* the engine is down: the exports are recomputed at the next save */ }
    try { return (await api.objects.save('module', name, moduleDefForSave(def, source, exports), name)).ok; } catch { return false; }
  };
  const replace = async () => {
    const open = new Set(target.openTabs().filter((x) => x.kind === 'module').map((x) => x.name.toLowerCase()));
    const plan = (await allModules()).map((m) => ({ m, r: replaceAll(m.source, what, with_, opts) })).filter((x) => x.r.count > 0);
    const todo = plan.filter((x) => !open.has(x.m.name.toLowerCase())), skipped = plan.filter((x) => open.has(x.m.name.toLowerCase())).map((x) => x.m.name);
    const total = todo.reduce((n, x) => n + x.r.count, 0);
    if (todo.length && !(await target.confirm(total, todo.length))) return;
    const done: typeof todo = [], failed: typeof todo = [];
    for (const x of todo) (await save(x.m.name, x.m.def, x.r.text) ? done : failed).push(x);
    if (done.length && pythonHost().state() !== 'off') await pythonHost().reset();
    setUndo(done.length ? done.map((x) => ({ name: x.m.name, def: x.m.def })) : null);   // one undo for all of them
    setHits(null);
    setNote([t('module.findReplaced', { count: done.reduce((n, x) => n + x.r.count, 0), modules: done.length }),
      failed.length ? t('module.findFailed', { names: failed.map((x) => x.m.name).join(', ') }) : '',
      skipped.length ? t('module.findSkipped', { names: skipped.join(', ') }) : ''].filter(Boolean).join(' '));
  };
  const undoAll = async () => {
    if (!undo) return;
    for (const u of undo) await save(u.name, u.def, u.def.source);
    if (pythonHost().state() !== 'off') await pythonHost().reset();
    setNote(t('module.findUndone', { modules: undo.length }));
    setUndo(null);
  };
  return (
    <div data-testid="module-find">
      <label>{t('module.findWhat')}<input data-testid="module-find-what" value={what} autoFocus onChange={(e) => setWhat(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') void find(); }} /></label>
      <label>{t('module.findWith')}<input data-testid="module-find-with" value={with_} onChange={(e) => setWith(e.target.value)} /></label>
      <label><input type="checkbox" data-testid="module-find-case" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> {t('module.findMatchCase')}</label>
      <label><input type="checkbox" data-testid="module-find-word" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} /> {t('module.findWholeWord')}</label>
      <div className="modal-buttons">
        <button type="button" className="btn btn-primary" data-testid="module-find-go" disabled={!what} onClick={() => void find()}>{t('module.findGo')}</button>
        <button type="button" className="btn" data-testid="module-find-replace" disabled={!what || target.readOnly} onClick={() => void replace()}>{t('module.findReplaceAll')}</button>
        {undo && <button type="button" className="btn" data-testid="module-find-undo" onClick={() => void undoAll()}>{t('module.findUndo')}</button>}
        <button type="button" className="btn" data-testid="module-find-close" onClick={close}>{t('dialog.button.cancel')}</button>
      </div>
      {note && <p role="status" data-testid="module-find-note">{note}</p>}
      {hits && hits.length > 0 && (
        <ul className="module-find-hits" data-testid="module-find-hits">
          {hits.slice(0, 500).map((h, i) => (
            <li key={i}><button type="button" className="btn-link" onClick={() => { close(); target.open(h.module, h.line); }}>
              {t('python.error.where', { module: h.module, line: h.line })}: <code>{h.text}</code></button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
