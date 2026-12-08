// Attachment fields (C5): limits, the file name a base keeps, what a dialog row shows. Pure (renderer and main).
export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024; // Access's 25 MB per file here, a limit of BaseCraft's own (one SQLite value)
export const ATTACHMENT_PREVIEW_MAX_BYTES = 8 * 1024 * 1024; // an image over this shows as an icon

export interface AttachmentInfo { id: number; name: string; /** lowercase extension, no dot ('' if none) */ type: string; bytes: number }

/** Longest name kept (characters, extension included), and longest one written to a disk (a folder path plus the name stays under Windows' 260). */
const NAME_MAX = 255, DISK_MAX = 150;
/** `n` cut to `max` characters, its extension (when short) kept. */
function shorten(n: string, max: number): string {
  if ([...n].length <= max) return n;
  const dot = n.lastIndexOf('.'), ext = dot > 0 && [...n.slice(dot)].length <= 20 ? n.slice(dot) : '';
  return [...ext ? n.slice(0, dot) : n].slice(0, max - [...ext].length).join('').replace(/[. ]+$/, '') + ext;
}
/** The name of a file written to a disk: a name kept whole is shortened here. */
export const diskName = (name: string): string => shorten(name, DISK_MAX);
/** The name a base keeps and every caller uses as a file name: the last path part, no control or text-direction character, characters
 *  Windows refuses (a `:` included) replaced, no trailing dot or space, no device name, at most 255 characters; null when
 *  nothing is left. (The zero-width joiners of Persian, Indic scripts and emoji stay: only direction controls and the zero-width space go.) */
export function attachmentName(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  let n = (raw.split(/[\\/]/).pop() ?? '').replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g, '').replace(/[. ]+$/, '').trimStart();
  if (n === '' || /^\.+$/.test(n)) return null;
  if (/^(con|prn|aux|nul|conin\$|conout\$|com[\d\u00b9\u00b2\u00b3]|lpt[\d\u00b9\u00b2\u00b3]) *(\..*)?$/i.test(n)) n = `_${n}`; // a Windows device name
  return shorten(n, NAME_MAX);
}

export const attachmentType = (name: string): string => (/\.([^.]+)$/.exec(name)?.[1] ?? '').toLowerCase();

/** A file whose opening can run code (Windows, macOS, Linux): the confirmation says so (never opened silently). */
export const RUNNABLE = new Set(['exe', 'com', 'bat', 'cmd', 'msi', 'scr', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta', 'jar', 'lnk', 'pif', 'reg', 'cpl', 'msc', 'dll', 'app', 'command', 'sh', 'appimage', 'desktop',
  // launchers Windows, Outlook or the shells treat as unsafe: shortcuts, search connectors, help files, scripts, installers, packages
  // Office files with macros, scripts, certificates and system files a program or the system loads
  'docm', 'dotm', 'xlsm', 'xlam', 'xltm', 'pptm', 'potm', 'ppam', 'sldm', 'sct', 'wsc', 'mht', 'mhtml', 'ocx', 'sys', 'drv', 'theme', 'themepack', 'rdp', 'pth', 'cab', 'hlp', 'ade', 'adp', 'mda', 'mde', 'wsf',
  'url', 'scf', 'chm', 'library-ms', 'searchconnector-ms', 'website', 'settingcontent-ms', 'diagcab', 'appref-ms', 'application', 'gadget', 'inf', 'ins', 'isp', 'job', 'jnlp', 'msh', 'msh1', 'msh2', 'mshxml', 'msh1xml', 'msh2xml', 'msp', 'mst', 'ops', 'pcd', 'prf', 'prg', 'ps1xml', 'ps2', 'ps2xml', 'psc1', 'psc2', 'shb', 'shs', 'vb', 'vsmacros', 'vsw', 'ws', 'xnk', 'msix', 'msixbundle', 'appx', 'appxbundle', 'xbap', 'py', 'pyw', 'wll', 'xll', 'tool', 'run', 'workflow', 'action', 'pkg', 'dmg', 'terminal', 'scpt', 'csh', 'ksh']);
export const isRunnable = (name: string): boolean => RUNNABLE.has(attachmentType(name));

/** What a report prints for an Attachment cell: its first file, as a picture (`src`, a data URL) or the file-type icon. */
export interface AttachmentFace { name: string; type: string; src: string | null }

const xml = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** The file-type icon (a page with its extension and the file name) as an SVG data URL: what the form control draws without a picture. */
export function attachmentIconSrc(name: string, type: string): string {
  const label = xml(type.slice(0, 5).toUpperCase()), shown = xml([...name].length > 24 ? `${[...name].slice(0, 23).join('')}…` : name);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><path d="M30 8h42l22 22v70a6 6 0 0 1-6 6H30a6 6 0 0 1-6-6V14a6 6 0 0 1 6-6z" fill="#fff" stroke="#6b7280" stroke-width="3"/>`
    + `<path d="M72 8v22h22" fill="none" stroke="#6b7280" stroke-width="3"/><text x="59" y="72" font-family="Arial,sans-serif" font-size="18" font-weight="700" text-anchor="middle" fill="#374151">${label}</text>`
    + `<text x="60" y="114" font-family="Arial,sans-serif" font-size="9" text-anchor="middle" fill="#374151">${shown}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
