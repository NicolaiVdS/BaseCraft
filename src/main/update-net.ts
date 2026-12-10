// The one place that reaches the network for the update notice: Electron's net (the system's proxy settings), no cookie, redirects
// decided by getJson (update-check.ts), never followed on their own.
import { net } from 'electron';
import type { RequestLike } from './update-check';

export const netOpen = (url: string): RequestLike =>
  net.request({ url, method: 'GET', redirect: 'manual', credentials: 'omit', useSessionCookies: false }) as unknown as RequestLike;
