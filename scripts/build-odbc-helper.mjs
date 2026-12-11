// Builds the native ODBC helper (native/odbc-helper/bc-odbc.c) for this machine with its C compiler (CC, else cc):
// build/odbc-helper/<platform>-<arch>/bc-odbc[.exe]. The release builds for the other platforms come from CI.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'build', 'odbc-helper', `${process.platform}-${process.arch}`);
fs.mkdirSync(out, { recursive: true });
const exe = path.join(out, process.platform === 'win32' ? 'bc-odbc.exe' : 'bc-odbc');
const cc = process.env.CC || 'cc';
const args = ['-std=c11', '-O2', '-Wall', '-Wextra', '-o', exe, path.join(root, 'native', 'odbc-helper', 'bc-odbc.c')];
if (process.platform === 'linux') args.push('-ldl');
execFileSync(cc, args, { stdio: 'inherit' });
console.log(exe);
