// Dragging objects of the Navigation Pane onto a canvas (the query designer's tables, the Relationships window). The kinds are in the data's types: it is
// all that can be read while the pointer is still moving. Several selected objects travel together, in one more datum (their list).
import { useState, type DragEvent } from 'react';

const PREFIX = 'application/x-basecraft-nav-';
const SET = 'application/x-basecraft-nav-set';
type Ref = { kind: string; name: string };

/** `all`: the selection; when it holds the dragged object and others, they are all dragged. */
export function startNavDrag(e: DragEvent, x: Ref, all?: readonly Ref[]): void {
  const list = all && all.length > 1 && all.some((a) => a.kind === x.kind && a.name === x.name) ? all : [x];
  for (const a of [x, ...list]) if (!e.dataTransfer.types.includes(PREFIX + a.kind)) e.dataTransfer.setData(PREFIX + a.kind, a.name);
  if (list.length > 1) e.dataTransfer.setData(SET, JSON.stringify(list));
  e.dataTransfer.effectAllowed = 'copy';
}

const listOf = (e: DragEvent, kinds: readonly string[], kind: string): Ref[] => {
  try {
    const l = JSON.parse(e.dataTransfer.getData(SET)) as Ref[];
    const ok = l.filter((a) => typeof a?.name === 'string' && kinds.includes(a.kind));
    if (ok.length) return ok;
  } catch { /* one object */ }
  return [{ kind, name: e.dataTransfer.getData(PREFIX + kind) }];
};

/** What a canvas puts on its scrolling element to receive objects of `kinds`; `at`: the drop point in the canvas's own coordinates. `over`: one is above it. */
export function useNavDrop(kinds: readonly string[], enabled: boolean, onDrop: (items: Ref[], at: { x: number; y: number }) => void) {
  const [over, setOver] = useState(false);
  const kindOf = (e: DragEvent) => (enabled ? kinds.find((k) => e.dataTransfer.types.includes(PREFIX + k)) : undefined);
  return { over, handlers: {
    onDragOver: (e: DragEvent) => { if (kindOf(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true); } },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); },
    onDrop: (e: DragEvent) => {
      const kind = kindOf(e);
      setOver(false);
      if (!kind) return;
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      // the pointer holds the first new box by its title
      onDrop(listOf(e, kinds, kind), { x: Math.max(0, Math.round(e.clientX - r.left + e.currentTarget.scrollLeft - 40)), y: Math.max(0, Math.round(e.clientY - r.top + e.currentTarget.scrollTop - 12)) });
    },
  } };
}
