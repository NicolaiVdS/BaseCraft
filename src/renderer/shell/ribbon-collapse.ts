// Ctrl+F1 (and a double-click on a tab) collapses the ribbon to its tabs, as Access does; a click on a tab shows it again until the
// next command or Escape. Kept for the window's life (Access keeps it per user: ponytail, a setting if it is asked).
import { useSyncExternalStore } from 'react';

let collapsed = false;
let peek = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export const toggleCollapsed = () => { collapsed = !collapsed; peek = false; emit(); };
export const peekRibbon = (on: boolean) => { if (collapsed && peek !== on) { peek = on; emit(); } };
/** true: the ribbon's body is hidden. */
export const useRibbonHidden = (): boolean => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => collapsed && !peek);
export const isCollapsed = () => collapsed;
