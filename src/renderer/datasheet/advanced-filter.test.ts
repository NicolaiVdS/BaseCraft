import { describe, expect, it } from 'vitest';
import { f } from '../../shared/test-fixtures';
import { filterOfGrid, gridOfFilter } from './AdvancedFilterDialog';

describe('Advanced Filter/Sort grid', () => {
  const fields = [f('Nom', 'shortText'), f('Ville', 'shortText')];
  it('keeps tabs and sort through the query grid', () => {
    const tabs = [{ Ville: '"Paris"' }, { Ville: '"Lyon"', Nom: 'Like "A*"' }];
    const sort = [{ field: 'Nom', dir: 'desc' as const }];
    const grid = gridOfFilter('Clients', tabs, sort);
    expect(grid.columns.map((c) => c.field)).toEqual(['[Nom]', '[Ville]']);
    expect(filterOfGrid(grid, fields)).toEqual({ tabs, sort });
  });
});
