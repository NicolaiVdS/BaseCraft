// A label's HyperlinkAddress clicked in Form view (D3). The address came from the base's author, so it is checked here and again in the
// main process (http:, https: or mailto: only), and the user is asked before each address is opened for the first time.
import { objectLink, safeUrl } from '../../shared/hyperlink';
import { currentShell } from '../macro/macro-shell';
import { contentBlocked } from '../shell/Banners';
import type { ControlDef } from '../../shared/design/model';
import { api } from '../bridge';
import type { ModalApi } from '../shell/Modal';

/** The addresses the user agreed to open since the app started. ponytail: asked once per address for the whole session, trusted base or not
 *  (a stricter rule than trust.ts, which governs active content); remember per base if it proves tiresome. */
const agreed = new Set<string>();

/** Opens `address` in the system browser or mail client; false when it was refused (not a web or mail address) or declined. */
export async function openHyperlink(modal: ModalApi, address: string): Promise<boolean> {
  const url = safeUrl(address);
  if (url === null) { await modal.confirm({ titleKey: 'dialog.errorTitle', messageKey: 'hyperlink.invalid', buttons: ['ok'] }); return false; }
  if (!agreed.has(url)) {
    if (await modal.confirm({ titleKey: 'ribbon.cmd.hyperlink', messageKey: 'hyperlink.open', params: { url }, buttons: ['yes', 'no'], defaultButton: 'no' }) !== 'yes') return false;
    agreed.add(url);
  }
  await api.app.openHyperlink(url);
  return true;
}

/** A label's, a command button's or an image's link (Address and Sub Address, trimmed); null: it has none. */
export function linkOf(c: ControlDef): { address: string; sub: string } | null {
  if (c.kind !== 'label' && c.kind !== 'commandButton' && c.kind !== 'image') return null;
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const address = s(c.props.HyperlinkAddress), sub = s(c.props.HyperlinkSubAddress);
  return address || sub ? { address, sub } : null;
}

/** Follows a control's link: opening is active content, so nothing happens (but the banner) while content is not enabled. A web or mail
 *  address goes through openHyperlink (the one check, asked once per address); an empty Address with « Form X » in the Sub Address opens
 *  that object of the base. A file address is not opened (a base's author must not start a program). */
export async function followLink(modal: ModalApi, link: { address: string; sub: string }): Promise<boolean> {
  const sh = currentShell();
  if (!sh || !sh.contentEnabled()) { contentBlocked(); return false; }
  const obj = objectLink(link.address, link.sub);
  if (obj) return (await sh.dispatch({ type: 'open', kind: obj.kind, name: obj.name, mode: obj.kind === 'table' || obj.kind === 'query' ? 'datasheet' : 'run' })) !== false;
  return openHyperlink(modal, link.sub && safeUrl(link.address) !== null && !link.address.includes('#') ? `${link.address}#${link.sub}` : link.address);
}
