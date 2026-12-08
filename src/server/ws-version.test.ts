import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// ws before 8.23.1 keeps every automatic answer to a ping in memory when the peer never reads: the server needs the corrected release (8.23.1).
describe('ws', () => {
  it('is 8.23.1 or later, and pinned', () => {
    const v = (JSON.parse(readFileSync('node_modules/ws/package.json', 'utf8')) as { version: string }).version.split('.').map(Number);
    expect(v[0] === 8 ? v[1]! * 1000 + v[2]! : 0).toBeGreaterThanOrEqual(23_001);
    expect((JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> }).dependencies.ws).toMatch(/^8\.\d+\.\d+$/);
  });
});
