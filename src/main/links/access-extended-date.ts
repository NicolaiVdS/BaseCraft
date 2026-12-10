// Date/Time Extended: a 42-byte slot holding "<days since 0001-01-01>:<12 digits seconds + 7 digits of 100 ns>:<scale>" as ASCII, then bytes
// that are not part of the value (leftovers, not zeros). The width of the days varies (15 or 19 digits seen). Only the UTC getters are used,
// so the result does not depend on the machine's time zone. mdb-reader 3.2.0 reads it with fixed offsets and the local year: not used.
const DAY_2000 = 730119; // days from 0001-01-01 to 2000-01-01
const MAX_DAYS = 3652058; // 9999-12-31

/** 'YYYY-MM-DD HH:MM:SS.fffffff' (7 digits), or null when the slot is not an extended date. */
export function extendedDate(slot: Buffer): string | null {
  const m = /^(\d{1,19}):(\d{19}):(\d)/.exec(slot.toString('latin1', 0, 42));
  if (!m) return null;
  const days = Number(m[1]), seconds = Number(m[2]!.slice(0, 12));
  if (days > MAX_DAYS || seconds >= 86400) return null;
  const d = new Date(Date.UTC(2000, 0, 1) + (days - DAY_2000) * 86400000 + seconds * 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getUTCFullYear(), 4)}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}.${m[2]!.slice(12)}`;
}
