// The size an answer to a browser may have: counted where the rows are READ, so that a page that would pass it is never built. A page over the cap answers `bc:tooLarge` and the browser's
// client asks it again in halves, down to one row; a single row is never refused for its size (a record is as large as it is).
export const MAX_ANSWER_BYTES = 32 * 1024 ** 2;

/** The bytes a value weighs in an answer (strings and binary by length, the rest by a small constant), counted up to `limit` and no further. */
export function sizeOf(v: unknown, limit = Infinity): number {
  let n = 0;
  const todo: unknown[] = [v];
  while (todo.length) {
    const x = todo.pop();
    if (typeof x === 'string') n += x.length;
    else if (x instanceof Uint8Array) n += x.byteLength;
    else if (Array.isArray(x)) { n += 2; for (const y of x) todo.push(y); }
    else if (x !== null && typeof x === 'object') { for (const [k, y] of Object.entries(x)) { n += k.length + 4; todo.push(y); } }
    else n += 8;
    if (n > limit) return n;
  }
  return n;
}

/** Counts the rows of one page as they are read. */
export class RowCap {
  private bytes = 0;
  private rows = 0;
  constructor(readonly max: number) {}
  add(row: unknown): void {
    this.rows++;
    this.bytes += sizeOf(row, this.max);
    if (this.bytes > this.max && this.rows > 1) throw new Error('bc:tooLarge');
  }
}

/** Every row of a statement, or `bc:tooLarge` as soon as the rows read weigh more than the cap (more than one row). */
export function readAll(stmt: { all(...p: never[]): unknown[]; iterate(...p: never[]): Iterable<unknown> }, params: unknown[], cap?: RowCap): unknown[][] {
  if (!cap) return stmt.all(...(params as never[])) as unknown[][];
  const out: unknown[][] = [];
  for (const row of stmt.iterate(...(params as never[]))) { cap.add(row); out.push(row as unknown[]); }
  return out;
}

/** The page `p` of a read that could not be counted row by row (a query, a server): over the cap, more than one row, is `bc:tooLarge`. */
export function capped<T extends { rows: unknown[] }>(max: number | undefined, p: T): T {
  if (max !== undefined && p.rows.length > 1 && sizeOf(p.rows, max) > max) throw new Error('bc:tooLarge');
  return p;
}
