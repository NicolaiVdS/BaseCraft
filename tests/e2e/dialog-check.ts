// The layout rules every dialog keeps (batch 27), as one function run in the page:
//   a no horizontal scroll bar on the dialog      b title and button row stay in view      c a button's label is whole, on one line
//   d a dialog is never a strip                   e nothing cut, outside or overlapping; a cut text has its tooltip
// `checkDialogs` is used by the permanent spec (dialogs-fit.spec.ts); `installDialogCheck` by launchApp when BASECRAFT_DIALOG_CHECK
// names a file: every dialog that appears, and every change of its content, is looked at and its faults are appended there (JSON lines).
import { appendFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

export interface DialogFault { dialog: string; lang: string; size: string; theme: string; rule: 'a' | 'b' | 'c' | 'd' | 'e'; what: string }

/** Runs in the page. Returns the faults of every open dialog (the top one: the queue shows one). */
export function inPage(): DialogFault[] {
  const out: DialogFault[] = [];
  // what may scroll sideways inside its own frame: a data grid or preview, a long text (SQL, a file's lines)
  const SCROLLS = '.iw-grid-wrap, [class*="grid"], [class*="preview"], pre, textarea, .cm-editor, .cm-scroller';
  const modal = [...document.querySelectorAll<HTMLElement>('.modal, .owin-modal')].pop();   // the top one
  if (!modal) return out;
  const lang = document.documentElement.lang || '?';
  const theme = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'system-dark' : 'light');
  const size = `${innerWidth}x${innerHeight}`;
  const title = modal.querySelector('.modal-title, h2')?.textContent?.trim().slice(0, 40) ?? '';
  const first = modal.querySelector('[data-testid]:not([data-testid="modal"])')?.getAttribute('data-testid') ?? '';
  const dialog = `${first || '(plain)'} | ${title}`;
  const add = (rule: DialogFault['rule'], what: string) => out.push({ dialog, lang, size, theme, rule, what });
  const box = modal.getBoundingClientRect();
  const name = (e: Element) => `${e.tagName.toLowerCase()}${e.getAttribute('data-testid') ? `[${e.getAttribute('data-testid')}]` : e.className && typeof e.className === 'string' ? `.${e.className.split(' ')[0]}` : ''}`;
  const visible = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && !(e.closest('details:not([open])') && !e.closest('summary')); };
  // a
  if (modal.scrollWidth > modal.clientWidth + 1) add('a', `dialog scrolls sideways ${modal.scrollWidth} > ${modal.clientWidth}`);
  for (const e of modal.querySelectorAll<HTMLElement>('*')) {
    if (!visible(e)) continue;
    const cs = getComputedStyle(e);
    if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && !e.matches(SCROLLS) && e.scrollWidth > e.clientWidth + 1) add('a', `inner horizontal scroll ${name(e)} ${e.scrollWidth} > ${e.clientWidth}`);
  }
  // b: the dialog inside the window; the title and the last button row in view at the top and at the bottom of the scroll
  if (box.bottom > innerHeight + 1 || box.right > innerWidth + 1 || box.left < -1 || box.top < -1) add('b', `dialog outside the window ${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.right)},${Math.round(box.bottom)}`);
  const rows = [...modal.querySelectorAll<HTMLElement>('.modal-buttons')].filter(visible);
  const buttons = rows[rows.length - 1];
  const titleEl = modal.querySelector<HTMLElement>('.modal-title');
  const was = modal.scrollTop;
  for (const top of [0, 1e6]) {
    modal.scrollTop = top;
    const m = modal.getBoundingClientRect();
    if (titleEl && titleEl.getBoundingClientRect().top < m.top - 1) add('b', `title out of view when scrolled to ${top ? 'bottom' : 'top'}`);
    if (buttons && (buttons.getBoundingClientRect().bottom > m.bottom + 1 || buttons.getBoundingClientRect().top < m.top)) add('b', `buttons out of view when scrolled to ${top ? 'bottom' : 'top'}`);
  }
  modal.scrollTop = was;
  // c
  for (const b of modal.querySelectorAll<HTMLElement>('button, .btn')) {
    if (!visible(b) || !b.textContent?.trim()) continue;
    // each text of the button on its own: a flex row of several texts (a name, a count) is one line of several pieces
    const br = b.getBoundingClientRect();
    let most = 0, sticks = false, texts = 0;
    const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent?.trim()) continue;
      texts++;
      const r = document.createRange();
      r.selectNodeContents(n);
      const rects = [...r.getClientRects()].filter((x) => x.width > 0);
      most = Math.max(most, new Set(rects.map((x) => Math.round(x.top / 4))).size);
      if (rects.some((x) => x.right > br.right + 0.5 || x.left < br.left - 0.5)) sticks = true;
    }
    const lines = { size: texts > 1 && b.matches('.choice, [class*="card"]') ? 1 : most };   // a card button (a name and its note) may wrap its note
    if (lines.size > 1) add('c', `label on ${lines.size} lines: "${b.textContent.trim().slice(0, 30)}" (${name(b)})`);
    else if (sticks || b.scrollWidth > b.clientWidth + 1) add('c', `label sticks out: "${b.textContent.trim().slice(0, 30)}" (${name(b)})`);
  }
  // d: a dialog of its own content is not a strip; an empty list or table body is not a few pixels
  const isPlain = !!modal.querySelector(':scope > .modal-message, :scope > .modal-field') && !modal.querySelector(':scope > div:not(.modal-buttons)');
  if (!isPlain && box.height < 150) add('d', `dialog is a strip ${Math.round(box.height)} px`);
  for (const l of modal.querySelectorAll<HTMLElement>('ul, ol, select[size], [role="listbox"], [role="tree"], [role="grid"], [class*="-list"], [class*="list-"]')) {
    if (!visible(l) || l.closest('.modal-buttons')) continue;
    const empty = !l.querySelector('li, option, [role="option"], [role="row"], [role="treeitem"], tr') && !l.textContent?.trim();
    if (empty && l.getBoundingClientRect().height < 60) add('d', `empty list is ${Math.round(l.getBoundingClientRect().height)} px: ${name(l)}`);
  }
  // e: outside the frame, cut without a tooltip, overlapping controls, columns away from their header
  const controls: HTMLElement[] = [];
  const clipped = (e: Element) => { for (let p = e.parentElement; p && p !== modal; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return true; return false; };
  const stuck = new Set<Element>();   // one report per branch: the outermost element that sticks out
  for (const e of modal.querySelectorAll<HTMLElement>('*')) {
    if (!visible(e)) continue;
    const r = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    if (cs.position !== 'fixed' && (r.right > box.right + 0.5 || r.left < box.left - 0.5) && !clipped(e) && ![...stuck].some((s) => s.contains(e))) {
      stuck.add(e);
      add('e', `sticks out of the dialog ${name(e)} ${Math.round(r.right)} > ${Math.round(box.right)}`);
    }
    if ((cs.overflow !== 'visible' || cs.textOverflow === 'ellipsis') && e.scrollWidth > e.clientWidth + 1 && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll' && e.children.length === 0 && !e.matches('input, select, textarea')) {
      if (!e.getAttribute('title') && !e.parentElement?.getAttribute('title') && !e.closest('[title]')) add('e', `text cut without tooltip ${name(e)} "${(e.textContent ?? '').slice(0, 30)}"`);
    }
    if (e.matches('button, input:not([type=hidden]), select, textarea')) controls.push(e);
  }
  for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {
    const a = controls[i].getBoundingClientRect(), b = controls[j].getBoundingClientRect();
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (w > 2 && !!controls[i].closest(".modal-buttons") === !!controls[j].closest(".modal-buttons") && h > 2 && !controls[i].contains(controls[j]) && !controls[j].contains(controls[i])) add('e', `controls overlap ${name(controls[i])} and ${name(controls[j])}`);
  }
  for (const t of modal.querySelectorAll('table')) {
    const hs = [...t.querySelectorAll<HTMLElement>('thead th')].filter(visible);
    const r1 = t.querySelector('tbody tr');
    const cs = r1 ? [...r1.children].filter((c): c is HTMLElement => visible(c)) : [];
    if (hs.length && hs.length === cs.length) hs.forEach((h, k) => { if (Math.abs(h.getBoundingClientRect().left - cs[k].getBoundingClientRect().left) > 2) add('e', `column ${k} not under its header (${name(t)})`); });
  }
  return out;
}

