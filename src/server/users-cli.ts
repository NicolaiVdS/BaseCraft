// `basecraft-web user ...`: the administrator's tool for the users file of application accounts (and for the roles of database logins).
import os from 'node:os';
import { Accounts } from './accounts';
import type { Audit } from './audit';

export async function runUsers(argv: string[], env: NodeJS.ProcessEnv, readStdin: () => Promise<string>, out: (s: string) => void, audit?: Audit): Promise<void> {
  const [cmd, ...rest] = argv;
  const o: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 2) { const k = rest[i], v = rest[i + 1]; if (!k?.startsWith('--') || v === undefined) throw new Error('usage: basecraft-web user list|add|passwd|roles|disable|enable|remove --users file --name name [--roles a,b]'); o[k.slice(2)] = v; }
  const a = new Accounts(o.users ?? env.BASECRAFT_WEB_USERS ?? 'basecraft-web-users.json');
  const name = o.name ?? '';
  const roles = (o.roles ?? '').split(',').map((r) => r.trim()).filter(Boolean);
  const password = async () => (env.BASECRAFT_WEB_NEW_PASSWORD ?? (await readStdin()).split(/\r?\n/)[0] ?? '');
  const done = (action: string, extra: Record<string, string> = {}) => { audit?.log({ ev: 'admin.user', action, name, by: os.userInfo().username, ...extra }); audit?.close(); };
  switch (cmd) {
    case 'list': for (const u of a.list()) out(`${u.name}\t${u.roles.join(',')}\t${u.hash ? 'password' : 'no password'}${u.disabled ? '\tdisabled' : ''}`); return;
    case 'add': await a.add(name, o.nopassword === 'true' ? null : await password(), roles); { out(`added ${name}`); return done('add', { roles: roles.join(',') }); }
    case 'passwd': await a.setPassword(name, await password()); { out(`password changed for ${name}`); return done('passwd'); }
    case 'roles': a.setRoles(name, roles); { out(`roles of ${name}: ${roles.join(',')}`); return done('roles', { roles: roles.join(',') }); }
    case 'disable': case 'enable': a.setDisabled(name, cmd === 'disable'); { out(`${cmd}d ${name}`); return done(cmd); }
    case 'remove': a.remove(name); { out(`removed ${name}`); return done('remove'); }
    default: throw new Error('usage: basecraft-web user list|add|passwd|roles|disable|enable|remove --users file --name name [--roles a,b]');
  }
}
