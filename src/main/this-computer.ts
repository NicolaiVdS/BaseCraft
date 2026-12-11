// Which paths of the form \\server\share\... lead back to this very computer. A write with no dialog judges the folder it lands in: a name that only
// looks foreign (\\127.0.0.1\C$\..., \\localhost\docs\..., this computer's name or address) is judged as the local folder it is.
import { execFileSync } from 'node:child_process';
import { isIP } from 'node:net';
import { hostname, networkInterfaces } from 'node:os';
import { win32 } from 'node:path';
import { powershellPath } from './import/access-export';

export interface Machine {
  /** This computer's names, lower case (short name, fully qualified name). */
  names: string[];
  /** Its addresses (IPv4 dotted, IPv6 in the compressed form of `ip6`). */
  addresses: string[];
  /** The folder a share of this computer exposes, undefined when it cannot be found. */
  share(name: string): string | undefined;
}

/** An IPv6 address in one canonical (compressed, lower case) form; an IPv4-mapped one (::ffff:a.b.c.d) as the IPv4 address. */
const ip6 = (a: string): string => {
  try {
    const h = new URL(`http://[${a}]`).hostname.slice(1, -1);
    const m = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
    return m ? [parseInt(m[1]!, 16) >> 8, parseInt(m[1]!, 16) & 255, parseInt(m[2]!, 16) >> 8, parseInt(m[2]!, 16) & 255].join('.') : h;
  } catch { return a; }
};

/** The spellings of an IPv4 address Windows accepts (127.1, 2130706433, 0x7f000001, 0177.0.0.1) as a dotted quad; null when `h` is not one. */
function dotted(h: string): string | null {
  if (!/^(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+))*$/i.test(h)) return null;
  const parts = h.split('.');
  if (parts.length > 4 || parts.some((x) => /^0[0-7]*[89]/.test(x))) return null;
  const p = parts.map((x) => (/^0x/i.test(x) ? parseInt(x, 16) : /^0\d/.test(x) ? parseInt(x, 8) : parseInt(x, 10)));
  const last = p.pop()!;
  if (p.some((n) => n > 255) || last >= 256 ** (4 - p.length)) return null;
  const v = p.reduce((s, n, i) => s + n * 256 ** (3 - i), last);
  return [v / 2 ** 24, v / 65536, v / 256, v].map((n) => Math.floor(n) % 256).join('.');
}

/** `server` (as `serverOf` gives it) is this computer: localhost, a loopback or wildcard address in any spelling (127.0.0.0/8, ::1, ::, the
 *  ipv6-literal.net writing), its name, its fully qualified name, or one of its own addresses. */
export function isThisComputer(server: string, m: Machine): boolean {
  let h = server.toLowerCase().replace(/%.*$/, '');
  const lit = /^(.+)\.ipv6-literal\.net$/.exec(h);
  if (lit) h = lit[1]!.replace(/s\d+$/, '').replace(/-/g, ':');
  if (h === 'localhost' || h.endsWith('.localhost') || m.names.includes(h)) return true;
  const v4 = isIP(h) === 6 ? (() => { const c = ip6(h); return isIP(c) === 4 ? c : null; })() : dotted(h);
  if (v4) return v4.startsWith('127.') || v4 === '0.0.0.0' || m.addresses.includes(v4);
  // a name whose first label is this computer's short name (station.lan, station.home, station.workgroup, station.local): an alias of it as far as a guard can tell
  if (isIP(h) !== 6) return m.names.some((n) => n.split('.')[0] === h.split('.')[0]);
  const c = ip6(h);
  return c === '::1' || c === '::' || m.addresses.includes(c);
}

/** The path a `\\server\share\rest` name leads to when the server is THIS computer (the share's folder, then `rest`); null for another computer.
 *  Refused (`bc:writeShare`): an administrative share (a name ending in `$`: C$, ADMIN$) of any server, and a share of this computer whose folder cannot be found. */
export function localTarget(unc: string, m: Machine): string | null {
  const [server = '', share = '', ...rest] = unc.slice(2).split('\\');
  const name = share.replace(/[. ]+$/, '');
  if (/\$$/.test(name)) throw new Error('bc:writeShare');
  if (!isThisComputer(server.toLowerCase().replace(/[. ]+$/, ''), m)) return null;
  const folder = m.share(name.toLowerCase());
  if (!folder) throw new Error('bc:writeShare');
  return win32.join(folder, ...rest);
}

/** The shares as the registry holds them, whatever the console code page: PowerShell prints the name -> folder table as JSON in UTF-8, wrapped in base64
 *  (an accented name is the same bytes on every machine; `reg query` prints it in the OEM page). */
const SHARES_SCRIPT = "$i = Get-Item 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\LanmanServer\\Shares'; $o = @{}; foreach ($n in $i.GetValueNames()) { $p = $i.GetValue($n) | Where-Object { $_ -like 'Path=*' } | Select-Object -First 1; if ($p) { $o[$n] = $p.Substring(5) } }; [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $o -Compress)))";
export const runShares = (): string => execFileSync(powershellPath(), ['-NoProfile', '-NonInteractive', '-Command', SHARES_SCRIPT], { encoding: 'utf8', windowsHide: true, timeout: 15000 });

/** The table of shares (lower-case name -> folder) from what `runShares` printed; empty when it is unreadable: every share of this computer is then refused. */
export function sharesFrom(read: () => string): Map<string, string> {
  const shares = new Map<string, string>();
  try {
    const o = JSON.parse(Buffer.from(read().trim(), 'base64').toString('utf8')) as Record<string, unknown>;
    for (const [name, folder] of Object.entries(o)) if (typeof folder === 'string' && folder !== '') shares.set(name.toLowerCase(), folder);
  } catch { /* no registry or no PowerShell: no share of this computer is found */ }
  return shares;
}
let shares: Map<string, string> | undefined;
const readShares = (): Map<string, string> => (shares ??= sharesFrom(runShares));

let machine: Machine | undefined;
/** This computer, read once. */
export function thisMachine(): Machine {
  if (machine) return machine;
  const short = (process.env.COMPUTERNAME ?? hostname()).toLowerCase(), dns = process.env.USERDNSDOMAIN?.toLowerCase();
  const addresses = Object.values(networkInterfaces()).flatMap((l) => l ?? []).map((a) => (a.family === 'IPv4' ? a.address : ip6(a.address.replace(/%.*$/, ''))));
  return (machine = { names: [short, hostname().toLowerCase(), ...(dns ? [`${short}.${dns}`] : [])], addresses, share: (n) => readShares().get(n) });
}
