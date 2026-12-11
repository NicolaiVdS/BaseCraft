import { describe, expect, it } from 'vitest';
import { basePath } from './ipc-validate';

describe('basePath', () => {
  it('refuses a device path, however it is written', () => {
    for (const p of ['\\\\.\\pipe\\x.basecraft', '\\\\?\\C:\\x.basecraft', '//./pipe/x.basecraft', '\\\\?\\UNC\\h\\s\\x.basecraft']) expect(() => basePath(p), p).toThrow('bc:invalidArgument');
  });
  it('keeps a base on a network share', () => {
    expect(basePath('\\\\server\\share\\x.basecraft')).toBe('\\\\server\\share\\x.basecraft');
  });
});
