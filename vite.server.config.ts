import { builtinModules } from 'node:module';
import { defineConfig } from 'vite';
// @ts-expect-error plain .mjs script
import { mdbReaderAlias } from './scripts/mdb-reader.mjs';

// The web server (G1): a plain Node bundle of src/server (no Electron) and its session worker, dependencies included so it runs with no node_modules.
// Output: out-web/server/main.mjs and worker.mjs. mdb-reader's inner modules: scripts/mdb-reader.mjs.
export default defineConfig({
  resolve: { alias: mdbReaderAlias },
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
