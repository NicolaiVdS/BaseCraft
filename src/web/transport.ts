// The WebSocket to the server: one JSON message per call `{id, ch, args}` and per answer `{id, ok, value | message}`, pushes `{push, value}`.
// Calls made while the socket is not open wait for it; a lost socket fails what was in flight and reconnects (then tells the page to refresh).
import { CH } from '../shared/api';
import type { Transport } from './shim';
import { hideStopping, showStopping } from './session-bar';

const isTooLarge = (e: unknown): boolean => e instanceof Error && e.message === 'bc:tooLarge';
/** The list in the arguments of a call that answers for each of its items: the first files of records, the pictures of a form. */
const LIST_AT: Record<string, number> = { attFaces: 2, resourcesGet: 0 };
/** A page the server refused for its size (bc:tooLarge) is asked again in two halves, each in halves again if need be, down to one row; the halves are joined: the rows, their keys, and the rest of the first. Lists of pictures too. */
export async function inHalves(send: (ch: string, args: unknown[]) => Promise<unknown>, ch: string, args: unknown[]): Promise<unknown> {
  try { return await send(ch, args); } catch (e) {
    const at = LIST_AT[ch], list = at === undefined ? undefined : args[at];
    if (isTooLarge(e) && at !== undefined && Array.isArray(list) && list.length > 1) {
      const half = (l: unknown[]) => inHalves(send, ch, args.map((x, i) => (i === at ? l : x)));
      const a = await half(list.slice(0, list.length >> 1)), b = await half(list.slice(list.length >> 1));
      return Array.isArray(a) ? [...a, ...(b as unknown[])] : { ...(a as object), ...(b as object) };
    }
    const r = args[1] as { offset?: number; limit?: number; rowids?: unknown[] } | null | undefined;
    if (!isTooLarge(e) || (ch !== 'rowsPage' && ch !== 'sourcesPage') || !r || typeof r !== 'object') throw e;
    const by = (rest: Record<string, unknown>) => [args[0], { ...r, ...rest }, ...args.slice(2)];
    let a: unknown[], b: unknown[];
    if (Array.isArray(r.rowids) && r.rowids.length > 1) { const h = r.rowids.length >> 1; a = by({ rowids: r.rowids.slice(0, h) }); b = by({ rowids: r.rowids.slice(h) }); }
    else if (typeof r.offset === 'number' && typeof r.limit === 'number' && r.limit > 1) { const h = r.limit >> 1; a = by({ limit: h }); b = by({ offset: r.offset + h, limit: r.limit - h }); }
    else throw e;
    const first = (await inHalves(send, ch, a)) as { rows: unknown[]; rowids?: unknown[] };
    const second = (await inHalves(send, ch, b)) as { rows: unknown[]; rowids?: unknown[] };
    return { ...first, rows: [...first.rows, ...second.rows], ...(first.rowids ? { rowids: [...first.rowids, ...(second.rowids ?? [])] } : {}) };
  }
}

export function wsTransport(url: string, makeSocket: (u: string) => WebSocket = (u) => new WebSocket(u)): Transport {
  let ws: WebSocket;
  let seq = 0, retry = 0;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const queue: string[] = [];
  const subs = new Map<string, Set<(v: unknown) => void>>();
  const emit = (ch: string, v: unknown) => subs.get(ch)?.forEach((cb) => cb(v));
  let wasOpen = false, stopping = false;
  const connect = () => {
    ws = makeSocket(url);
    ws.onopen = () => { if (stopping) { hideStopping(); location.assign('/login'); return; } retry = 0; for (const m of queue.splice(0)) ws.send(m); if (wasOpen) emit(CH.baseDataChanged, null); wasOpen = true; };
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number; ok?: boolean; value?: unknown; message?: string; push?: string };
      if (m.push !== undefined) { if (m.push === 'openFailed') console.error('BaseCraft server: the base did not open', m.value); else if (m.push === 'serverStopping') { stopping = true; showStopping(); } else emit(m.push, m.value); return; }
      const p = pending.get(m.id!); pending.delete(m.id!);
      if (m.ok) p?.resolve(m.value); else p?.reject(new Error(m.message));
    };
    ws.onclose = (e?: CloseEvent) => {
      // the desktop stopped serving: as soon as the address answers again (a later start), the page goes to the sign-in, the banner with it
      if (stopping) void fetch('/healthz').then(() => { hideStopping(); location.assign('/login'); }, () => undefined);
      // signed out or expired (4401), or refused before it ever opened: if the server no longer knows this login, show the sign-in page
      if (e?.code === 4401 || !wasOpen) void fetch('/api/me').then((r) => { if (r.status === 401) location.assign('/login'); }, () => undefined);
      for (const p of pending.values()) p.reject(new Error('bc:serverError|connection|Connection to the server lost'));
      pending.clear();
      setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
    };
  };
  connect();
  const send = (ch: string, args: unknown[]) => new Promise<unknown>((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    const m = JSON.stringify({ id, ch, args });
    if (ws.readyState === 1) ws.send(m); else queue.push(m);
  });
  return {
    call: (ch, args) => inHalves(send, ch, args),
    on: (ch, cb) => { let s = subs.get(ch); if (!s) subs.set(ch, (s = new Set())); s.add(cb); return () => { s!.delete(cb); }; },
  };
}
