// AutoKeys (macros-03): a macro named AutoKeys whose submacros are named by a key, as Access does: `^A`, `^4`, `{F2}`, `^{F2}`, `+{F2}`, `{INSERT}`,
// `^{INSERT}`, `+{INSERT}`, `{DELETE}` (or `{DEL}`), `^{DELETE}`, `+{DELETE}`. The key then runs the submacro wherever the focus is (a text box too:
// Access gives the AutoKeys key the key, as it does for its own shortcuts). Nothing runs while the content is not enabled, nor when the base's
// startup option « Use Access Special Keys » is off. One function (handleAutoKey) takes the key; App calls it first.
// Not in a code editor (the Python module editor, the Immediate window: Access does not apply AutoKeys in the VBA editor), nor in a dialog (the Find and
// Replace dialog, a message box). The record search box and the Navigation Pane's search are parts of the main window: AutoKeys act there, as in Access.
import { api } from '../bridge';
import { foldName } from '../../shared/field-types';
import { parseMacroDef, submacroNames } from '../../shared/macro/model';
import { runMacroByName } from './macro-shell';

/** The canonical name of a key an AutoKeys submacro may have (`^A`, `{F2}`, `+{DELETE}`…), or null for a name that is no key. */
export function autoKeyName(name: string): string | null {
  const m = /^([\^+]?)(?:([A-Za-z0-9])|\{(F(?:[1-9]|1[0-2])|INSERT|DELETE|DEL)\})$/i.exec(name.trim());
  if (!m) return null;
  const [, mod = '', plain, braced] = m;
  if (plain) return mod === '^' ? `^${plain.toUpperCase()}` : null;   // a letter or a digit only with Ctrl
  const k = braced!.toUpperCase();
  return `${mod}{${k === 'DEL' ? 'DELETE' : k}}`;
}

/** The name an AutoKeys submacro would have for this key, or null when Access gives no AutoKeys name to it (Alt, Meta, Ctrl+Shift, AltGr…). */
export function keyEventName(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'isComposing'> & { getModifierState?(k: string): boolean }): string | null {
  if (e.altKey || e.metaKey || e.isComposing || e.getModifierState?.('AltGraph')) return null;
  const f = /^F(\d{1,2})$/.exec(e.key);
  const named = f && +f[1]! >= 1 && +f[1]! <= 12 ? `{F${f[1]}}` : e.key === 'Insert' ? '{INSERT}' : e.key === 'Delete' ? '{DELETE}' : null;
  if (named) return e.ctrlKey && e.shiftKey ? null : `${e.ctrlKey ? '^' : e.shiftKey ? '+' : ''}${named}`;
  if (!e.ctrlKey || e.shiftKey) return null;
  const letter = /^Key([A-Z])$/.exec(e.code)?.[1] ?? /^Digit([0-9])$/.exec(e.code)?.[1] ?? (/^[a-z0-9]$/i.test(e.key) ? e.key.toUpperCase() : null);
  return letter ? `^${letter}` : null;
}

let keys = new Map<string, string>();   // canonical key name -> the submacro, as `AutoKeys.<name>`
/** Reads the AutoKeys macro (call it when the macros of the base change); a base with none, or an unreadable one: no keys. */
export async function refreshAutoKeys(macros: readonly { name: string }[]): Promise<void> {
  const own = macros.find((m) => foldName(m.name) === foldName('AutoKeys'));
  const next = new Map<string, string>();
  if (own) {
    try {
      for (const sub of submacroNames(parseMacroDef((await api.objects.get('macro', own.name)).definition))) {
        const k = autoKeyName(sub);
        if (k && !next.has(k)) next.set(k, `${own.name}.${sub}`);
      }
    } catch { /* unreadable: no keys */ }
  }
  keys = next;
}
export const autoKeysOf = (): ReadonlyMap<string, string> => keys;

/** The code editors: a key typed there belongs to the editor. */
export const inCodeEditor = (t: EventTarget | null | undefined): boolean => typeof Element !== 'undefined' && t instanceof Element && !!t.closest('.module-editor, .cm-editor, .immediate, [data-testid="immediate-window"]');
export interface AutoKeyEnv { contentEnabled(): boolean; specialKeys(): boolean; modalOpen(): boolean }
/** The one place a key of the user reaches AutoKeys: true when it was one (the key is then taken, the submacro runs). */
export function handleAutoKey(e: KeyboardEvent, env: AutoKeyEnv): boolean {
  if (!keys.size || e.repeat || !env.contentEnabled() || !env.specialKeys() || env.modalOpen() || inCodeEditor(e.target)) return false;
  const name = keyEventName(e);
  const sub = name ? keys.get(name) : undefined;
  if (!sub) return false;
  e.preventDefault(); e.stopPropagation();
  void runMacroByName(sub);
  return true;
}
