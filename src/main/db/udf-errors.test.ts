// node:sqlite loses an error thrown by a function once a user aggregate has stepped in the same statement (see udf-errors.ts): every statement of a guarded connection still fails with it.
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { guardErrors } from './udf-errors';

class Boom extends Error {}
function connection(guard: boolean): { db: DatabaseSync; arm: (at: number) => void } {
  const db = new DatabaseSync(':memory:');
  if (guard) guardErrors(db);
  let n = 0, at = Infinity;
  db.function('boom', { deterministic: false, varargs: true }, () => { if (++n >= at) throw new Boom('boom'); return 1; });
  (db as unknown as { aggregate(n: string, o: unknown): void }).aggregate('mysum', { start: 0, step: (a: unknown, v: unknown) => (a as number) + Number(v), result: (a: unknown) => a });
  (db as unknown as { aggregate(n: string, o: unknown): void }).aggregate('badstep', { start: 0, step: (a: unknown, _v: unknown) => { if (++n >= at) throw new Boom('step'); return a; }, result: (a: unknown) => a });
  db.exec('CREATE TABLE j (id INTEGER PRIMARY KEY)');
  db.exec('BEGIN'); for (let i = 0; i < 50; i++) db.exec('INSERT INTO j DEFAULT VALUES'); db.exec('COMMIT');
  return { db, arm: (a) => { n = 0; at = a; } };
}
const METHODS = ['all', 'get', 'run'] as const;
const SHAPES = ['SELECT mysum(id) FROM j WHERE boom(id)', 'SELECT mysum(id) FROM (SELECT id FROM j WHERE boom(id))', 'SELECT badstep(id) FROM j'];

describe('node:sqlite without the guard (the measure)', () => {
  it('loses the error: all, get and run answer undefined, iterate fails with a TypeError', () => {
    const { db, arm } = connection(false);
    for (const sql of SHAPES) {
      for (const m of METHODS) { arm(20); expect(db.prepare(sql)[m]()).toBeUndefined(); }
      arm(20); expect(() => [...db.prepare(sql).iterate()]).toThrow(TypeError);
    }
  });
  it('keeps it when the function throws before the aggregate stepped, with a built-in aggregate, or in an aggregate result', () => {
    const { db, arm } = connection(false);
    for (const m of METHODS) { arm(1); expect(() => db.prepare(SHAPES[0]!)[m]()).toThrow(Boom); arm(20); expect(() => db.prepare('SELECT sum(id) FROM j WHERE boom(id)')[m]()).toThrow(Boom); }
  });
});

describe('a guarded connection', () => {
  it('throws the error of the function, whichever call and shape', () => {
    const { db, arm } = connection(true);
    for (const sql of SHAPES) {
      for (const m of METHODS) { arm(20); expect(() => db.prepare(sql)[m]()).toThrow(Boom); }
      arm(20); expect(() => [...db.prepare(sql).iterate()]).toThrow(Boom);
    }
  });
  it('answers as before when nothing throws, and a get with no row is undefined', () => {
    const { db, arm } = connection(true);
    arm(Infinity);
    expect(db.prepare('SELECT mysum(id) AS s FROM j').get()).toEqual({ s: 1275 });
    expect(db.prepare('SELECT id FROM j WHERE id < 0').get()).toBeUndefined();
    expect(db.prepare('SELECT id FROM j WHERE id < 0').all()).toEqual([]);
    expect([...db.prepare('SELECT id FROM j WHERE id < 3').iterate()]).toHaveLength(2);
  });
  it('keeps the arity of the functions it wraps', () => {
    const db = new DatabaseSync(':memory:');
    guardErrors(db);
    db.function('one', (x: unknown) => x as number);
    expect(db.prepare('SELECT one(5) AS v').get()).toEqual({ v: 5 });
    expect(() => db.prepare('SELECT one(5, 6)').get()).toThrow();
  });
});
