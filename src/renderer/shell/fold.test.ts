import { expect, it } from 'vitest';
import { fold } from '../../shared/fold';
import { fold as sqlFold } from '../../shared/expr/sql';
import { fold as navFold } from '../../shared/nav-view';
import { fold as comboFold } from './combobox-model';
import { foldKey } from './nav-menu';

it('fold ignores accents and case, whatever the machine language', () => {
  expect(fold('Éte ÀÇ')).toBe('ete ac');
  expect(fold('I')).toBe('i');         // never the Turkish dotless ı
  expect(fold('İ')).toBe('i');         // the dotted capital: its dot is a mark
  expect(fold('ǅ')).toBe(fold('ǆ'));
});
it('every module that searches or sorts by it shares the one function', () => {
  expect([sqlFold, navFold, comboFold, foldKey]).toEqual([fold, fold, fold, fold]);
  for (const f of [sqlFold, navFold, comboFold, foldKey]) expect(f).toBe(fold);
});
