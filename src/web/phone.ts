// The web client on a phone (web-03). Layout is src/web/phone.css (a narrow window or a coarse pointer); this is the little behaviour CSS cannot do:
// the Navigation Pane is a menu (hidden at the start, a tap on an object opens it and closes the menu), and a field that takes the focus is brought clear of the keyboard.
const narrow = (): boolean => window.matchMedia('(max-width: 700px)').matches;

export function installPhone(doc: Document = document): void {
  // the document the base starts with has the whole screen: the pane is hidden each time it appears, until the person has touched the page (the application shows it again once its
  // session is read, after the first time it was shown: a single hide at the first appearance was undone)
  let touched = false;
  for (const ev of ['pointerdown', 'keydown']) doc.addEventListener(ev, () => { touched = true; }, { capture: true });
  new MutationObserver(() => {
    const hide = doc.querySelector<HTMLElement>('[data-testid="nav-hide"]');
    if (hide && !touched && narrow()) hide.click();
  }).observe(doc.body, { childList: true, subtree: true });
  doc.addEventListener('click', (e) => {
    if (!narrow()) return;
    const item = (e.target as Element | null)?.closest('.nav [data-testid^="nav-item-"]');
    if (!item) return;
    item.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));   // a tap opens (the desktop's double click); with single-click mode on it already did, and this does nothing
    setTimeout(() => doc.querySelector<HTMLElement>('[data-testid="nav-hide"]')?.click(), 0);
  });
  doc.addEventListener('focusin', (e) => {
    const t = e.target as HTMLElement | null;
    if (!t || !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || !narrow()) return;
    setTimeout(() => t.scrollIntoView({ block: 'center', inline: 'nearest' }), 350);   // after the keyboard has resized the visual viewport
  });
}
