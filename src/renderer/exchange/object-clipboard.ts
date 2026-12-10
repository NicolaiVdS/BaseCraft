// Presse-papiers des objets du volet de navigation (A6) : Couper et Copier ne retiennent que { type, nom, coupé } ; Coller fait le travail.
// Il vit le temps de la base de la fenêtre : fermer ou changer de base le vide. Un Copier est aussi confié au processus principal, qui le met à
// disposition d'une autre fenêtre (une autre base) : Coller y ouvre la fenêtre d'import sur la base d'origine, l'objet coché. Le plus récent des deux l'emporte.
import { COPY_KINDS, type CopyKind } from '../../shared/copy-objects';
import type { DocKind } from '../state/app-state';

/** `items`: several objects (a multiple selection of the pane, kind and name are the first one's); another window is told of one object only. */
export interface ObjectClip { kind: DocKind; name: string; cut: boolean; items?: { kind: DocKind; name: string }[] }
/** What another window copied: its base's file (one the main process already lets this window name), the object, and when. */
export interface ForeignClip { path: string; kind: DocKind; name: string; at: number }

let clip: ObjectClip | null = null;
let clipAt = 0;
let foreign: ForeignClip | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

export function setClip(c: ObjectClip | null): void {
  clip = c;
  clipAt = c ? Date.now() : 0;
  changed();
  if (c && !c.cut && !c.items && (COPY_KINDS as readonly string[]).includes(c.kind)) void import('../bridge').then(({ api }) => api.objectsCopy.clipSet(c.kind as CopyKind, c.name)).catch(() => undefined); // for another window; a failure changes nothing here
}
export const getClip = (): ObjectClip | null => clip;
export function onClip(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** Reads what another window copied (at the window's start and each time it gets the focus). */
export async function refreshForeign(): Promise<void> {
  try {
    const { api } = await import('../bridge');
    const f = await api.objectsCopy.clipGet();
    foreign = f ? { ...f, at: Date.now() } : null;
  } catch { foreign = null; }
  changed();
}
/** The other window's object when it was copied after this window's own clip (or this one has none), else null. */
export const getForeign = (): ForeignClip | null => (foreign && foreign.at >= clipAt ? foreign : null);
/** Whether Paste has something: this window's clip, or another window's object. */
export const canPasteObjects = (): boolean => clip !== null || foreign !== null;
