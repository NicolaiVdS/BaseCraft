import { describe, expect, it } from 'vitest';
import { filterQuerySql, stateOfTabs, tabsOfState, whereOfTabs } from './filter-forms';

describe('Filter By Form tabs', () => {
  it('one tab is the per-field filter', () => {
    const s = stateOfTabs([{ City: '= "Paris"', N: '> 3' }]);
    expect(s.items).toEqual([{ field: 'City', criteria: '= "Paris"' }, { field: 'N', criteria: '> 3' }]);
    expect(s.applied).toBeNull();
    expect(tabsOfState(s)).toEqual([{ City: '= "Paris"', N: '> 3' }]);
  });
  it('several tabs are a Where Condition, tabs ORed, criteria ANDed, read by the criteria reader', () => {
    const s = stateOfTabs([{ City: '= "Paris"', N: '> 3' }, { City: 'Is Null' }, {}]);
    expect(s.items).toEqual([]);
    expect(s.applied).toBe('([City] = "Paris" And [N] > 3) Or ([City] Is Null)');
    expect(s.tabs).toHaveLength(2);
  });
  it('a quote in a value stays a quote, a wildcard a Like', () => {
    expect(whereOfTabs([{ Name: '= "O\'Hara ""Jr"""' }, { Name: 'Like "a*"' }])).toBe('([Name] = "O\'Hara ""Jr""") Or ([Name] Like "a*")');
  });
  it('nothing typed, no filter', () => {
    expect(stateOfTabs([{}, { A: ' ' }]).items).toEqual([]);
    expect(stateOfTabs([{}]).active).toBe(false);
  });
  it('saves as a query', () => {
    expect(filterQuerySql('T', '[A] = 1', [{ field: 'B', dir: 'desc' }])).toBe('SELECT [T].* FROM [T] WHERE [A] = 1 ORDER BY [B] DESC');
  });
});
