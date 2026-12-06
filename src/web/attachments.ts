// Attachments in the browser (G3): the bytes travel on an HTTP download route, never on the socket. A file read or saved is a download, which the browser keeps as a file
// (the server never shows it inline). There is no upload on the web: attAdd is refused by the server.

export interface AttachmentEnv {
  /** The page's own fetch (injected under test). */
  http: (url: string, init?: RequestInit) => Promise<Response>;
  /** Hands a file to the user (a download link). */
  saveFile: (name: string, data: Uint8Array) => void;
}
type Cell = [table: unknown, field: unknown, rowid: unknown];
const path = ([t, f, r]: Cell) => `/api/attachment/${encodeURIComponent(String(t))}/${encodeURIComponent(String(f))}/${encodeURIComponent(String(r))}`;
const fail = async (res: Response): Promise<never> => {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  throw new Error(body?.error?.startsWith('bc:') ? body.error : 'bc:serverError|internal|Internal server error');
};
/** The name the server gave (Content-Disposition filename*). */
const nameOf = (res: Response): string => {
  const m = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('content-disposition') ?? '');
  try { return m ? decodeURIComponent(m[1]!) : 'attachment'; } catch { return 'attachment'; }
};

export function attachmentCalls(env: AttachmentEnv, list: (c: Cell) => Promise<{ id: number }[]>): Record<string, (...a: any[]) => Promise<unknown>> {
  const read = async (c: Cell, id: unknown): Promise<{ name: string; data: Uint8Array }> => {
    const res = await env.http(`${path(c)}/${encodeURIComponent(String(id))}`);
    if (!res.ok) return fail(res);
    return { name: nameOf(res), data: new Uint8Array(await res.arrayBuffer()) };
  };
  const save = async (c: Cell, id: unknown) => { const f = await read(c, id); env.saveFile(f.name, f.data); };
  return {
    attRead: (t, f, r, id) => read([t, f, r], id),
    attSave: async (t, f, r, id) => { await save([t, f, r], id); return true; },
    attSaveAll: async (t, f, r) => { for (const x of await list([t, f, r])) await save([t, f, r], x.id); return true; },
    attOpen: async (t, f, r, id, confirmed) => { if (confirmed !== true) throw new TypeError('bc:invalidArgument'); await save([t, f, r], id); },
  };
}
