import { describe, expect, it } from 'vitest';
import { failure } from './http';

describe('what a browser reads of an error', () => {
  it('has no path of the server in it, whatever the code', () => {
    expect(failure(new Error('bc:linkUnavailable|cannotOpen|C:\\Users\\x\\a.basecraft'))).toBe('bc:linkUnavailable|cannotOpen|');
    expect(failure(new Error('bc:linkUnavailable|missingFile|/srv/data/a.basecraft'))).toBe('bc:linkUnavailable|missingFile|');
    expect(failure(new Error('bc:notFound'))).toBe('bc:notFound');
    expect(failure(new Error('bc:webRefused|rights|Clients'))).toBe('bc:webRefused|rights|Clients');
  });
});
