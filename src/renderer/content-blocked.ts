// Something was refused because the base's content is not enabled: the security bar comes back (Banners listens), even when the view that asked shows nothing.
const blockedListeners = new Set<() => void>();
/** Something was refused because the content is disabled (an action query, a macro's unsafe action): its message tells the
 *  user to click the security bar's « Activer le contenu », so a dismissed bar comes back. */
export function contentBlocked(): void { for (const f of blockedListeners) f(); }
export function onContentBlocked(f: () => void): () => void {
  blockedListeners.add(f);
  return () => { blockedListeners.delete(f); };
}

