import { describe, expect, it, vi } from 'vitest';
import { failure } from './http';

describe('what a browser reads of an error', () => {
  it('has no path of the server in it, whatever the code', () => {
    expect(failure(new Error('bc:linkUnavailable|cannotOpen|C:\\Users\\x\\a.basecraft'))).toBe('bc:linkUnavailable|cannotOpen|');
    expect(failure(new Error('bc:linkUnavailable|missingFile|/srv/data/a.basecraft'))).toBe('bc:linkUnavailable|missingFile|');
    expect(failure(new Error('bc:notFound'))).toBe('bc:notFound');
    expect(failure(new Error('bc:webRefused|rights|Clients'))).toBe('bc:webRefused|rights|Clients');
  });

  it('hands a browser only the codes it has a message for, with the parts that are safe', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const internal = 'bc:serverError|internal|Internal server error';
    for (const m of [
      'bc:odbc|failed|[Microsoft][ODBC SQL Server Driver] login failed for user sa on host db1',
      'bc:passThroughLost||connection to 10.0.0.5 reset',
      'bc:fileDamaged|D:\\data\\a.basecraft|page 7',
      'bc:unknown|SELECT secret FROM t',
      'bc:dataFileInUse||alice (PC-ALICE)',
      'bc:repairInUse|alice@PC-ALICE',
      'bc:migrateCount|Orders|12',
      'bc:neverHeardOf',
      'plain driver text'
    ]) expect(failure(new Error(m))).toBe(internal);
    expect(failure('not an error')).toBe(internal);
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();
  });

  it('keeps the ordinary messages of a published form readable', () => {
    for (const m of ['bc:notFound', 'bc:invalidArgument', 'bc:readOnly', 'bc:busy', 'bc:cancelled', 'bc:invalidFilter', 'bc:tooManyFilters', 'bc:webRefused|rights|Clients',
      'bc:webRefused|rights|Clients.Name', 'bc:webRefused|later', 'bc:webRefused|sql', 'bc:webRefused|tooMany', 'bc:missingParameter||Region', 'bc:invalidParameter|badValue|Region',
      'bc:timeout|30', 'bc:serverNotSupported|crosstab|postgresql', 'bc:serverFunction|Format|sqlserver', 'bc:queryBind|ambiguousField', 'bc:invalidQuery|unknownFunction',
      'bc:serverError|rateLimited', 'bc:serverError|busy']) expect(failure(new Error(m))).toBe(m);
  });

  it('cuts the detail of a known code that names something of the server, and a part of the wrong shape', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(failure(new Error('bc:notFound|unknownSource|Secret table'))).toBe('bc:notFound');
    expect(failure(new Error('bc:queryBind|unknownSource|Salaries'))).toBe('bc:queryBind|unknownSource');
    expect(failure(new Error('bc:webRefused|rights|C:\\x\\y'))).toBe('bc:webRefused|rights|');
    expect(failure(new Error('bc:webRefused|rights|' + 'x'.repeat(200)))).toBe('bc:webRefused|rights|');
    expect(failure(new Error('bc:timeout|soon'))).toBe('bc:timeout|');
    expect(failure(new Error('bc:serverNotSupported|noKey|Salaries'))).toBe('bc:serverNotSupported|noKey|');
    expect(failure(new Error('bc:serverError|notWritten|Salaries'))).toBe('bc:serverError|notWritten|see the server log');
    quiet.mockRestore();
  });
});
