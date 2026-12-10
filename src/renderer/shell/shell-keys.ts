// Window and pane keys of Access (shell-02): the next or previous of `n` places, and F6's walk between the ribbon, the Navigation Pane,
// the document and the property sheet.
export const cycle = (n: number, i: number, dir: 1 | -1): number => (n <= 0 ? -1 : ((i + dir) % n + n) % n);

/** The regions F6 visits, in Access's order; each is where its first focusable (or selected) element is. */
const REGIONS: { root: string; target: string }[] = [
  { root: '.ribbon', target: '.rtab.is-active, .rtab' },
  { root: '.nav, .nav-rail', target: '.nitem.is-selected, .nitem, .nav-list, .nav-rail button' },
  { root: '.docs .doc:not([hidden])', target: '[data-testid="datasheet"] [tabindex="0"], input:not([disabled]), button:not([disabled]), [tabindex="0"], [tabindex]:not([tabindex="-1"])' },
  { root: '.dz-props', target: 'input:not([disabled]), select:not([disabled]), button:not([disabled])' },
];

/** Moves the focus to the next (or previous) region that exists and has something to take it; false: none. */
export function focusNextRegion(dir: 1 | -1, doc: Document = document): boolean {
  const found = REGIONS.map((r) => {
    const root = doc.querySelector<HTMLElement>(r.root);
    return { root, el: root?.querySelector<HTMLElement>(r.target) ?? null };
  });
  const here = found.findIndex((r) => r.root?.contains(doc.activeElement));
  let i = here < 0 ? (dir === 1 ? -1 : 0) : here;
  for (let step = 0; step < found.length; step++) {
    i = cycle(found.length, i, dir);
    const el = found[i]!.el;
    if (el) { el.focus(); return true; }
  }
  return false;
}
