import { describe, expect, it } from 'vitest';
import { multiUses, type MultiSource } from './access-multi-uses';

const P1: MultiSource = { remote: 'P1', field: 'Tags', table: 'P1_Tags' };
const P2: MultiSource = { remote: 'P2', field: 'Tags', table: 'P2_Tags' };
const fields: Record<string, string[]> = { P1: ['Id'], P2: ['Id'], Names: ['Id', 'Nom'], Other: ['Id', 'Note'], Both: ['Id', 'Tags'] };
const fieldsOf = (n: string) => fields[n];
const uses = (sql: string, multi = [P1, P2]) => multiUses(sql, multi, fieldsOf).map((m) => `${m.remote}.${m.field}`);

describe('multiUses: the multivalued fields a query names', () => {
  it('the field qualified by its table, bare, in brackets, with Value', () => {
    expect(uses('SELECT P1.Tags FROM P1')).toEqual(['P1.Tags']);
    expect(uses('SELECT [P1].[Tags] FROM [P1]')).toEqual(['P1.Tags']);
    expect(uses('SELECT P1.Tags.Value FROM P1')).toEqual(['P1.Tags']);
    expect(uses('SELECT [P1].[Tags].[Value] FROM [P1]')).toEqual(['P1.Tags']);
    expect(uses('SELECT Tags.Value FROM P1')).toEqual(['P1.Tags']);
    expect(uses('SELECT Tags FROM P1')).toEqual(['P1.Tags']);
    expect(uses('SELECT Id FROM P1 WHERE Tags.Value = 1')).toEqual(['P1.Tags']);
  });
  it('a field of the same name in another table of the query is not the parent\'s', () => {
    expect(uses('SELECT Names.Id, Other.Tags FROM Names INNER JOIN Other ON Names.Id = Other.Id', [{ remote: 'Names', field: 'Tags', table: 'Names_Tags' }])).toEqual([]);
    expect(uses('SELECT Names.Id, Names.Tags FROM Names INNER JOIN Other ON Names.Id = Other.Id', [{ remote: 'Names', field: 'Tags', table: 'Names_Tags' }, { remote: 'Other', field: 'Tags', table: 'Other_Tags' }])).toEqual(['Names.Tags']);
  });
  it('two parents that both have the field: only the one named is used', () => {
    expect(uses('SELECT P1.Id FROM P1 INNER JOIN P2 ON P1.Id = P2.Id WHERE P2.Tags.Value = \'x\'')).toEqual(['P2.Tags']);
    expect(uses('SELECT P1.Tags FROM P1 INNER JOIN P2 ON P1.Id = P2.Id')).toEqual(['P1.Tags']);
    expect(uses('SELECT P1.Id FROM P1 INNER JOIN P2 ON P1.Id = P2.Id')).toEqual([]);
  });
  it('a bare name that two tables could be is not guessed', () => {
    expect(uses('SELECT Tags FROM P1 INNER JOIN P2 ON P1.Id = P2.Id')).toEqual([]);
    expect(uses('SELECT Tags FROM P1 INNER JOIN Both ON P1.Id = Both.Id')).toEqual([]);   // Both has a plain Tags
    expect(uses('SELECT Id, Tags FROM P1 INNER JOIN Other ON P1.Id = Other.Id')).toEqual(['P1.Tags']);
  });
  it('an alias', () => {
    expect(uses('SELECT a.Tags FROM P1 AS a')).toEqual(['P1.Tags']);
    expect(uses('SELECT a.Tags.Value FROM P1 AS a INNER JOIN P2 AS b ON a.Id = b.Id')).toEqual(['P1.Tags']);
    expect(uses('SELECT b.Tags FROM P1 AS a INNER JOIN P2 AS b ON a.Id = b.Id')).toEqual(['P2.Tags']);
  });
  it('the name inside a string, a comment of a column, or another table\'s column is no use', () => {
    expect(uses('SELECT P1.Id FROM P1 WHERE P1.Id = \'Tags\'')).toEqual([]);
    expect(uses('SELECT P1.Id AS Tags FROM P1')).toEqual([]);
    expect(uses('SELECT Other.Note FROM Other WHERE Other.Note = \'P1.Tags\'')).toEqual([]);
  });
  it('* and Table.* over a parent name its field, one line each', () => {
    expect(uses('SELECT * FROM P1')).toEqual(['P1.Tags']);
    expect(uses('SELECT P1.* FROM P1 INNER JOIN Other ON P1.Id = Other.Id')).toEqual(['P1.Tags']);
    expect(uses('SELECT Other.* FROM P1 INNER JOIN Other ON P1.Id = Other.Id')).toEqual([]);
    expect(uses('SELECT * FROM Other')).toEqual([]);
  });
  it('a subquery, a union and a derived table are looked into with their own tables', () => {
    expect(uses('SELECT Id FROM Other WHERE Id IN (SELECT P1.Id FROM P1 WHERE P1.Tags.Value = 1)')).toEqual(['P1.Tags']);
    expect(uses('SELECT Id FROM P1 UNION SELECT Id FROM P2 WHERE P2.Tags = 3')).toEqual(['P2.Tags']);
    expect(uses('SELECT x.Id FROM (SELECT P1.Id, P1.Tags FROM P1) AS x')).toEqual(['P1.Tags']);
    expect(uses('SELECT Other.Id FROM Other WHERE EXISTS (SELECT 1 FROM Names WHERE Names.Id = Other.Id AND Other.Note = \'a\')')).toEqual([]);
  });
  it('a query that cannot be read is judged by the field qualified by its table only', () => {
    expect(uses('SELECT P1.Tags FROM P1 WHERE ((')).toEqual(['P1.Tags']);
    expect(uses('SELECT Tags FROM P1 WHERE ((')).toEqual([]);
  });
});
