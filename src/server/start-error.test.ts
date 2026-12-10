import { describe, expect, it } from 'vitest';
import { explainBase, explainListen, explainWrite } from './start-error';

const err = (code: string, message = code) => Object.assign(new Error(message), { code });

describe('web-05: a start that fails says the cause and the remedy', () => {
  it('names the file, the cause and what to do, for every code a base file can fail with', () => {
    for (const c of ['fileMissing', 'fileDenied', 'fileInUse', 'notBasecraft', 'damaged', 'newerMajor', 'needsMigration', 'needsDesigner', 'cannotOpen']) {
      const t = explainBase(err(c), '/data/a.basecraftr');
      expect(t, c).toContain('/data/a.basecraftr');
      expect(t, c).not.toBe(`/data/a.basecraftr: ${c}`);
      expect(t.length, c).toBeGreaterThan(60);
    }
  });
  it('a missing file in Docker points at the mount; a wrong user id at chown', () => {
    expect(explainBase(err('ENOENT'), '/data/a.basecraftr')).toMatch(/mounted/);
    expect(explainBase(err('EACCES'), '/data/a.basecraftr')).toMatch(/chown -R 1000:1000/);
    expect(explainBase(new Error('cannotOpen'), 'x')).toMatch(/complete/);
  });
  it('a port taken, a port that needs rights, an address that is not ours', () => {
    expect(explainListen(err('EADDRINUSE'), '0.0.0.0', 8080)).toMatch(/already used.*--port/);
    expect(explainListen(err('EACCES'), '0.0.0.0', 80)).toMatch(/1024/);
    expect(explainListen(err('EADDRNOTAVAIL'), '10.9.9.9', 8080)).toMatch(/not an address/);
  });
  it('a file the server cannot write', () => {
    expect(explainWrite(err('EROFS'), '/data/audit.log')).toMatch(/read-only/);
    expect(explainWrite(err('EACCES'), '/data/audit.log')).toMatch(/1000/);
    expect(explainWrite(err('ENOENT'), '/data/audit.log')).toMatch(/does not exist/);
  });
});
