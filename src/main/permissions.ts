// What the application's own window may be granted: the list of the fonts of this computer (queryLocalFonts), nothing else.
// Any other permission, any other page, and any frame (web content shown in a form) is refused.
import { APP_ORIGIN } from '../shared/python/paths';

/** `own`: the address the window was loaded from (the packaged app's origin, or the dev server's). */
export function mayUsePermission(permission: string, url: string | undefined, mainFrame: boolean, own: string[] = [APP_ORIGIN]): boolean {
  if (permission !== 'local-fonts' || !mainFrame || !url) return false;
  return own.some((o) => url === o || url.startsWith(`${o}/`));
}
