import { expect, it, vi } from 'vitest';
import { replaceFile } from './replace-file';

const refused = (code: string) => () => { throw Object.assign(new Error(code), { code }); };

it('tries again while the file is held, and gives up with the error', () => {
  const twice = vi.fn().mockImplementationOnce(refused('EPERM')).mockImplementationOnce(refused('EBUSY'));
  replaceFile('a', 'b', twice);
  expect(twice).toHaveBeenCalledTimes(3);
  expect(() => replaceFile('a', 'b', refused('EPERM'))).toThrow('EPERM');
});
it('any other error is told at once', () => {
  const f = vi.fn(refused('ENOENT'));
  expect(() => replaceFile('a', 'b', f)).toThrow('ENOENT');
  expect(f).toHaveBeenCalledTimes(1);
});
