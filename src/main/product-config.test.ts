import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

// The electron-builder config (package.json), read as electron-builder reads it.
const require = createRequire(import.meta.url);
const full = require('../../package.json').build;

describe('product config', () => {
  it('the application owns .basecraft and .basecraftr', () => {
    expect(full.appId).toBe('dev.gdsolutions.basecraft');
    expect(full.fileAssociations.map((a: { ext: string }) => a.ext)).toEqual(['basecraft', 'basecraftr']);
    expect(full.fileAssociations.every((a: { rank: string }) => a.rank === 'Owner')).toBe(true);
  });

  it('the signing config refuses to run without a thumbprint', () => {
    const sha1 = process.env.BASECRAFT_SIGN_SHA1;
    delete process.env.BASECRAFT_SIGN_SHA1;
    try {
      expect(() => require('../../electron-builder.sign.cjs')).toThrow('BASECRAFT_SIGN_SHA1');
    } finally {
      if (sha1 !== undefined) process.env.BASECRAFT_SIGN_SHA1 = sha1;
    }
  });
});
