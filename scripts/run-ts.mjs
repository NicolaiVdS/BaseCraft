// Runs a TypeScript script of this repository with Vite's module loader (the sources import without extensions): node scripts/run-ts.mjs <script.ts> [args]
import { createServer } from 'vite';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const [script, ...args] = process.argv.slice(2);
if (!script) { console.error('usage: node scripts/run-ts.mjs <script.ts> [args]'); process.exit(2); }
const server = await createServer({ configFile: false, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  resolve: { alias: { 'mdb-reader-database': join(dirname(createRequire(import.meta.url).resolve('mdb-reader/package.json')), 'lib/node/Database.js'), 'mdb-reader-lib': join(dirname(createRequire(import.meta.url).resolve('mdb-reader/package.json')), 'lib/node') } }, optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const mod = await server.ssrLoadModule(resolve(script));
  if (typeof mod.default === 'function') process.exitCode = (await mod.default(args)) ?? 0;
} finally { await server.close(); }
