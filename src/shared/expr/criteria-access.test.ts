// The criteria typed in a query grid, completed as Access does (Application.BuildCriteria on a French PC: criteria-access.fr.json).
// No Access needed: the table is data. A row is compared type by type; `DEVIATIONS` are the rows where we decided otherwise.
import { describe, expect, it } from 'vitest';
import { localeInfo } from '../locale-format';
import table from './criteria-access.fr.json';
import { toCanonical, type DisplayContext } from './localize';
import type { CriteriaType } from './criteria-text';
import { parseCanonical, sameTree } from './parser';

const FR: DisplayContext = { lang: 'fr', region: localeInfo('fr-FR') };
const TYPES: [keyof (typeof table.rows)[number], CriteriaType][] = [['text', 'text'], ['long', 'number'], ['date', 'date'], ['yesno', 'yesNo']];
const subst = (x: unknown): unknown => (Array.isArray(x) ? x.map(subst) : x && typeof x === 'object'
  ? ((x as { k?: string }).k === 'subject' ? { k: 'id', name: 'Champ' } : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, subst(v)]))) : x);

/** Rows where we do not do what BuildCriteria gives, by expression, with the reason (decided, not forgotten). Every other row of the table must be equal. */
const WHY: Record<string, string[]> = {
  'the same rows, written otherwise (Not x = y, True for Yes/On)': ['Pas Paris', 'Not Paris', 'Pas Vrai', 'Not True', 'Pas Null Et Pas Paris', 'Pas Paris Et Pas Lyon', 'Pas ""', 'Not ""', 'Oui', 'Non', 'Yes', 'No', 'On', 'Off', 'Pas Pas Null', 'Not Not Null'],
  'a date that cannot be one is refused here; Access reads a silent division or a quirk': ['31/02/2026', '29/02/2025', '31/04/2026', '00/00/0000', '01/01/0001', '1 2', '1 2 3', '1,2,3', '1 octobre 2026'],
  'a decimal number typed in a date field stays a number (Access reads 1,5 as the 5th of January)': ['1,5', '>1,5', '3,4', 'Entre 3,5 Et 4,5', '007,50', '1,0', '1,50'],
  'a function is an expression: Access quotes the digits that follow it for a text field (Date()-"7")': ['Date()-7', 'Date() - 7', '>=Date()-7', '>Date()-7', 'Date()+1', 'Date()+1 Ou Date()-1', 'Entre Date() Et Date()+7', 'Entre Date()-7 Et Date()', 'Between Date()-7 And Date()', '>Date()-7 Et <Date()', 'Month(Date())=10', 'Month([Le])=10', 'Len([Nom])>3'],
  'a name inside a function call is the field here, text for Access (Left(Nom;1))': ['Left(Nom;1)', 'Gauche(Nom;1)', 'Nz(a)'],
  'Access doubles the quotes of a function argument (a bug: DateAdd("\d"…), Format(…"""yyyy"""))': ['DateAdd("d";-7;Date())', 'Format(Date();"yyyy")'],
  'Access reads 1+1 in a text field as "1"+"1" (a concatenation); here the text typed': ['1+1', '1 + 1', '>1+1', '- 1', '--1', ',5'],
  'scientific notation and a trailing decimal separator are not read by the grid here': ['1e3', '1E3', '1,5E3', '1,'],
  'a number with a space or a comma thousands separator typed in a date field is read by Access as the year 500 (#1/1/500#): refused here': ['1 500', '>1 500', '> 1 500', '1,500'],
  'a lone ? is [?] for Access (a field name); here it is a wildcard': ['?'],
  'a list with commas or empty items is refused here (Access makes one text of it)': ['In (a,b)', 'In(a,b)', 'In(a;)', 'In(;a)', 'In(a;;b)', '>1,<5', '!=1'],
  'the quirks of a bare name in a call or a dotted name are not copied': ['Table1.Champ', 'Table1!Champ', 'Nom.Value', 'Nom!x', 'A.B', 'A!B', 'Clients.Nom', '[Clients].[Nom]', '[Table1].[Champ]', '[Table 1].[Champ 1]'],
  '(not read here) French In': ['Dans (a;b)'],
};
const DEVIATIONS: Record<string, string> = Object.fromEntries(Object.entries(WHY).flatMap(([why, es]) => es.map((e) => [e, why] as const)));
const ours = (expr: string, type: CriteriaType): unknown => {
  try { return subst(parseCanonical(toCanonical(expr, FR, { criteria: true, qualified: true, fields: [], fieldType: type }), { criteria: true, qualified: true })); } catch { return undefined; }
};
const theirs = (bc: string): unknown => {
  try { return parseCanonical(bc, { qualified: true }); } catch { return undefined; }   // `Champ` is the field of the table; the subject of ours is read as that id too
};

describe('criteria as BuildCriteria completes them (French PC)', () => {
  const known: string[] = [];
  let compared = 0, agree = 0;
  const unreadable: string[] = [];
  for (const row of table.rows) {
    for (const [col, type] of TYPES) {
      const bc = row[col] as string | null;
      if (bc === null || row.expr in DEVIATIONS) continue;
      const want = theirs(bc);
      if (want === undefined) { unreadable.push(row.expr); continue; }   // BuildCriteria's result is not an expression of ours
      const mine = ours(row.expr, type);
      compared++;
      if (mine !== undefined && sameTree(mine, want)) agree++;
      else { known.push(`${type} «${row.expr}» -> ${bc}`); }
    }
  }
  it('every row that is not a decided difference equals BuildCriteria', () => { expect(known).toEqual([]); });
  it('the decided differences are rows of the table', () => { const all = new Set(table.rows.map((r) => r.expr)); expect(Object.keys(DEVIATIONS).filter((e) => !all.has(e))).toEqual([]); });
  it('a result of BuildCriteria that is no expression of ours: a function Access names in French, a time with a single-digit second (#12/30/1899 10:30:0#), a dot read as a time (1.5), the year 500 of 1 500, an unbalanced quote', () => {
    const quirks = new Set(['a"', 'a"b', '10:30', '01/10/2026 10:30', '>10:30', '1.5', '1.50', '>1.5', '>1 500', '> 1 500', '1 500', '1,500', '+1', '0x10', '1.0', '2026-10-01 10:30', 'Paris"Lyon"', 'Entre 3.5 Et 4.5']);
    expect([...new Set(unreadable)].filter((e) => !quirks.has(e) && !/Dans|Aujourdhui|Maintenant|Date|Format|Left|Gauche|Nz|Ent\(|Int\(|Mois|Annee|Jour|NoSuch|Weekday|Year|Month|Day|Now|\(/.test(e))).toEqual([]);
    console.log(`BuildCriteria rows compared ${compared}, agree ${agree}, unreadable ${unreadable.length}`);
  });
});
