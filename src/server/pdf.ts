// PDF of a report by a headless Chromium (G4): the same document the desktop prints (renderDocumentHtml), the same page rules (A4, the document's @page, no margin), the same
// embedded fonts (src/shared/fonts, served from the built client's fonts/ folder). Chromium is the administrator's: BaseCraft ships none.
// The page is as locked as the desktop's print window (src/main/report-print.ts): a virtual origin whose only answers are the document and an allowlist of font files, every other
// request refused before it leaves the machine (no network, no file://, no other origin), a policy that runs no script, scripts disabled, a fresh browser context per job.
// The driver is the DevTools protocol, two ways to reach a Chromium: a child process we start (`chromium`, over a pipe: local and dev) or a Chromium that runs elsewhere, in a
// container of its own with no secrets and no network (`chromiumUrl`, a WebSocket: the production layout). One connection per job: a job that hangs or crashes ends its own
// connection (and with it its browser context, or its process), never another job.
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import { chown, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import WebSocket from 'ws';
import { resolvePrintRequest } from '../main/print-doc';

/** The virtual origin of a job's document. `.invalid` never resolves; Chromium also runs with every other host mapped to nothing. */
export const PRINT_ORIGIN = 'http://bc-print.invalid';
const PREFIX = `${PRINT_ORIGIN}/doc/`;
/** The document's policy: fonts of the virtual origin and pictures inlined as data: only; no script, frame, form, base or connection; sandboxed. */
export const PRINT_CSP = `default-src 'none'; style-src 'unsafe-inline'; font-src ${PRINT_ORIGIN}; img-src data:; base-uri 'none'; form-action 'none'; sandbox`;
const FONT_CHECK = 'Promise.all([...document.fonts].map(f => f.load().catch(() => null))).then(() => document.fonts.ready)'
  + '.then(() => [...document.fonts].filter(f => f.status !== "loaded").map(f => f.family))';
/** What a pipe may hold unread, and the longest URL kept in the list of refused requests. */
const MAX_PENDING = 256 * 1024 ** 2;
const MAX_KEPT_URL = 200;
const PROFILE_PREFIX = 'bcweb-chromium-';

export interface PdfRequest { html: string; landscape: boolean }
export interface PdfRenderer {
  render(r: PdfRequest): Promise<Buffer>;
  /** Ends every job and every browser we started, and waits for their profiles to be removed. */
  close(): Promise<void>;
  /** Test seam: the URLs the page asked for and that were refused (cut to 200 characters). */
  readonly blocked: readonly string[];
}
export interface PdfOptions {
  /** Path of a Chromium or chrome-headless-shell executable we start for each job (pipe). */
  chromium?: string;
  /** Or a Chromium already running elsewhere: `ws://host:port` (its /json/version is asked for the browser endpoint) or a full `ws://host:port/devtools/browser/<id>`. Wins over `chromium`. */
  chromiumUrl?: string;
  /** The folder of the embedded font files (the built client's fonts/). */
  fontsDir: string;
  /** Seconds a job may take, loading and printing (60). */
  timeoutSeconds?: number;
  /** Root user in a container: Chromium's own sandbox cannot start there. Acceptable only inside a sidecar container (cap-drop ALL, read-only root, no egress). */
  noSandbox?: boolean;
  /** Linux: run the Chromium we start as this unprivileged user (the server must be allowed to: root, or the same user). */
  uid?: number; gid?: number;
  /** Pages and bytes of one PDF (500, 100 MB): beyond, the job is refused (`bc:webRefused|tooLarge`). */
  maxPages?: number; maxBytes?: number;
  /** Test seam: the process just started. */
  onSpawn?: (p: ChildProcess) => void;
}

/** What the page's requests get: the document, a font of the allowlist (read from fontsDir), or a refusal. */
export async function answerFor(url: string, docs: ReadonlyMap<string, string>, fontsDir: string): Promise<{ status: number; type: string; body: Buffer } | null> {
  if (url.startsWith('data:')) return null; // a picture inlined in the document: no network, passes
  const r = resolvePrintRequest(url, docs, PREFIX);
  if (r?.kind === 'doc') return { status: 200, type: 'text/html; charset=utf-8', body: Buffer.from(r.html, 'utf8') };
  if (r?.kind === 'font') { try { return { status: 200, type: 'font/ttf', body: await readFile(join(fontsDir, r.file)) }; } catch { /* missing: refused, the font check reports it */ } }
  return { status: 404, type: 'text/plain', body: Buffer.alloc(0) };
}

type Json = Record<string, unknown>;
type Msg = { method: string; params: Json; sessionId?: string };
const printFailed = () => new Error('bc:printFailed');

/** A DevTools connection. `write` sends one message; `kill` ends the other side at once. Once dead (an error, garbage, the process gone, `close`) every call rejects. */
class Cdp {
  private id = 0;
  private pending = new Map<number, { resolve(v: Json): void; reject(e: Error): void }>();
  private listeners = new Set<(m: Msg) => void>();
  dead: Error | null = null;
  /** Rejects when the connection is lost (a wait for an event must not outlive it). */
  readonly died: Promise<never>;
  private onDied!: (e: Error) => void;
  constructor(private readonly write: (s: string) => void, private readonly kill: () => void) {
    this.died = new Promise<never>((_, reject) => { this.onDied = reject; });
    this.died.catch(() => undefined);
  }
  /** One message from the browser. Anything that is not JSON ends the connection and the browser (it is not speaking the protocol). */
  receive(raw: string): void {
    let m: { id?: number; result?: Json; error?: { message: string }; method?: string; params?: Json; sessionId?: string };
    try { m = JSON.parse(raw); } catch { this.close(); return; }
    if (m.id !== undefined) { const p = this.pending.get(m.id); this.pending.delete(m.id); if (m.error) p?.reject(new Error(m.error.message)); else p?.resolve(m.result ?? {}); }
    else if (m.method) for (const l of this.listeners) l({ method: m.method, params: m.params ?? {}, ...(m.sessionId ? { sessionId: m.sessionId } : {}) });
  }
  send(method: string, params: Json = {}, sessionId?: string): Promise<Json> {
    if (this.dead) return Promise.reject(this.dead);
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); } catch { this.close(); }
    });
  }
  on(l: (m: Msg) => void): () => void { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  /** The other side is gone (or never was): the calls waiting fail now. */
  fail(e: Error): void { this.dead ??= e; this.onDied(this.dead); for (const p of this.pending.values()) p.reject(this.dead); this.pending.clear(); }
  close(): void { this.fail(printFailed()); try { this.kill(); } catch { /* already gone */ } }
}