export async function checkDialogs(page: Page): Promise<DialogFault[]> {
  return page.evaluate(inPage);
}

/** Installed by launchApp when BASECRAFT_DIALOG_CHECK = a file path. */
export async function installDialogCheck(page: Page, file: string): Promise<() => Promise<void>> {
  await page.evaluate((src) => {
    const w = window as unknown as { __dlgFaults: unknown[]; __dlgSeen: Set<string> };
    w.__dlgFaults = [];
    w.__dlgSeen = new Set();
    const run = new Function(`return (${src})`)() as () => Array<{ dialog: string; lang: string; size: string; theme: string; rule: string; what: string }>;
    let timer: ReturnType<typeof setTimeout> | undefined;
    new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        for (const f of run()) {
          const k = `${f.dialog}|${f.lang}|${f.size}|${f.theme}|${f.rule}|${f.what.replace(/\d+/g, '#')}`;
          if (!w.__dlgSeen.has(k)) { w.__dlgSeen.add(k); w.__dlgFaults.push(f); }
        }
      }, 150);
    }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  }, inPage.toString());
  const drain = async () => {
    const faults = await page.evaluate(() => { const w = window as unknown as { __dlgFaults: unknown[] }; return w.__dlgFaults.splice(0); }).catch(() => []);
    for (const f of faults) appendFileSync(file, JSON.stringify(f) + '\n');
  };
  const timer = setInterval(() => void drain(), 400);
  timer.unref();
  return async () => { clearInterval(timer); await drain(); };
}
