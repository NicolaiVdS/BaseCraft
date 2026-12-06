// The WebSocket to the server: one JSON message per call `{id, ch, args}` and per answer `{id, ok, value | message}`, pushes `{push, value}`.
// Calls made while the socket is not open wait for it; a lost socket fails what was in flight and reconnects (then tells the page to refresh).
import { CH } from '../shared/api';
import type { Transport } from './shim';
import { hideStopping, showStopping } from './session-bar';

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
  return {
    call: (ch, args) => new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      const m = JSON.stringify({ id, ch, args });
      if (ws.readyState === 1) ws.send(m); else queue.push(m);
    }),
    on: (ch, cb) => { let s = subs.get(ch); if (!s) subs.set(ch, (s = new Set())); s.add(cb); return () => { s!.delete(cb); }; },
  };
}
