// The arguments of the panel's calls (the renderer is trusted less than the main process: every value is checked).
import type { ServeBind } from '../../shared/serve';

const bad = (): never => { throw new TypeError('bc:invalidArgument'); };
const text = (v: unknown, max: number): string => (typeof v === 'string' && v.length >= 1 && v.length <= max && !/[\u0000-\u001f]/.test(v) ? v : bad());
const roles = (v: unknown): string[] => (Array.isArray(v) && v.length <= 64 ? v.map((r) => text(r, 255)) : bad());

export type AccountCall =
  | { op: 'add'; name: string; password: string; roles: string[] } | { op: 'password'; name: string; password: string } | { op: 'roles'; name: string; roles: string[] }
  | { op: 'disable'; name: string; disabled: boolean } | { op: 'remove'; name: string };

export const serveArgs = {
  start(port: unknown, bind: unknown): { port: number; bind: ServeBind } {
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 0 || port > 65535 || (bind !== 'local' && bind !== 'all')) return bad();
    return { port, bind };
  },
  count: (n: unknown): number => (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 500 ? n : bad()),
  /** `arg` is the password (add, password), the roles (roles) or the flag (disable); `more` the roles of an add. */
  account(op: unknown, name: unknown, arg: unknown, more: unknown): AccountCall {
    const n = text(name, 128);
    switch (op) {
      case 'add': return { op, name: n, password: text(arg, 512), roles: more === undefined ? [] : roles(more) };
      case 'password': return { op, name: n, password: text(arg, 512) };
      case 'roles': return { op, name: n, roles: roles(arg) };
      case 'disable': return typeof arg === 'boolean' ? { op, name: n, disabled: arg } : bad();
      case 'remove': return { op, name: n };
      default: return bad();
    }
  },
};
