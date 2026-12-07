import { builtinModules, createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig } from 'vite';

// The web server (G1): a plain Node bundle of src/server (no Electron) and its session worker, dependencies included so it runs with no node_modules.
// Output: out-web/server/main.mjs and worker.mjs. mdb-reader's Database class is aliased as in electron.vite.config.ts and vitest.config.ts.
export default defineConfig({
  resolve: { alias: { 'mdb-reader-database': join(dirname(createRequire(import.meta.url).resolve('mdb-reader/package.json')), 'lib/node/Database.js'), 'mdb-reader-lib': join(dirname(createRequire(import.meta.url).resolve('mdb-reader/package.json')), 'lib/node') } },
  ssr: { noExternal: true },
  build: {
    ssr: true,
    outDir: 'out-web/server',
    emptyOutDir: true,
    target: 'node24',
    rollupOptions: {
      input: { main: 'src/server/main.ts', worker: 'src/server/worker.ts' },
      // pg reaches pg-native only through a getter BaseCraft never reads; ws's two accelerators are optional
      external: [/^node:/, ...builtinModules, 'pg-native', 'bufferutil', 'utf-8-validate'],
      output: { entryFileNames: '[name].mjs', chunkFileNames: 'chunks/[name]-[hash].mjs', format: 'es' },
    },
  },
});