/** One connection: the protocol over it, and what ends it for good (`dispose` resolves once the process is gone and its profile removed). */
interface Link { cdp: Cdp; dispose(): Promise<void> }

/** The environment of the Chromium we start: nothing of the server's (its secrets, its database password) reaches it. */
export function scrubbedEnv(profile: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  if (platform === 'win32') return { SystemRoot: env.SystemRoot ?? '', windir: env.windir ?? '', PATH: env.PATH ?? '', TEMP: profile, TMP: profile, USERPROFILE: profile, APPDATA: profile, LOCALAPPDATA: profile };
  return { PATH: env.PATH ?? '/usr/bin:/bin', HOME: profile, TMPDIR: profile, LANG: env.LANG ?? 'C.UTF-8' };
}

/** Profile folders a crashed server left (older than an hour): removed at start. */
export async function sweepProfiles(now = Date.now(), dir = tmpdir()): Promise<void> {
  for (const n of await readdir(dir).catch(() => [] as string[])) {
    if (!n.startsWith(PROFILE_PREFIX)) continue;
    const p = join(dir, n);
    if (await stat(p).then((s) => now - s.mtimeMs > 3_600_000, () => false)) await rm(p, { recursive: true, force: true }).catch(() => undefined);
  }
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(printFailed()), ms); t.unref();
  p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

