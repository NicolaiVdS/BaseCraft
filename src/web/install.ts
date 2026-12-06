// Installs window.basecraft before the renderer's modules run (bridge.ts reads and enumerates it at load: a plain object, complete).
import shape from 'virtual:bc-shape';
import { buildApi, type BrowserEnv } from './shim';
import { wsTransport } from './transport';
import { printHtmlIn } from './outputs';

const store = (): Storage | null => { try { return window.localStorage; } catch { return null; } }; // blocked storage: settings last for the page only
const memory = new Map<string, string>();
const env: BrowserEnv = {
  get: (k) => { try { return store()?.getItem(k) ?? memory.get(k) ?? null; } catch { return memory.get(k) ?? null; } },
  set: (k, v) => { memory.set(k, v); try { store()?.setItem(k, v); } catch { /* kept in memory */ } },
  language: navigator.language || 'en-US',
  e2e: new URLSearchParams(location.search).has('bc-e2e'),
  openUrl: (u) => { window.open(u, '_blank', 'noopener,noreferrer'); },
  clipboard: navigator.clipboard ?? { readText: async () => '', writeText: async () => undefined },
  edit: (cmd) => { document.execCommand(cmd); },
  http: (url, init) => fetch(url, { credentials: 'same-origin', ...init }),
  printHtml: (html) => printHtmlIn(document, html),
  printPage: () => { window.print(); },
  saveFile: (name, data) => {
    const url = URL.createObjectURL(new Blob([data as BlobPart], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
};
(window as unknown as { basecraft: unknown }).basecraft = buildApi(shape, wsTransport(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`), env);
