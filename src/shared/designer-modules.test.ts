import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';

// The designers' modules (B5): what src/renderer/design/entry.ts reaches and run code (the renderer's main.tsx, the browser's entry) does
// not reach without going through it. Read from the imports, so there is no list to keep. A run view that imports a designer pulls that
// designer and everything only it uses into the run set: the count falls below DESIGNER_COUNT (lower it when designer code is deleted).
const DESIGNER_COUNT = 175;
const ENTRY = 'src/renderer/design/entry.ts';

/** `import … from 'x'`, `export … from 'x'`, `import 'x'` and `import('x')`; `import type` / `export type` are erased at build. */
const STATEMENT = /(?:^|[\n;])\s*(?:import|export)\s+(type\s+)?(?:[\w*${}\s,]+?\s+from\s+)?['"]([^'"\n]+)['"]|\bimport\(\s*['"]([^'"\n]+)['"]\s*\)/g;

function resolve(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = join(dirname(from), spec).replace(/\\/g, '/');
  return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((p) => existsSync(p)) ?? null;
}
function importsOf(file: string): string[] {
  const out = new Set<string>();
  for (const m of readFileSync(file, 'utf8').matchAll(STATEMENT)) {
    const spec = m[1] ? undefined : m[2] ?? m[3];
    const r = spec && resolve(file, spec);
    if (r) out.add(r);
  }
  return [...out];
}
/** Every file `roots` load, never entering `skip`. */
function reach(roots: string[], skip = ''): Set<string> {
  const seen = new Set<string>();
  const walk = (f: string): void => { if (f !== skip && !seen.has(f)) { seen.add(f); importsOf(f).forEach(walk); } };
  roots.forEach(walk);
  return seen;
}

const run = reach(['src/renderer/main.tsx', 'src/web/entry.ts'], ENTRY);
const designers = [...reach([ENTRY])].filter((f) => !run.has(f));

it('the import reader sees what a bundler does', () => {
  expect(importsOf(ENTRY)).toContain('src/renderer/form/FormDesignView.tsx');                     // import { … } from
  expect(importsOf(ENTRY)).toContain('src/renderer/python/module-menu.ts');                       // import '…'
  expect(importsOf('src/renderer/design/hooks.ts')).not.toContain('src/renderer/form/FormDesignView.tsx');
  expect(run.has('src/renderer/datasheet/DatasheetView.tsx')).toBe(true);
});
it('the designers are the modules only design/entry.ts reaches: run code never loads them', () => {
  for (const f of ['form/FormDesignView.tsx', 'report/design/ReportDesignView.tsx', 'query/QueryDesignView.tsx', 'macro/MacroDesignView.tsx',
    'table-design/TableDesignView.tsx', 'python/ModuleEditorView.tsx', 'relations/RelationsView.tsx', 'designer/Designer.tsx', 'macro/ConvertMacrosDialog.tsx']) {
    expect(designers, f).toContain(`src/renderer/${f}`);
    expect(run.has(`src/renderer/${f}`), f).toBe(false);
  }
  expect(designers).toContain('src/shared/macro/to-python.ts');
  expect(designers.length, 'a designer module is now reached by run code').toBeGreaterThanOrEqual(DESIGNER_COUNT);
});
