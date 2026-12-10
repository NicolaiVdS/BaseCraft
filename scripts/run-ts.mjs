// Runs a TypeScript script of this repository with Vite's module loader (the sources import without extensions): node scripts/run-ts.mjs <script.ts> [args]
import { createServer } from 'vite';
import { resolve } from 'node:path';
import { mdbReaderAlias } from './mdb-reader.mjs';

const [script, ...args] = process.argv.slice(2);
if (!script) { console.error('usage: node scripts/run-ts.mjs <script.ts> [args]'); process.exit(2); }
const server = await createServer({ configFile: false, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  resolve: { alias: mdbReaderAlias }, ssr: { noExternal: ['mdb-reader'] }, optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const mod = await server.ssrLoadModule(resolve(script));
  if (typeof mod.default === 'function') process.exitCode = (await mod.default(args)) ?? 0;
} finally { await server.close(); }
