import { describe, expect, it } from 'vitest';
import { catalogs } from './i18n/catalogs';
import { describeEntry, plainEntry, recoveryEntries, type RepairReport } from './repair';

const report = (o: Partial<RepairReport> = {}): RepairReport => ({
  complete: false, dataLost: true, rebuilt: false, objectsSaved: 3, picturesSaved: 1, lost: [], notes: [], sizeBefore: 10, sizeAfter: 8,
  tables: [
    { name: 'Clients', saved: 847, lostRanges: [{ from: 55, to: 107 }], lostRows: [], lostCount: 53, refused: 0, suspect: [], rejected: [], unreadable: false },
    { name: 'Notes', saved: 1, lostRanges: [], lostRows: [], lostCount: null, refused: 0, suspect: [], rejected: [], unreadable: false },
  ], ...o,
});

describe('what Repair tells', () => {
  it('a table with nothing lost gives no line; the rows lost give their count and their row numbers', () => {
    const e = recoveryEntries(report());
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ code: 'rowsLost', kind: 'table', name: 'Clients', params: { count: 53, where: '55–107', saved: 847 } });
  });

  it('a count that is not known says so, a table that could not be read, an object lost with and without its name, the notes', () => {
    const r = report({
      tables: [{ name: 'T', saved: 0, lostRanges: [{ from: 1, to: null }], lostRows: [], lostCount: null, refused: 0, suspect: [], rejected: [], unreadable: true }],
      lost: [{ kind: 'form', name: 'F1' }, { kind: 'picture', name: null, n: 2 }],
      notes: [{ code: 'orphans', table: 'Orders', detail: 'Customers', n: 4 }],
    });
    expect(recoveryEntries(r).map((x) => x.code)).toEqual(['tableUnreadable', 'rowsLostRange', 'objectLost', 'objectsLost', 'orphans']);
    expect(plainEntry(recoveryEntries(r)[1]!)).toContain('1…');
  });

  it('every sentence of every language has what it needs; the kind and the name are put in', () => {
    const e = recoveryEntries(report({ lost: [{ kind: 'query', name: 'Q' }] })).find((x) => x.code === 'objectLost')!;
    expect(describeEntry(catalogs.fr.repair, e)).toContain('requête');
    expect(describeEntry(catalogs.fr.repair, e)).toContain('Q');
    for (const l of Object.keys(catalogs) as (keyof typeof catalogs)[]) {
      for (const code of Object.keys(catalogs.en.repair.entry)) expect(catalogs[l].repair.entry[code as 'rowsLost'], `${l} ${code}`).toBeTruthy();
    }
    expect(describeEntry(catalogs.en.repair, { code: 'rowsLost', kind: 'table', name: 'Clients', params: { count: 53, where: '55–107', saved: 847 } })).toBe(
      'Table “Clients”: 53 rows were lost (row numbers 55–107); 847 rows were saved.');
  });
});
