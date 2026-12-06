// Smoke test of the compose stack through Caddy (scripts/docker-smoke.sh): node scripts/docker-smoke.mjs https://localhost:18443
// It connects to 127.0.0.1 (Docker Desktop's IPv6 forward of `localhost` is not reliable) and names `localhost` for the certificate and the Host header.
// Caddy's local CA is not trusted here: only this script's own connections skip the check.
import https from 'node:https';

const base = process.argv[2]?.replace(/\/$/, '');
if (!base) { console.error('usage: node scripts/docker-smoke.mjs <https://host:port>'); process.exit(2); }
const u = new URL(base);
const origin = u.origin;
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`); if (!ok) failed++; };

/** One HTTPS request; a connection reset after an early answer (a refused big body) resolves as status 0. */
const request = (method, path, { headers = {}, body, timeout = 30000 } = {}) => new Promise((resolve, reject) => {
  const req = https.request({ host: '127.0.0.1', port: u.port || 443, servername: u.hostname, rejectUnauthorized: false, method, path, timeout, headers: { host: u.host, ...headers } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    res.on('error', reject);
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', reject);
  req.end(body);
});
const json = (body) => ({ headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });

// the proxy may need a moment after its container is up
let health;
for (let i = 0; ; i++) { try { health = await request('GET', '/healthz', { timeout: 5000 }); break; } catch (e) { if (i >= 12) throw e; await new Promise((r) => setTimeout(r, 2500)); } }
check('healthz', health.status === 200 && health.body.toString() === 'ok', health.status);
const page = await request('GET', '/login');
check('login page', page.status === 200 && /<form|<input/i.test(page.body.toString()), page.status);
check('security headers from the app', !!page.headers['content-security-policy'] && page.headers['x-content-type-options'] === 'nosniff', JSON.stringify(page.headers));
check('HSTS from the proxy', /max-age=[0-9]+/.test(String(page.headers['strict-transport-security'])), String(page.headers['strict-transport-security']));
const bad = await request('POST', '/api/login', json({ user: 'nobody', password: 'wrong' }));
check('a wrong password is refused', bad.status === 401 || bad.status === 403, bad.status);
const login = await request('POST', '/api/login', json({ user: 'g4_alice', password: 'g4_alice-pw' }));
check('database login', login.status === 200, `${login.status} ${login.body}`);
const cookies = [login.headers['set-cookie'] ?? []].flat();
check('session cookie is Secure and host-bound', cookies.some((c) => /^__Host-bc_session=/.test(c) && /; Secure/i.test(c)), String(cookies));
const cookie = cookies.map((c) => c.split(';')[0]).join('; ');
const post = (path, body) => { const j = json(body); return request('POST', path, { ...j, headers: { ...j.headers, cookie } }); };

const pdf = await post('/api/report/pdf', { report: 'R_Sales', html: '<!doctype html><html><body><h1>Smoke test</h1><p>Sales ledger</p></body></html>', landscape: false });
check('PDF made by the Chromium sidecar', pdf.status === 200 && pdf.headers['content-type'] === 'application/pdf' && pdf.body.subarray(0, 5).toString() === '%PDF-' && pdf.body.length > 1000, `${pdf.status} ${pdf.body.length} ${pdf.body.subarray(0, 120)}`);
const csv = await post('/api/export', { format: 'csv', name: 'g4_sales', source: { ref: { kind: 'table', name: 'g4_sales' } }, spec: { delimiter: ';', qualifier: '"', hasHeader: true, encoding: 'utf-8' } });
const text = csv.body.toString();
check('CSV export of the rows the login may read', csv.status === 200 && text.includes('Alice item 1') && !text.includes('Bob item'), `${csv.status} ${text.slice(0, 80)}`);
// Caddy answers 413 from the Content-Length alone and may close the connection before the body is sent: a reset is a refusal too
const big = await post('/api/report/pdf', { report: 'R_Sales', html: 'x'.repeat(21 * 1024 * 1024), landscape: false }).then((r) => r.status, () => 0);
check('a body over the proxy limit is refused', big === 413 || big === 0, big);
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
