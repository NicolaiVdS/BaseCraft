import { expect, it } from 'vitest';
import { backupName } from './backup-name';

it('proposes <name>_YYYY-MM-DD.basecraft with the local date', () => {
  expect(backupName('/a/Ventes.basecraft', new Date(2026, 11, 5))).toBe('Ventes_2026-12-05.basecraft');
  expect(backupName('/d/Ventes.BASECRAFT', new Date(2026, 0, 9))).toBe('Ventes_2026-01-09.basecraft');
  expect(backupName('/a/Ventes.v2.basecraft', new Date(2026, 9, 31))).toBe('Ventes.v2_2026-10-31.basecraft');
});

it('the extension dot is literal', () => { expect(backupName('/a/Xbasecraft', new Date(2026, 0, 1))).toBe('Xbasecraft_2026-01-01.basecraft'); });
