import { describe, expect, it } from 'vitest';

describe('printAccessSql', () => {
  it('parenthesises a join nested on the left, as Access wants', async () => {
    const { parseSql } = await import('./sql-parser');
    const { printAccessSql, printSql } = await import('./print');
    const q = parseSql('SELECT a.x FROM A AS a INNER JOIN B AS b ON a.id = b.id INNER JOIN C AS c ON b.id = c.id');
    expect(printSql(q)).not.toContain('(');
    expect(printAccessSql(q)).toBe('SELECT [a].[x]\nFROM ([A] AS [a] INNER JOIN [B] AS [b] ON [a].[id] = [b].[id]) INNER JOIN [C] AS [c] ON [b].[id] = [c].[id];');
    expect(printSql(q)).not.toContain('(');   // the flag is reset
  });
});

describe('printAccessSql: deeper joins', () => {
  const sql = async (s: string): Promise<string> => { const { parseSql } = await import('./sql-parser'); const { printAccessSql } = await import('./print'); return printAccessSql(parseSql(s)).split('\n')[1]!; };
  it('((A J B) J C) J D, with mixed INNER and LEFT', async () => {
    expect(await sql('SELECT a.x FROM A AS a INNER JOIN B AS b ON a.i = b.i LEFT JOIN C AS c ON b.i = c.i INNER JOIN D AS d ON c.i = d.i'))
      .toBe('FROM (([A] AS [a] INNER JOIN [B] AS [b] ON [a].[i] = [b].[i]) LEFT JOIN [C] AS [c] ON [b].[i] = [c].[i]) INNER JOIN [D] AS [d] ON [c].[i] = [d].[i];');
  });
  it('a join nested on the right and a join on the left', async () => {
    expect(await sql('SELECT a.x FROM A AS a INNER JOIN (B AS b LEFT JOIN C AS c ON b.i = c.i) ON a.i = b.i INNER JOIN D AS d ON a.i = d.i'))
      .toBe('FROM ([A] AS [a] INNER JOIN ([B] AS [b] LEFT JOIN [C] AS [c] ON [b].[i] = [c].[i]) ON [a].[i] = [b].[i]) INNER JOIN [D] AS [d] ON [a].[i] = [d].[i];');
  });
});
