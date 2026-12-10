import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalogs } from './catalogs';
import { flattenKeys } from './index';

// i18n-09: a text nothing uses is translated into 11 languages for nothing. A key is used when its whole name is written in the code
// (a t('…') call, a labelKey: '…'), or when the code builds its name (`prefix.${x}`, 'prefix.' + x): then every key under that prefix
// is taken as reachable. A plural form (_one, _other…) answers for its base key.
const SRC = join(__dirname, '..', '..');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' || e.name === 'i18n' ? [] : files(p);
  return /\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : [];
});

describe('catalogue keys', () => {
  it('every key of the English catalogue is used by the code (or reachable through a name it builds)', () => {
    const code = files(SRC).map((f) => readFileSync(f, 'utf8')).join('\n');
    const bases = [...new Set(flattenKeys(catalogs.en).map((k) => k.replace(/_(zero|one|two|few|many|other)$/, '')))];
    const builds = (prefix: string) => code.includes('`' + prefix + '${') || code.includes(`'${prefix}' +`) || code.includes(`"${prefix}" +`) || code.includes('`' + prefix);
    const unused = bases.filter((k) => {
      if (code.includes(k)) return false;
      const parts = k.split('.');
      for (let n = parts.length - 1; n >= 1; n--) if (builds(parts.slice(0, n).join('.') + '.')) return false;
      return true;
    });
    expect(unused).toEqual([]);
  });
});
