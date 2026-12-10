// What a subform (or subreport) control draws in Design view: the saved design of its Source Object, read once and kept per object.
// The store is the one place that knows when it is stale: a save, rename or delete of the object (App's `apply`) invalidates it and
// every control that shows it reads it again. Nothing here runs the subobject: it is only read (api.objects.get, api.sources.describe).
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { DesignDoc } from '../../shared/design/model';
import { api } from '../bridge';
import { sameName } from '../../shared/field-types';

export type SubKind = 'form' | 'report';
/** empty: no Source Object (an empty frame); missing: no such object; recursive: the object holds itself (A in B in A); unreadable: a
 *  definition that cannot be read; table / query: the name is a table or a query (Access shows its datasheet). */
export type SubLook =
  | { state: 'loading' } | { state: 'empty' } | { state: 'missing' } | { state: 'recursive' } | { state: 'unreadable' }
  | { state: 'ready'; doc: DesignDoc } | { state: 'table' | 'query'; fields: string[] };

/** How deep subforms are drawn in each other (the Form view's MAX_SUBFORM_DEPTH is 7: a drawing needs far fewer). */
export const MAX_SUB_DEPTH = 3;

/** Thrown by a loader for an object that exists but whose definition cannot be read. */
export class SubUnreadable extends Error {}

export interface SubIo {
  load(name: string): Promise<DesignDoc>;
  /** The kind of a data source of that name, and its field names. */
  data(name: string): Promise<{ kind: 'table' | 'query'; fields: string[] } | null>;
}

const LOADING: SubLook = { state: 'loading' };
const cache = new Map<string, SubLook>();
const gens = new Map<string, number>();
const pending = new Set<string>();
const listeners = new Set<() => void>();
const keyOf = (kind: SubKind, name: string): string => `${kind}:${name.trim().toLowerCase()}`;
const emit = (): void => listeners.forEach((f) => f());

/** The look of `name`: its design when it loads, else why it cannot be drawn. */
export async function classify(name: string, io: SubIo): Promise<SubLook> {
  try { return { state: 'ready', doc: await io.load(name) }; } catch (e) { if (e instanceof SubUnreadable) return { state: 'unreadable' }; }
  try {
    const d = await io.data(name);
    if (d) return { state: d.kind, fields: d.fields };
  } catch { /* a list that cannot be read: the object is missing */ }
  return { state: 'missing' };
}

/** The object `name` of `kind` was saved, renamed or deleted (without a name: every object of the kind, a rename's both names go through here). */
export function subDesignChanged(kind: SubKind, name?: string): void {
  for (const k of [...cache.keys(), ...pending]) {
    if (!k.startsWith(`${kind}:`) || (name !== undefined && k !== keyOf(kind, name))) continue;
    cache.delete(k);
    pending.delete(k);
    gens.set(k, (gens.get(k) ?? 0) + 1);
  }
  emit();
}
/** A data source changed (a table saved, renamed or deleted): the objects drawn as a table or a query read again. */
export function subDataChanged(): void {
  for (const [k, v] of [...cache]) if (v.state === 'table' || v.state === 'query' || v.state === 'missing') { cache.delete(k); gens.set(k, (gens.get(k) ?? 0) + 1); }
  emit();
}

function ensure(kind: SubKind, name: string, io: SubIo): void {
  const key = keyOf(kind, name);
  if (cache.has(key) || pending.has(key)) return;
  pending.add(key);
  const gen = gens.get(key) ?? 0;
  void classify(name, io).then((look) => {
    if ((gens.get(key) ?? 0) !== gen) return;   // changed meanwhile: its own read follows
    pending.delete(key);
    cache.set(key, look);
    emit();
  });
}

export const peek = (kind: SubKind, name: string): SubLook => cache.get(keyOf(kind, name)) ?? LOADING;

/** The look of a Source Object, shown as it was while the new one is read (no flash on a save). */
export function useSubLook(kind: SubKind, name: string, io: SubIo, chain: readonly string[]): SubLook {
  const key = keyOf(kind, name);
  const out = !name || chain.some((n) => sameName(n, name)) || chain.length >= MAX_SUB_DEPTH ? null : peek(kind, name);
  const look = useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => (out === null ? LOADING : peek(kind, name)), () => LOADING);
  const ioRef = useRef(io);
  ioRef.current = io;
  const last = useRef<{ key: string; look: SubLook }>({ key, look: LOADING });
  useEffect(() => { if (out !== null) ensure(kind, name, ioRef.current); }, [key, look, out === null]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!name) return { state: 'empty' };
  if (out === null) return { state: 'recursive' };
  if (look.state !== 'loading') last.current = { key, look };
  return look.state === 'loading' && last.current.key === key ? last.current.look : look;
}

/** The real io: the saved design through `load`, a table or a query through the catalogue. */
export const dataIo = async (name: string): Promise<{ kind: 'table' | 'query'; fields: string[] } | null> => {
  const [ts, qs] = await Promise.all([api.tables.list(), api.objects.list('query')]);
  const kind = ts.some((t) => sameName(t.name, name)) ? 'table' : qs.some((q) => sameName(q.name, name)) ? 'query' : null;
  if (!kind) return null;
  const info = await api.sources.describe({ kind, name: ts.find((t) => sameName(t.name, name))?.name ?? qs.find((q) => sameName(q.name, name))!.name });
  return { kind, fields: info.fields.map((f) => f.name) };
};

/** The app's own object and table events: what they change in a drawing. */
export function noteSubDesigns(a: { type: string; kind?: string; name?: string; from?: string; to?: string; except?: string[] }): void {
  const kind = a.kind === 'form' || a.kind === 'report' ? a.kind : null;
  if (kind && (a.type === 'objectSaved' || a.type === 'objectDeleted') && a.name) subDesignChanged(kind, a.name);
  else if (kind && a.type === 'objectRenamed') { if (a.from) subDesignChanged(kind, a.from); if (a.to) subDesignChanged(kind, a.to); }
  else if (kind && a.type === 'objectsReloaded') subDesignChanged(kind);
  else if (a.type.startsWith('table') || (a.kind === 'query' && a.type.startsWith('object'))) subDataChanged();
}
