// Contrôle onglet : role="tablist" ; chaque page (Pages ?? []) montre les contrôles dont PageIndex est le sien (absent : la première).
// Les sous-formulaires des autres pages restent chargés, cachés.
import { useContext, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { twipsToPx } from '../../designer/units';
import type { ControlDef } from '../../../shared/design/model';
import { pictureKey, resolvePicture } from '../../../shared/pictures';
import { useResource } from '../../design/resources';
import { Caption } from '../Caption';
import { prop } from '../run-model';
import { pagePropsOf } from '../../designer/tab-pages';
import { HiddenPage, tipOf, type CtlProps } from './run-ctx';

/** A page's Picture, before its caption on the tab. */
export function PagePicture({ look }: { look: Record<string, unknown> | undefined }) {
  const key = pictureKey({ PictureType: look?.PictureType, Picture: look?.Picture });
  const data = useResource(key);
  const src = resolvePicture({ PictureType: look?.PictureType, Picture: look?.Picture }, data === undefined || key === undefined ? {} : { [key]: data });
  return src ? <img src={src} alt="" className="frun-tabpic" draggable={false} /> : null;
}

export function TabCtl({ c, x, style, renderChild }: CtlProps & { renderChild(k: ControlDef, origin: ControlDef): ReactNode }) {
  const look = pagePropsOf(c);   // the page objects: Visible, Enabled, ControlTipText (Name and Caption are the designer's and the macros')
  const usable = (i: number) => look[i]?.Visible !== false && look[i]?.Enabled !== false;
  // the page shown: the one chosen when it can be used, else the first that can; none: no page, no control shown
  const chosen = x.pages[c.name] ?? 0;
  const page = usable(chosen) ? chosen : look.findIndex((_, i) => usable(i));
  const hidden = useContext(HiddenPage);   // this tab control itself on a page not shown
  /** Another page: the subforms of the page left are saved first (the focus leaves them); refused, the page stays (data safety). */
  const setPage = async (i: number): Promise<boolean> => {
    if (i === page) return true;
    if (x.sub && !(await x.sub.leavePage(c.name, page))) return false;
    x.setPage(c.name, i);
    void x.raise('OnChange', c.name);
    return true;
  };
  const ev = x.events(c);   // the strip is the tab control's stop in the tab order
  const tabStyle = String(prop(c, 'Style')), whole = prop(c, 'Enabled') === false;
  const fixedW = Number(prop(c, 'TabFixedWidth')) || 0, fixedH = Number(prop(c, 'TabFixedHeight')) || 0;
  const tabLook: CSSProperties = { ...(fixedW > 0 ? { width: twipsToPx(fixedW), flex: 'none' } : {}), ...(fixedH > 0 ? { height: twipsToPx(fixedH) } : {}) };
  const v = prop(c, 'Pages');
  const pages = Array.isArray(v) ? v.map(String) : [];
  const id = x.id(c.name);
  const keys = (e: KeyboardEvent) => {
    const n = pages.length;
    const step = (from: number, d: number) => { for (let k = 1; k <= n; k++) { const j = (from + d * k + n * n) % n; if (usable(j)) return j; } return null; };
    const next = e.key === 'ArrowRight' ? step(page, 1) : e.key === 'ArrowLeft' ? step(page, -1) : e.key === 'Home' ? step(-1, 1) : e.key === 'End' ? step(n, -1) : null;
    if (next === null || !n) return;
    e.preventDefault();
    void setPage(next).then((ok) => { if (ok) document.getElementById(`${id}-tab-${next}`)?.focus(); });
  };
  return (
    <div className="frun-tabs" style={style} data-testid={`form-ctl-${c.name}`} data-ctl={c.name} {...tipOf(c)}>
      <div role="tablist" aria-label={c.name} className={`frun-tabstrip${tabStyle === 'buttons' ? ' is-buttons' : ''}${prop(c, 'MultiRow') === true ? ' is-multirow' : ''}`} hidden={tabStyle === 'none'} onFocus={ev.onFocus} onBlur={ev.onBlur} onKeyDown={(e) => { keys(e); if (!e.defaultPrevented) ev.onKeyDown(e); }}>
        {pages.map((p, i) => look[i]?.Visible === false ? null : (
          <button key={i} type="button" role="tab" id={`${id}-tab-${i}`} aria-selected={i === page} aria-controls={`${id}-panel`} tabIndex={i === page && x.stops.has(c.name) ? 0 : -1}
            disabled={whole || look[i]?.Enabled === false} style={tabLook} title={typeof look[i]?.ControlTipText === 'string' ? look[i]!.ControlTipText as string : undefined} data-testid={`form-tab-${c.name}-${i}`} onClick={() => void setPage(i)}><PagePicture look={look[i]} /><Caption text={p} /></button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${page}`}>
        {(c.children ?? []).map((k) => {
          const on = (typeof k.props.PageIndex === 'number' ? k.props.PageIndex : 0) === page;
          // a subform stays loaded while its page is not shown, as in Access: the form's code finds it there (its On Load, its On Current), and it is
          // found as it was left (its record, what its code wrote). Hidden, it does not follow the master's moves (each would read it again, one after
          // another over a slow link): it reads them once its page shows, or when code reaches it (formOf)
          if (k.kind === 'subform') return <div key={k.name} style={{ display: on ? 'contents' : 'none' }}><HiddenPage.Provider value={hidden || !on}>{renderChild(k, c)}</HiddenPage.Provider></div>;
          return on ? renderChild(k, c) : null;
        })}
      </div>
    </div>
  );
}
