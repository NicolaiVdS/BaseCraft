// Builds the native ODBC helper (native/odbc-helper/bc-odbc.c) into build/odbc-helper/<platform>-<arch>/bc-odbc[.exe], which the
// packaged application carries as resources/odbc-helper (package.json build.<os>.extraResources).
//   node scripts/build-odbc-helper.mjs                       this computer, with its C compiler (CC, else cc)
//   node scripts/build-odbc-helper.mjs --target linux-arm64  a release build with zig cc (https://ziglang.org, on PATH; CI: 0.17.1), one of
//                                                            TARGETS, --target repeated for several: Linux builds need glibc 2.28
//                                                            only (as Electron), macOS builds macOS 11.
// The ODBC headers (sql.h, sqlext.h): Windows targets take MinGW's, which zig carries; the others need unixODBC's (Debian:
// unixodbc-dev; macOS: brew install unixodbc), searched after zig's own libc headers so that those stay the target's.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const TARGETS = {
  'linux-x64': 'x86_64-linux-gnu.2.28',
  'linux-arm64': 'aarch64-linux-gnu.2.28',
  'darwin-arm64': 'aarch64-macos.11.0',
  'win32-x64': 'x86_64-windows-gnu',
};
const root = path.resolve(import.meta.dirname, '..');
const src = path.join(root, 'native', 'odbc-helper', 'bc-odbc.c');
const flags = ['-std=c11', '-O2', '-Wall', '-Wextra'];

/** The folders that hold unixODBC's headers: Homebrew's, the system's, Debian's multiarch one (unixodbc.h). */
function odbcHeaders() {
  const sys = fs.existsSync('/usr/include') ? ['/usr/include', ...fs.readdirSync('/usr/include').filter((d) => d.endsWith('-linux-gnu')).map((d) => `/usr/include/${d}`)] : [];
  return ['/opt/homebrew/include', '/usr/local/include', ...sys].filter((d) => ['sql.h', 'unixodbc.h'].some((f) => fs.existsSync(path.join(d, f))));
}

function build(target, zig) {
  const platform = target.split('-')[0];
  const out = path.join(root, 'build', 'odbc-helper', target);
  fs.mkdirSync(out, { recursive: true });
  const exe = path.join(out, platform === 'win32' ? 'bc-odbc.exe' : 'bc-odbc');
  const include = platform === 'win32' ? [] : zig ? odbcHeaders().flatMap((d) => ['-idirafter', d])
    : platform === 'darwin' ? odbcHeaders().flatMap((d) => ['-I', d]) : [];   // Homebrew's folder is not searched by default
  const [cc, ...pre] = zig ? ['zig', 'cc', '-target', TARGETS[target]] : [process.env.CC || 'cc'];
  execFileSync(cc, [...pre, ...flags, ...include, '-o', exe, src, ...(platform === 'linux' ? ['-ldl'] : [])], { stdio: 'inherit' });
  console.log(exe);
}

const asked = process.argv.flatMap((a, i, all) => (all[i - 1] === '--target' ? [a] : []));
const bad = asked.filter((t) => !(t in TARGETS));
if (bad.length) throw new Error(`unknown target ${bad.join(', ')}: one of ${Object.keys(TARGETS).join(', ')}`);
if (asked.length) for (const t of asked) build(t, true);
else build(`${process.platform}-${process.arch}`, false);
