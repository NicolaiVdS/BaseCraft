// The fonts installed on this computer (desktop only): the families for the font lists, the metrics of the faces a report
// uses. Chromium's queryLocalFonts, granted to the application's own page by the main process; read once, in the background,
// when a list opens or a report is laid out, never at start. A browser is never asked: the server lays a report out with the
// bundled fonts and the browser draws the same.
import { api } from './bridge';
import { registerLocalFace, setLocalFontLoader } from '../shared/fonts';
import { familiesOf, styleKey } from './shell/font-options';
import { readInstalledFont } from '../shared/ttf';
import { useEffect, useState } from 'react';

interface LocalFace { family: string; style: string; postscriptName: string; blob(): Promise<Blob> }
declare global { interface Window { queryLocalFonts?: () => Promise<LocalFace[]> } }

const available = (): boolean => !(api as { web?: boolean }).web && typeof window.queryLocalFonts === 'function';

let faces: LocalFace[] = [];
let families: string[] = [];
let readAt = 0;
let reading: Promise<void> | undefined;
const listeners = new Set<() => void>();
const FRESH_MS = 30_000;

/** Reads the list again when it is older than 30 s (a font installed since): one query of a few tens of ms. */
function refresh(): Promise<void> {
  if (!available()) return Promise.resolve();
  if (reading) return reading;
  if (readAt && Date.now() - readAt < FRESH_MS) return Promise.resolve();
  reading = window.queryLocalFonts!().then((l) => {
    faces = l;
    const next = familiesOf(l);
    const changed = next.length !== families.length || next.some((f, i) => f !== families[i]);
    families = next;
    if (changed) listeners.forEach((f) => f());
  }, () => { /* refused or failed: the lists show the bundled fonts only */ }).finally(() => { readAt = Date.now(); reading = undefined; });
  return reading;
}

const loaded = new Set<string>();   // lower family + style: metrics registered

/** Reads the faces of these families (the four styles when they exist) and registers their metrics. A face that cannot be read is left out: the report measures with the bundled fallback. */
async function loadFaces(names: string[]): Promise<void> {
  await refresh();
  const want = new Set(names.map((n) => n.trim().toLowerCase()));
  for (const f of faces) {
    const key = styleKey(f.style);
    const id = `${f.family.toLowerCase()}|${key}`;
    if (!key || !want.has(f.family.toLowerCase()) || loaded.has(id)) continue;
    loaded.add(id);
    try { registerLocalFace(f.family, key, readInstalledFont(new Uint8Array(await (await f.blob()).arrayBuffer()), f.postscriptName)); } catch { /* unreadable: the bundled fallback */ }
  }
}

if (typeof window !== 'undefined') setLocalFontLoader(loadFaces);

/** The installed families, A to Z; [] until read, and always [] in a browser. Opening a list triggers the (cached) read. */
export function useSystemFamilies(wanted = true): string[] {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!wanted) return;
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    void refresh().then(f);
    return () => { listeners.delete(f); };
  }, [wanted]);
  return wanted ? families : [];
}
