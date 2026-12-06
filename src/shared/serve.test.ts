import { describe, expect, it } from 'vitest';
import { publishedServerTables } from './serve';

describe('the published tables that reach a server with this PC\'s connection', () => {
  it('are the published ones that are server-linked, names compared without case; local and file-linked ones are not', () => {
    const published = [{ name: 'Clients' }, { name: 'docs' }, { name: 'Sales' }];
    expect(publishedServerTables(published, ['clients', 'Sales', 'Other'])).toEqual(['Clients', 'Sales']);
    expect(publishedServerTables(published, [])).toEqual([]);
  });
});
