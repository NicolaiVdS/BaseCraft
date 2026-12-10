import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CH } from '../shared/api';
import { parsePreloadShape } from './preload-shape';

const shape = parsePreloadShape(readFileSync('src/preload/index.ts', 'utf8'));
const methods = Object.entries(shape).flatMap(([g, ms]) => Object.entries(ms).map(([m, v]) => ({ name: `${g}.${m}`, ...v })));

describe('the preload shape', () => {
  it('finds the groups and methods of the preload', () => {
    expect(Object.keys(shape)).toHaveLength(26);
    expect(methods.length).toBeGreaterThanOrEqual(160);
    expect(shape.rows!.page).toEqual({ kind: 'invoke', ch: 'rowsPage' });
    expect(shape.autoCorrect!.applyProperties).toEqual({ kind: 'invoke', ch: 'autoCorrectApplyProperties' });
    expect(shape.base!.onDataChanged).toEqual({ kind: 'on', ch: 'baseDataChanged' });
    expect(shape.exchange!.onProgress).toEqual({ kind: 'on', ch: 'importProgress' });
  });
  it('names a channel that exists, and every on* method listens', () => {
    for (const m of methods) {
      if (m.ch) expect(CH, m.name).toHaveProperty(m.ch);
      if (/^on[A-Z]/.test(m.name.split('.')[1]!)) expect(['on', 'custom'], m.name).toContain(m.kind);
    }
  });
  it('leaves custom (browser-made) only the methods the Electron preload computes itself', () => {
    expect(methods.filter((m) => m.kind === 'custom').map((m) => m.name).sort()).toEqual(['app.isMisspelled', 'app.onCloseRequested', 'app.spellSuggestions']);
  });
});
