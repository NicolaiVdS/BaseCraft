import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseConfig } from './config';

const here = path.resolve('/srv/out-web/server');
const p = (argv: string[], env: NodeJS.ProcessEnv = {}, files: Record<string, string> = {}) => parseConfig(argv, env, here, (f) => files[f] ?? (() => { throw new Error('ENOENT'); })());

describe('server config', () => {
  it('defaults: localhost only, database accounts, no token, folders beside the built server', () => {
    const c = p(['--base', 'demo.basecraftr']);
    expect(c).toMatchObject({ host: '127.0.0.1', port: 8080, mode: 'database', token: '', tokenGenerated: false, sessionIdleSeconds: 1800, sessionMaxSeconds: 43200, refreshSeconds: 30, idleSeconds: 300, clientDir: path.resolve('/srv/out-web/client'), worker: path.join(here, 'worker.mjs') });
    expect(p(['--base', 'demo.basecraftr', '--dev', 'true'])).toMatchObject({ mode: 'dev', tokenGenerated: true });
    expect(p(['--base', 'demo.basecraftr', '--dev', 'true']).token.length).toBeGreaterThanOrEqual(24);
    expect(c.login).toBeUndefined();
  });
  it('command line over environment over file', () => {
    const files = { 'c.json': JSON.stringify({ base: 'f.basecraftr', port: 9000, host: '0.0.0.0', dev: 'true', token: 'file-token-0123456789', dbUser: 'u', dbPassword: 'fp' }) };
    expect(p(['--config', 'c.json'], {}, files)).toMatchObject({ port: 9000, host: '0.0.0.0', token: 'file-token-0123456789', login: { user: 'u', password: 'fp' } });
    expect(p(['--config', 'c.json'], { BASECRAFT_WEB_TOKEN: 'env-token-0123456789' }, files).token).toBe('env-token-0123456789');
    expect(p(['--config', 'c.json', '--port', '1234', '--token', 'cli-token-0123456789'], { BASECRAFT_WEB_TOKEN: 'env-token-0123456789' }, files)).toMatchObject({ port: 1234, token: 'cli-token-0123456789' });
  });
it('a config file may hold booleans and a list of host names (the JSON a person writes)', () => {    const files = { 'c.json': JSON.stringify({ base: 'f.basecraftr', trustProxy: true, chromiumNoSandbox: true, exportFormulaGuard: false, publicHost: ['A.example.com', 'b.example.com'], chromiumUrl: 'ws://chromium:9222' }) };    expect(p(['--config', 'c.json'], {}, files)).toMatchObject({ trustProxy: true, chromiumNoSandbox: true, exportFormulaGuard: false, publicHost: ['a.example.com', 'b.example.com'], chromiumUrl: 'ws://chromium:9222' });  });
  it('rotates the audit log at 10 MB and keeps 5 files unless told otherwise', () => {
    expect(p(['--base', 'd.basecraftr'])).toMatchObject({ auditMaxMb: 10, auditFiles: 5 });
    expect(p(['--base', 'd.basecraftr', '--auditMaxMb', '50', '--auditFiles', '12'])).toMatchObject({ auditMaxMb: 50, auditFiles: 12 });
    expect(() => p(['--base', 'd.basecraftr', '--auditFiles', '0'])).toThrow('auditFiles');
  });
  it('reads the proxy hops and the public host names', () => {
    expect(p(['--base', 'd.basecraftr'])).toMatchObject({ trustProxyHops: 1, publicHost: [] });
    expect(p(['--base', 'd.basecraftr', '--trustProxyHops', '2', '--publicHost', 'Shop.Example.com, www.example.com'])).toMatchObject({ trustProxyHops: 2, publicHost: ['shop.example.com', 'www.example.com'] });
  });
  it('refuses what it cannot serve safely', () => {
    expect(() => p([])).toThrow('no published base');
    expect(() => p(['--base', 'demo.basecraft'])).toThrow('.basecraftr');
    expect(() => p(['--base', 'd.basecraftr', '--dev', 'true', '--token', 'short'])).toThrow('16 characters');
    expect(() => p(['--base', 'd.basecraftr', '--token', 'long-enough-token-1234'])).toThrow('--dev true only');
    expect(() => p(['--base', 'd.basecraftr', '--auth', 'app'])).toThrow('needs --users');
    expect(() => p(['--base', 'd.basecraftr', '--auth', 'x'])).toThrow('auth');
    expect(p(['--base', 'd.basecraftr', '--auth', 'app', '--users', 'u.json'], { BASECRAFT_WEB_DB_USER: 'svc', BASECRAFT_WEB_DB_PASSWORD: 'pw' }).mode).toBe('app');
    expect(() => p(['--base', 'd.basecraftr', '--port', '99999'])).toThrow('port');
    expect(() => p(['--base', 'd.basecraftr', '--dbPassword', 'x'])).toThrow('not on the command line');
    expect(() => p(['--base'])).toThrow('usage');
    expect(() => p(['--base', 'd.basecraftr', '--config', 'missing.json'])).toThrow('config file');
  });
});