async function openPipe(o: PdfOptions): Promise<Link> {
  const profile = await mkdtemp(join(tmpdir(), PROFILE_PREFIX));
  let proc: ChildProcess | undefined;
  let cdp!: Cdp;
  let gone: () => void = () => undefined;
  const exited = new Promise<void>((r) => { gone = r; });
  const dispose = async () => { cdp?.close(); proc?.kill('SIGKILL'); if (proc) await Promise.race([exited, new Promise((r) => setTimeout(r, 5000).unref())]); await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }) .catch(() => undefined); }; // retries: on Windows the helper processes of a killed Chromium release their files a moment after it
  try {
    if (o.uid !== undefined) await chown(profile, o.uid, o.gid ?? o.uid);
    proc = spawn(o.chromium!, ['--headless', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
      '--disable-sync', '--disable-component-update', '--disable-features=Translate,MediaRouter', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>', '--mute-audio', '--hide-scrollbars', '--host-resolver-rules=MAP * ~NOTFOUND', `--user-data-dir=${profile}`,
      '--remote-debugging-pipe', ...(o.noSandbox ? ['--no-sandbox'] : []), 'about:blank'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], env: scrubbedEnv(profile), ...(o.uid !== undefined ? { uid: o.uid, gid: o.gid ?? o.uid } : {}) });
    const p = proc;
    p.once('exit', gone); p.once('error', gone);
    o.onSpawn?.(p);
    const to = p.stdio[3] as NodeJS.WritableStream, from = p.stdio[4] as NodeJS.ReadableStream;
    cdp = new Cdp((s) => { if (!to.writable) throw printFailed(); to.write(`${s}\0`); }, () => { p.kill('SIGKILL'); });
    // an error or an end on a pipe, or the process going away, must never be an uncaught exception: every call waiting fails instead
    for (const s of [to, from]) s.on('error', () => cdp.close());
    from.on('close', () => cdp.fail(printFailed()));
    p.on('error', () => cdp.close());
    p.once('exit', () => cdp.fail(printFailed()));
    const dec = new StringDecoder('utf8');
    let buf = '', scanned = 0;
    from.on('data', (d: Buffer) => {
      buf += dec.write(d);
      if (buf.length > MAX_PENDING) { buf = ''; scanned = 0; cdp.close(); return; } // a browser that sends more than it should
      for (let i = buf.indexOf('\0', scanned); i >= 0; i = buf.indexOf('\0', scanned)) { const m = buf.slice(0, i); buf = buf.slice(i + 1); scanned = 0; cdp.receive(m); }
      scanned = buf.length;
    });
    await withTimeout(cdp.send('Browser.getVersion'), 15_000); // the browser answers: the pipe works
    return { cdp, dispose };
  } catch (e) { await dispose(); throw e; }
}

async function openSocket(o: PdfOptions): Promise<Link> {
  const u = new URL(o.chromiumUrl!);
  let endpoint = o.chromiumUrl!;
  if (u.pathname === '/' || u.pathname === '') {
    // Chromium refuses a Host header that is not an IP address or localhost (a DNS rebinding guard): ask as localhost. (fetch cannot set Host.)
    const v = await withTimeout(new Promise<{ webSocketDebuggerUrl?: string }>((resolve, reject) => { http.get({ host: u.hostname, port: u.port || 80, path: '/json/version', headers: { host: 'localhost' } }, (r) => { let d = ''; r.setEncoding('utf8'); r.on('data', (x) => { d += x; if (d.length > 65536) r.destroy(); }); r.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } }); r.on('error', reject); }).on('error', reject); }), 10_000);
    if (!v.webSocketDebuggerUrl) throw printFailed();
    endpoint = v.webSocketDebuggerUrl.replace(/^(wss?:\/\/)[^/]+/, `$1${u.host}`); // the address we reached it by, not the one it believes in
  }
  const ws = new WebSocket(endpoint, { maxPayload: MAX_PENDING, perMessageDeflate: false, headers: { Host: 'localhost' } });
  const cdp = new Cdp((s) => ws.send(s), () => ws.terminate());
  ws.on('message', (d) => cdp.receive(String(d)));
  ws.on('error', () => cdp.close());
  ws.on('close', () => cdp.fail(printFailed()));
  const dispose = async () => { cdp.close(); };
  try { await withTimeout(new Promise<void>((resolve, reject) => { ws.once('open', () => resolve()); ws.once('error', reject); }), 10_000); await withTimeout(cdp.send('Browser.getVersion'), 10_000); return { cdp, dispose }; } catch (e) { await dispose(); throw e; }
}

