import { describe, expect, it, vi } from 'vitest';
import { modelReducer } from './QueryDesignView';
import { emptyQbe } from './qbe-edit';

vi.mock('../bridge', () => ({ api: {} }));
vi.mock('../datasheet/glide-keyboard', () => ({ installEditorCommitFix: () => {} })); // node, no DOM

// Save clears the unsaved mark of the grid that was written, not of one changed while the save was under way (then the close asks).
const clean = { design: emptyQbe(), positions: {}, invalid: {}, dirty: false, epoch: 0 };

describe('query designer model: clean', () => {
  it('clears the mark of the grid that was saved', () => {
    const edited = modelReducer(clean, { type: 'touch' });
    expect(edited.dirty).toBe(true);
    expect(modelReducer(edited, { type: 'clean', saved: edited }).dirty).toBe(false);
  });
  it('keeps the mark when the design or a table box changed while it was being written', () => {
    const written = modelReducer(clean, { type: 'touch' });
    const moved = modelReducer(written, { type: 'move', alias: 'T', p: { x: 5, y: 5 }, dirty: true });
    expect(modelReducer(moved, { type: 'clean', saved: written })).toBe(moved);
    const typed = { ...written, design: { ...written.design }, dirty: true };
    expect(modelReducer(typed, { type: 'clean', saved: written }).dirty).toBe(true);
  });
});
