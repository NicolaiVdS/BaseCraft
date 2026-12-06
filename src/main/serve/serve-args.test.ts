import { describe, expect, it } from 'vitest';
import { serveArgs } from './serve-args';

describe('the panel\'s arguments', () => {
  it('accepts a port and a bind, nothing else', () => {
    expect(serveArgs.start(8443, 'all')).toEqual({ port: 8443, bind: 'all' });
    for (const [p, b] of [[-1, 'local'], [65536, 'local'], [1.5, 'local'], ['80', 'local'], [8443, 'lan'], [8443, undefined]]) expect(() => serveArgs.start(p, b)).toThrow('bc:invalidArgument');
  });
  it('checks every account call', () => {
    expect(serveArgs.account('add', 'ana', 'a long password', ['staff'])).toEqual({ op: 'add', name: 'ana', password: 'a long password', roles: ['staff'] });
    expect(serveArgs.account('disable', 'ana', true, undefined)).toEqual({ op: 'disable', name: 'ana', disabled: true });
    for (const a of [['nope', 'ana'], ['add', ''], ['add', 'a\nb', 'x'], ['add', 'ana', 5], ['roles', 'ana', 'staff'], ['roles', 'ana', [1]], ['disable', 'ana', 'yes'], ['add', 'x'.repeat(129), 'p']] as unknown[][])
      expect(() => serveArgs.account(a[0], a[1], a[2], a[3]), String(a)).toThrow('bc:invalidArgument');
    expect(() => serveArgs.count(0)).toThrow(); expect(serveArgs.count(100)).toBe(100);
  });
});
