// Brute-force and flood limits (G2). Memory only: a restart clears them (ponytail: a shared store if the server ever runs as several processes).
import net from 'node:net';

/** The network an address belongs to for a lock: /24 for IPv4, /64 for IPv6 (a guesser changes the last bits, not the network). */
export function ipPrefix(ip: string): string {
  if (net.isIPv4(ip)) return ip.split('.').slice(0, 3).join('.');
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return ipPrefix(v4[1]!);
  if (!net.isIPv6(ip)) return ip;
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}

/** The key of the per-address limit: the whole IPv4 address, the /64 of an IPv6 one (a client owns a /64 and rotates the rest at will). */
export function ipBucket(ip: string): string {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return v4[1]!;
  return net.isIPv6(ip) ? ipPrefix(ip) : ip;
}

export interface ThrottleOptions { perIp: number; windowMs: number; perAccount: number; lockMs: number; maxKeys: number; maxInFlight: number; maxDelayMs: number }
const DEFAULTS: ThrottleOptions = { perIp: 10, windowMs: 60_000, perAccount: 5, lockMs: 300_000, maxKeys: 10_000, maxInFlight: 8, maxDelayMs: 60_000 };

/** Failed logins. An attempt is counted when it STARTS (a burst of parallel guesses cannot run before the first answer), refused when attempts in flight plus failures reach
 *  the limit, and refunded when it succeeds. Three guards:
 *  - per address: `perIp` attempts a window;
 *  - per (account, network of the address): `perAccount` attempts, then a lock of `lockMs` (an attacker elsewhere does not lock the owner out of his own network);
 *  - per (account, network): a delay that doubles after each consecutive failure (1, 2, 4... up to a minute), waived for a network that recently signed in as that account. Never per account
 *    over all addresses: whoever guesses from one network must not be able to keep the owner, on another, from signing in with the right password (ponytail: a guesser spread over many
 *    networks is slowed by the per-address limit only; add a global budget if that is seen);
 *  and `maxInFlight` logins at once (each costs a password hash or a database connection). */
export class LoginThrottle {
  private ips = new Map<string, { n: number; until: number }>();
  private pairs = new Map<string, { n: number; until: number }>();
  private accounts = new Map<string, { fails: number; last: number }>();
  private known = new Map<string, number>();
  private inFlight = 0;
  private readonly o: ThrottleOptions;
  constructor(private readonly now: () => number = Date.now, o: Partial<ThrottleOptions> = {}) { this.o = { ...DEFAULTS, ...o }; }

  /** `null`: go on (and call `end`); else why not. `account` is the canonical key of the resolved account (the typed name for an unknown one). */
  begin(ip: string, account: string): 'busy' | 'address' | 'account' | null {
    const t = this.now(), pk = `${account}|${ipPrefix(ip)}`;
    if (this.inFlight >= this.o.maxInFlight) return 'busy';
    const ib = ipBucket(ip), i = this.ips.get(ib), p = this.pairs.get(pk), a = this.accounts.get(pk);
    if (i && i.until > t && i.n >= this.o.perIp) return 'address';
    if (p && p.until > t && p.n >= this.o.perAccount) return 'account';
    const trusted = (this.known.get(pk) ?? 0) > t;
    if (!trusted && a && a.fails > 0 && t < a.last + Math.min(this.o.maxDelayMs, 1000 * 2 ** (a.fails - 1))) return 'account';
    this.ips.set(ib, i && i.until > t ? { n: i.n + 1, until: i.until } : { n: 1, until: t + this.o.windowMs });
    this.pairs.set(pk, { n: (p && p.until > t ? p.n : 0) + 1, until: t + this.o.lockMs });
    this.inFlight++;
    this.cap();
    return null;
  }
  end(ip: string, account: string, ok: boolean): void {
    const t = this.now(), pk = `${account}|${ipPrefix(ip)}`;
    this.inFlight = Math.max(0, this.inFlight - 1);
    if (!ok) { const a = this.accounts.get(pk); this.accounts.set(pk, { fails: (a?.fails ?? 0) + 1, last: t }); return; }
    const i = this.ips.get(ipBucket(ip));
    if (i) this.ips.set(ipBucket(ip), { ...i, n: Math.max(0, i.n - 1) });
    this.pairs.delete(pk); this.accounts.delete(pk);
    this.known.set(pk, t + 30 * 86_400_000);
    this.cap();
  }
  /** An attempt that was not one (the server was full): it counts for nothing. */
  cancel(ip: string, account: string): void {
    const pk = `${account}|${ipPrefix(ip)}`;
    this.inFlight = Math.max(0, this.inFlight - 1);
    const i = this.ips.get(ipBucket(ip)), p = this.pairs.get(pk);
    if (i) this.ips.set(ipBucket(ip), { ...i, n: Math.max(0, i.n - 1) });
    if (p) this.pairs.set(pk, { ...p, n: Math.max(0, p.n - 1) });
  }
  private cap(): void {
    for (const m of [this.ips, this.pairs, this.accounts, this.known] as Map<string, unknown>[]) {
      if (m.size <= this.o.maxKeys) continue;
      this.sweep();
      for (const k of m.keys()) { if (m.size <= this.o.maxKeys) break; m.delete(k); } // oldest first
    }
  }
  sweep(): void {
    const t = this.now();
    for (const [k, v] of this.ips) if (v.until <= t) this.ips.delete(k);
    for (const [k, v] of this.pairs) if (v.until <= t) this.pairs.delete(k);
    for (const [k, v] of this.accounts) if (t > v.last + this.o.maxDelayMs * 5) this.accounts.delete(k);
    for (const [k, v] of this.known) if (v <= t) this.known.delete(k);
  }
}

/** A token bucket: `rate` calls a second, up to `burst` at once. */
export class Bucket {
  private tokens: number;
  private at: number;
  constructor(private readonly rate: number, private readonly burst: number, private readonly now: () => number = Date.now) { this.tokens = burst; this.at = now(); }
  take(): boolean {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.at) / 1000) * this.rate);
    this.at = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
