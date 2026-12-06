// `npm run pack:web`: dist-web/basecraft-web-<version>.tar.gz, the web server for a machine with Node 24 (no Docker): the bundled server,
// the browser client, Pyodide, a launcher, a systemd unit, a logrotate and Caddy example, a config example and a short README.
// Run after `npm run build:web` (the npm script does both).
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
for (const d of ['out-web/server/main.mjs', 'out-web/client/index.html', 'build/python/pyodide.mjs']) if (!existsSync(d)) { console.error(`${d} is missing: run npm run build:web first`); process.exit(1); }
const name = `basecraft-web-${version}`, stage = join('dist-web', 'stage'), root = join(stage, name);
rmSync('dist-web', { recursive: true, force: true });
mkdirSync(root, { recursive: true });
cpSync('out-web/server', join(root, 'server'), { recursive: true });
cpSync('out-web/client', join(root, 'client'), { recursive: true });
cpSync('build/python', join(root, 'python'), { recursive: true });
cpSync('packaging/web', root, { recursive: true });
if (process.platform !== 'win32') chmodSync(join(root, 'bin/basecraft-web'), 0o755); // a Windows machine cannot set the bit: build the release tarball on Linux
for (const f of ['LICENSE']) cpSync(f, join(root, f));
cpSync('docs/web.md', join(root, 'web.md'));
writeFileSync(join(root, 'VERSION'), `${version}\n`);
const out = `${name}.tar.gz`;
execFileSync('tar', ['-czf', join('dist-web', out), '-C', stage, name], { stdio: 'inherit' });
rmSync(stage, { recursive: true, force: true });
console.log(`dist-web/${out}`);