export function createPdfRenderer(o: PdfOptions): PdfRenderer {
  const blocked: string[] = [];
  const live = new Set<Link>();
  const timeoutMs = (o.timeoutSeconds ?? 60) * 1000;
  const maxPages = o.maxPages ?? 500, maxBytes = o.maxBytes ?? 100 * 1024 ** 2;
  void sweepProfiles();

  async function job({ cdp }: Link, r: PdfRequest): Promise<Buffer> {
    const id = randomUUID();
    const docs = new Map([[id, r.html]]);
    const { browserContextId } = (await cdp.send('Target.createBrowserContext', { disposeOnDetach: true })) as { browserContextId: string };
    try {
      const { targetId } = (await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId })) as { targetId: string };
      const { sessionId } = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId: string };
      const off = cdp.on((m) => {
        if (m.sessionId !== sessionId || m.method !== 'Fetch.requestPaused') return;
        const rid = m.params.requestId as string, url = (m.params.request as { url: string }).url;
        void (async () => {
          const a = await answerFor(url, docs, o.fontsDir);
          if (a === null) return void cdp.send('Fetch.continueRequest', { requestId: rid }, sessionId).catch(() => undefined);
          if (a.status !== 200) { if (blocked.length < 100) blocked.push(url.slice(0, MAX_KEPT_URL)); return void cdp.send('Fetch.failRequest', { requestId: rid, errorReason: 'BlockedByClient' }, sessionId).catch(() => undefined); }
          const headers = [{ name: 'content-type', value: a.type }, { name: 'access-control-allow-origin', value: '*' }, ...(a.type.startsWith('text/html') ? [{ name: 'content-security-policy', value: PRINT_CSP }] : [])];
          void cdp.send('Fetch.fulfillRequest', { requestId: rid, responseCode: 200, responseHeaders: headers, body: a.body.toString('base64') }, sessionId).catch(() => undefined);
        })();
      });
      // a document that sends its page elsewhere (a meta refresh): the job ends, whatever is then on screen is not the report
      let away = false;
      const watch = cdp.on((m) => { if (m.sessionId === sessionId && m.method === 'Page.frameNavigated') { const f = m.params.frame as { url: string; parentId?: string }; if (!f.parentId && f.url !== 'about:blank' && f.url !== PREFIX + id) away = true; } });
      try {
        await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);
        await cdp.send('Page.enable', {}, sessionId);
        await cdp.send('Emulation.setScriptExecutionDisabled', { value: true }, sessionId);
        const loaded = new Promise<void>((resolve) => { const stop = cdp.on((m) => { if (m.sessionId === sessionId && m.method === 'Page.loadEventFired') { stop(); resolve(); } }); });
        await cdp.send('Page.navigate', { url: PREFIX + id }, sessionId);
        await Promise.race([loaded, cdp.died]);
        if (away) throw printFailed();
        // the font check runs in a world of its own (the document's own world stays untouched, and nothing it holds is visible to the check)
        const frameId = ((await cdp.send('Page.getFrameTree', {}, sessionId)) as { frameTree: { frame: { id: string } } }).frameTree.frame.id;
        const { executionContextId } = (await cdp.send('Page.createIsolatedWorld', { frameId, worldName: 'bc-fonts' }, sessionId)) as { executionContextId: number };
        const missing = ((await cdp.send('Runtime.evaluate', { expression: FONT_CHECK, contextId: executionContextId, awaitPromise: true, returnByValue: true }, sessionId)) as { result?: { value?: unknown } }).result?.value;
        if (!Array.isArray(missing) || missing.length) throw new Error('bc:fontMissing');
        const pdf = (await cdp.send('Page.printToPDF', { landscape: r.landscape, printBackground: true, preferCSSPageSize: true, paperWidth: 8.27, paperHeight: 11.69, pageRanges: `1-${maxPages + 1}`,
          marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 }, sessionId)) as { data: string };
        if (away) throw printFailed();
        if ((pdf.data.length * 3) / 4 > maxBytes) throw new Error('bc:webRefused|tooLarge');
        const out = Buffer.from(pdf.data, 'base64');
        if ((out.toString('latin1').match(/\/Type\s*\/Page[^s]/g)?.length ?? 0) > maxPages) throw new Error('bc:webRefused|tooLarge');
        return out;
      } finally { off(); watch(); }
    } finally {
      await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
    }
  }

  return {
    blocked,
    async render(r) {
      let link: Link | undefined, timedOut = false;
      const timer = setTimeout(() => { timedOut = true; link?.cdp.close(); }, timeoutMs); // this job's connection (and browser, or context) only
      timer.unref();
      try {
        const opening = o.chromiumUrl ? openSocket(o) : openPipe(o);
        link = await opening;
        live.add(link);
        if (timedOut) throw printFailed();
        return await job(link, r);
      } catch (e) {
        if (!timedOut && e instanceof Error && e.message.startsWith('bc:')) throw e;
        if (!timedOut) console.error('pdf', e);
        throw printFailed();
      } finally {
        clearTimeout(timer);
        if (link) { live.delete(link); await link.dispose(); }
      }
    },
    async close() { await Promise.all([...live].map((l) => l.dispose())); },
  };
}
