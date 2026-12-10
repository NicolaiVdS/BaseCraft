import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import electronConfig from './electron.vite.config';
import { parsePreloadShape } from './src/web/preload-shape';
// @ts-expect-error plain .mjs script
import { preparePythonAssets } from './scripts/python-assets.mjs';

// The web renderer (G1): the desktop renderer's own config (plugins, Glide patches, Python worker chunk, defines) built for a browser,
// from src/web/entry.ts, which installs window.basecraft before the renderer starts. Output: out-web/client.
type RendererConfig = { root: string; define: Record<string, string>; worker: object; plugins: Plugin[] };
const desktop = ((electronConfig as unknown as (e: { command: string; mode: string }) => { renderer: RendererConfig })({ command: 'build', mode: 'web' })).renderer;

/** window.basecraft's shape, read from the preload's source: a method added there reaches the web client with no second list. */
const shape: Plugin = {
  name: 'bc-shape',
  resolveId: (id) => (id === 'virtual:bc-shape' ? '\0virtual:bc-shape' : undefined),
  load: (id) => (id === '\0virtual:bc-shape' ? `export default ${JSON.stringify(parsePreloadShape(readFileSync('src/preload/index.ts', 'utf8')))}` : undefined),
};
/** The page loads the web entry instead of the desktop's main.tsx. */
const entry: Plugin = {
  name: 'bc-web-entry',
  transformIndexHtml: { order: 'pre', handler: (html) => html.replace('src="./main.tsx"', 'src="../web/entry.ts"')
    // a phone shows the page at its own width (web-03); the keyboard resizes the page, so it never covers the field
    .replace('<title>', '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" /><title>') },
};
/** build/python (Pyodide, numpy, pandas) is the desktop build's: prepared once, served by the web server at /python/. */
const python: Plugin = { name: 'python-assets', async buildStart() { await preparePythonAssets({ out: 'build/python', cache: 'build/python-cache' }); } };

export default defineConfig({
  root: desktop.root,
  define: desktop.define,
  worker: desktop.worker,
  resolve: { alias: [{ find: /^(.*)\/shared\/python\/paths$/, replacement: resolve('src/web/python-paths') }] },
  plugins: [...desktop.plugins, shape, entry, python],
  build: { outDir: resolve('out-web/client'), emptyOutDir: true },
});
