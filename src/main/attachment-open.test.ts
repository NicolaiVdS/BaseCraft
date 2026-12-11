import { describe, expect, it } from 'vitest';
import { mayOpenAttachment } from './attachment-open';

describe('opening an attachment', () => {
  it('needs the page to have asked', async () => {
    await expect(mayOpenAttachment('a.txt', undefined, async () => true)).rejects.toThrow('bc:invalidArgument');
  });
  it('a document opens without a box of main', async () => {
    await expect(mayOpenAttachment('a.txt', true, async () => { throw new Error('asked'); })).resolves.toBe(true);
  });
  it('a program or script needs main\'s own confirmation, whatever the page says', async () => {
    await expect(mayOpenAttachment('setup.exe', true, async () => false)).resolves.toBe(false);
    await expect(mayOpenAttachment('run.PS1', true, async () => true)).resolves.toBe(true);
    let asked = 0;
    await mayOpenAttachment('x.bat', true, async () => { asked++; return true; });
    expect(asked).toBe(1);
  });
});
