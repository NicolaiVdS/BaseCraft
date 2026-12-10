// The windows of the overlapping mode and the pop-up forms, reachable by a macro (MaximizeWindow, MinimizeWindow, RestoreWindow,
// MoveAndSizeWindow). A document in a tab has no window of its own: no handle, and the actions do nothing for it, as in Access
// with tabbed documents.
export interface WinPatch { x?: number; y?: number; w?: number; h?: number; min?: boolean; max?: boolean }
export interface WinHandle { patch(p: WinPatch): void }
const handles = new Map<string, WinHandle>();
/** A window registers itself under its tab's id; the returned function unregisters it. */
export function registerWindow(id: string, h: WinHandle): () => void {
  handles.set(id, h);
  return () => { if (handles.get(id) === h) handles.delete(id); };
}
export const windowOf = (id: string): WinHandle | undefined => handles.get(id);

/** A window never leaves the area where it can be reached: at least the minimum size, and a stretch of its title bar (80 px) and its top inside the area. */
export function clampGeo(p: WinPatch, area: { w: number; h: number }): WinPatch {
  const MIN_W = 220, MIN_H = 120, GRAB = 80;
  const q: WinPatch = { ...p };
  if (q.w !== undefined) q.w = Math.max(MIN_W, Math.min(q.w, Math.max(MIN_W, area.w)));
  if (q.h !== undefined) q.h = Math.max(MIN_H, Math.min(q.h, Math.max(MIN_H, area.h)));
  if (q.x !== undefined) q.x = Math.round(Math.max(GRAB - (q.w ?? MIN_W), Math.min(q.x, Math.max(0, area.w - GRAB))));
  if (q.y !== undefined) q.y = Math.round(Math.max(0, Math.min(q.y, Math.max(0, area.h - 30))));
  return q;
}
