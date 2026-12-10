// macOS keeps an application menu (the system menu bar always has one): ours holds what Mac users expect, with the system's own
// labels (roles), and no developer tools in a packaged application (db-tools-V03: Electron's default menu opened them, even in a .basecraftr).
import type { MenuItemConstructorOptions } from 'electron';

export function macMenuTemplate(appName: string, opts: { devTools: boolean }): MenuItemConstructorOptions[] {
  return [
    { label: appName, submenu: [
      { role: 'about' }, { type: 'separator' }, { role: 'services' }, { type: 'separator' },
      { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
    ] },
    { role: 'editMenu' },
    { role: 'viewMenu', submenu: [
      { role: 'togglefullscreen' },
      ...(opts.devTools ? [{ type: 'separator' as const }, { role: 'reload' as const }, { role: 'toggleDevTools' as const }] : []),
    ] },
    // no « Close » (Command+W): the renderer's Command+W closes the active document, as Ctrl+W does elsewhere
    { role: 'windowMenu', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }] },
  ];
}
