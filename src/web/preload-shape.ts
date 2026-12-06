// The shape of window.basecraft, read from the preload's source (src/preload/index.ts) at build time: every method of every group, with the
// channel it invokes or listens to. The browser shim is made from it, so a method added to the preload reaches the web client with no second list.
export type Method = { kind: 'invoke' | 'on' | 'custom'; ch?: string };
export type Shape = Record<string, Record<string, Method>>;

const METHOD = /(?:^|[\s{,])(\w+): (?:async )?\(([^)]*)\) =>/g;

/** Groups (`  name: {` … `  },`, or one line) and their methods. Text before the first `CH.` of a method decides its kind. */
export function parsePreloadShape(src: string): Shape {
  const body = src.slice(src.indexOf('const api: BasecraftApi = {'), src.indexOf('contextBridge.exposeInMainWorld'));
  const shape: Shape = {};
  const lines = body.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const g = /^ {2}(\w+): \{(.*)$/.exec(lines[i]!);
    if (!g) continue;
    let text = g[2]!;
    // a group closes on a line `  },` of its own, or on its first line
    if (!/\},?\s*$/.test(text)) { for (i++; i < lines.length && !/^ {2}\},?\s*$/.test(lines[i]!); i++) text += `\n${lines[i]}`; }
    shape[g[1]!] = groupMethods(text);
  }
  return shape;
}

function groupMethods(text: string): Record<string, Method> {
  const starts: { name: string; at: number }[] = [];
  for (const m of text.matchAll(METHOD)) {
    // only the group's own members: depth 0 relative to the group's braces
    const depth = [...text.slice(0, m.index)].reduce((d, c) => d + (c === '{' ? 1 : c === '}' ? -1 : 0), 0);
    if (depth === 0) starts.push({ name: m[1]!, at: m.index! });
  }
  const out: Record<string, Method> = {};
  starts.forEach((s, k) => {
    const span = text.slice(s.at, starts[k + 1]?.at ?? text.length);
    const on = /ipcRenderer\.on\(CH\.(\w+)/.exec(span), inv = /ipcRenderer\.invoke\(CH\.(\w+)/.exec(span);
    out[s.name] = on ? { kind: 'on', ch: on[1]! } : inv ? { kind: 'invoke', ch: inv[1]! } : { kind: 'custom' };
  });
  return out;
}
