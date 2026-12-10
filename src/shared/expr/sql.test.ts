import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ExprRuntimeError, type Expr } from './ast';
import { evaluate, fromStored, truthy, type EvalEnv } from './evaluate';
import { fail, infoOf } from './library';
import { parseCanonical } from './parser';
import { compileSql, compileValue, type SqlCompileCtx, type SqlRef } from './sql';
import { createBaseFile, openBaseFile } from '../../main/db/file-format';
import { createTable, reconcile, tableDesign } from '../../main/db/schema';
import { defaultProps, quoteIdent, sameName, type TableDesign } from '../field-types';
import type { SelectQuery } from '../query/ast';
import type { SqlValue } from '../coerce';
import { CROSS_ROWS, CROSS_TABLE } from './cross-cases';

const LOCALE = 'fr-FR';
const T = CROSS_TABLE;
// CROSS_ROWS (rows 1–9), then a row of malformed values written by an external tool: text in REAL, a date without time
const DATA: SqlValue[][] = [...CROSS_ROWS, ['x', '1,5', 5, '2026-10-31', 1]];
// Table adoptée, créée hors de BaseCraft : colonne INT sans CHECK (texte, BLOB), entiers au-delà de 2^53.
const BIG = 2n ** 60n;
const BLOB = new Uint8Array([1, 2, 3]);
const EXT_DATA: Cell[][] = [
  [1, 1, 1.5, 'a'], [2, 10, '1,5', 'b'], [3, 'abc', null, null], [4, '1,5', 2, 'c'], [5, null, 0, ''],
  [6, BLOB, BLOB, BLOB], [BIG, BIG, 1e300, '12'],
];

type Cell = number | bigint | string | Uint8Array | null;
interface Src { design: TableDesign; ctx: SqlCompileCtx; rows: Record<string, Cell>[] }
let dir: string;
let db: DatabaseSync;
let src: Src; // table T
let ext: Src; // table X adoptée

const load = (name: string): Src => {
  const design = tableDesign(db, name);
  const ctx = { fields: design.fields.map((x) => ({ name: x.name, type: x.props.type, numberSize: x.props.numberSize })), locale: LOCALE };
  const rows = db.prepare(`SELECT * FROM ${quoteIdent(name)} ORDER BY "id"`);
  rows.setReadBigInts(true);
  return { design, ctx, rows: rows.all() as Record<string, Cell>[] };
};

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcsql-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, T);
  const ins = db.prepare('INSERT INTO "T" ("txt", "n", "i", "d", "b") VALUES (?, ?, ?, ?, ?)');
  for (const r of DATA) ins.run(...r);
  db.exec('CREATE TABLE "X" ("id" INTEGER PRIMARY KEY, "n" INT, "r" REAL, "s" TEXT)');
  const insX = db.prepare('INSERT INTO "X" VALUES (?, ?, ?, ?)');
  for (const r of EXT_DATA) insX.run(...r);
  reconcile(db);
  [src, ext] = [load('T'), load('X')];
});
afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const viaSql = (e: Expr, s: Src = src, c: SqlCompileCtx = s.ctx): number[] => {
  const { sql, params } = compileSql(e, c);
  const q = db.prepare(`SELECT "id" FROM ${quoteIdent(s.design.name)} WHERE ${sql} ORDER BY "id"`);
  q.setReadBigInts(true);
  return (q.all(...params) as { id: bigint }[]).map((r) => Number(r.id));
};

/** Résultat d'une ligne : vrai, faux, Null, ou code de l'erreur d'exécution. */
type Outcome = boolean | null | string;
const outcome = (run: () => boolean | null): Outcome => {
  try {
    return run();
  } catch (err) {
    if (err instanceof ExprRuntimeError) return err.code;
    throw err;
  }
};

/** Champs lus à la demande, comme bc_val : un BLOB n'échoue que si l'expression lit ce champ. */
const envFor = (s: Src, row: Record<string, Cell>, subject?: string): EvalEnv => {
  const field = (name: string) => {
    const fd = s.design.fields.find((x) => sameName(x.name, name)) ?? fail('unknownField');
    return fromStored(fd, row[fd.name]);
  };
  return { field, get subject() { return subject === undefined ? undefined : field(subject); }, now: () => new Date(), locale: LOCALE };
};

async function evalOutcomes(e: Expr, s: Src, subject?: string): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const row of s.rows) {
    let v: Awaited<ReturnType<typeof evaluate>>;
    try {
      v = await evaluate(e, envFor(s, row, subject));
    } catch (err) {
      if (err instanceof ExprRuntimeError) { out.push(err.code); continue; }
      throw err;
    }
    out.push(outcome(() => truthy(v, infoOf(LOCALE))));
  }
  return out;
}

/** Mode 'throw', ligne par ligne : 1/0/NULL ou l'erreur levée par bc_truth. */
function sqlOutcomes(e: Expr, s: Src, c: SqlCompileCtx): Outcome[] {
  const { sql, params } = compileSql(e, c, { onError: 'throw' });
  const q = db.prepare(`SELECT ${sql} AS r FROM ${quoteIdent(s.design.name)} WHERE "id" = ?`);
  q.setReadBigInts(true);
  return s.rows.map((row) => outcome(() => {
    const r = (q.get(...params, row.id) as { r: number | bigint | null }).r;
    return r === null ? null : Number(r) !== 0;
  }));
}

/** Mode 'null' (WHERE) : mêmes lignes que l'évaluateur ; mode 'throw' : même résultat ou même erreur, ligne par ligne. */
async function check(e: Expr, s: Src = src, subject?: string, msg?: string): Promise<Outcome[]> {
  const c = { ...s.ctx, subject };
  const ev = await evalOutcomes(e, s, subject);
  expect(viaSql(e, s, c), msg).toEqual(s.rows.filter((_, k) => ev[k] === true).map((r) => Number(r.id)));
  expect(sqlOutcomes(e, s, c), msg).toEqual(ev);
  return ev;
}

const CASES = ['[txt] = "dupont"', '[txt] Like "D*"', '[txt] & "x" = "Dupontx"', '[n] > 1.5', '[n] Between 1 And 3', '[n] In (1, 2)',
  '[d] >= #2026-10-01#', '[d] + 30 > #2026-11-01#', '[b] = True', 'Not [b]', '[txt] Is Null', 'Len([txt]) > 3', 'IIf([n] > 2, "a", "b") = "a"',
  'Year([d]) = 2026', '[txt] = "O\'Brien"', '[txt] = "50%"', '[txt] Like "*;*"', 'UCase([txt]) = "ÉTÉ"',
  // entiers et logique à trois valeurs
  '[i] > 1', '[i] >= -4 And [i] < 3', '[i] = 2 Or [i] Is Null', 'Not ([i] > 2)', '[i] Is Not Null And Not [i] = 7', '[i] <> [id]',
  '[i] > 2 Or [txt] = "été"', 'Null And [i] > 2', 'Null Or [i] > 2', '[b] Xor [i] > 2', 'Not ([txt] Like "d*")',
  // Empty, texte numérique, erreurs de ligne
  'Nz([n]) = 0', 'Nz([txt]) = ""', '[txt] * 2 > 0', '[txt]', '[n]', '1 / [n] > 1', '[n] In (0, 1 / [n])', '[d] = "31/10/2026 06:00:00"',
  '[b] = -1', '[b] = 1', '([txt] Is Null) & "" = "True"', '[n] & "" = "2,5"', 'True', 'Null',
  // IIf evaluates only the chosen branch (Access); a Null condition takes the false one; the condition's error is IIf's
  'IIf([n] = 0, 0, 1 / [n]) > 0.5', 'IIf([i] > 2, 1 / 0, 1) = 1', 'IIf([i] > 2, 1 / 0, 1) Is Null', 'IIf(Null, 1 / 0, 1) = 1', 'IIf([txt] * 1 > 1, 1, 2) = 2',
  'IIf([n] > 1, IIf([i] > 2, 1 / 0, [i]), 1 / [n]) > 0',
];
const EXT_CASES = ['[n] > 5', '[n] < 5', '[n] = 1', '[n] + 0 > 5', '[n] In (1, 10)', '[n] Is Not Null', 'Not [n] Is Null', '[n] Is Null Or [n] > 5',
  '[r] > 0', '[s] Is Null', '[s] Is Not Null', '[s] & "" = ""', '[s] Like "*"', '[id] > 100', '[n] = [id]', '[id] Is Not Null'];

describe('compileSql: cross-check with the evaluator', () => {
  it.each(CASES)('%s', async (s) => { await check(parseCanonical(s)); });

  it.each(EXT_CASES)('adopted table without CHECK: %s', async (s) => { await check(parseCanonical(s), ext); });

  // value-list filters: 8 or more `x = constant` terms of one subject are one bc_oreq call
  const EQ = (f: string, vals: string[], tail = '') => vals.map((v) => `${f} = ${v}`).join(' Or ') + tail;
  const ORS = [
    EQ('[txt]', ['"dupont"', '"DUPONT"', '"été"', '"a"', '"b"', '"c"', '"d"', '"e"', '""']),
    EQ('[txt]', ['"dupont"', '"été"', '"a"', '"b"', '"c"', '"d"', '"e"', '"f"'], ' Or [txt] Is Null'),
    EQ('[n]', ['1', '2', '-3', '2.5', '4', '5', '6', '7'], ' Or [n] Is Null'),
    EQ('[n]', ['1', '2', 'Null', '3', '4', '5', '6', '7']),
    EQ('[n]', ['1', '2', '"abc"', '3', '4', '5', '6', '7']),
    EQ('[txt]', ['1', '2', '3', '4', '5', '6', '7', '8']),
    EQ('[i]', ['1', '2', '3', '4', '5', '6', '7', '8'], ' And [i] > 2'),
    EQ('[d]', ['#2026-10-01#', '#2026-10-31#', '#2026-11-01#', '1', '2', '3', '4', '5']),
    EQ('[b]', ['True', 'False', '1', '0', '-1', '2', '3', '4']),
    '[n] = 1 Or ' + EQ('[txt]', ['"a"', '"b"', '"c"', '"d"', '"e"', '"f"', '"g"', '"h"']) + ' Or [n] = 2',
  ];
  const swapAll = (e: string) => e.replace(/\[txt\] = ("[^"]*")/g, '$1 = [txt]');
  const TEXTS = ['"strasse"', '"σ"', '"s"', '"fi"', '"ab"', '"i"', '"a"', '"b"'];
  const ORS2 = [
    EQ('[txt]', TEXTS), EQ('[txt]', ['"straße"', '"ς"', '"ſ"', '"ﬁ"', '"a­b"', '"İ"', '"a"', '"b"']),
    EQ('[txt]', ['"dupont"', '"d‍upont"', '"DUPONT"', '"a"', '"b"', '"c"', '"d"', '"e"']),
    EQ('[txt]', ['"dupont"', '"été"', '"a"', '"b"', '"c"', '"d"', '"e"', '"f"']) + ' Or [n] = 1',
    EQ('[n]', ['1', '2', '3', '4', '5', '6', '7', '99999999999999999999']),
    '1 = [n] Or 2 = [n] Or 3 = [n] Or 4 = [n] Or 5 = [n] Or 6 = [n] Or 7 = [n] Or 8 = [n]', // literal = field: not grouped
    EQ('[n]', ['1', '2', '3', '4']) + ' Or ' + EQ('[i]', ['1', '2', '3', '4', '5', '6', '7', '8']) + ' Or ' + EQ('[n]', ['5', '6', '7', '8']),
  ];
  it('text rows that only the collator equates (ß/ss, ς/σ, ſ, ﬁ, soft hyphen, ZWJ, İ), as the evaluator', async () => {
    const rows = ['straße', 'STRASSE', 'strasse', 'σ', 'ς', 'ſ', 's', 'ﬁ', 'fi', 'a­b', 'ab', 'İ', 'i', 'I', 'ı', 'd‍upont', 'dupont'];
    db.exec('CREATE TABLE IF NOT EXISTS "Z" ("id" INTEGER PRIMARY KEY, "txt" TEXT)');
    db.exec('DELETE FROM "Z"');
    const ins = db.prepare('INSERT INTO "Z" ("txt") VALUES (?)');
    for (const r of rows) ins.run(r);
    const z: Src = { ...load('Z') };
    // baseline: the same terms as `"text" = [txt]` (not grouped, one bc_op Or per term) in the same database and text order
    const swap = (e: string) => e.replace(/\[txt\] = ("[^"]*")/g, '$1 = [txt]');
    for (const s of ORS2.slice(0, 3)) {
      expect(viaSql(parseCanonical(s), z), s).toEqual(viaSql(parseCanonical(swap(s)), z));
      expect(viaSql(parseCanonical(s), z).length).toBeGreaterThan(0);
    }
  });
  it('a long chain of other terms is still refused as too complex (depth guard), and two lists in one expression agree', () => {
    const many = Array.from({ length: 600 }, (_, k) => `[n] > ${k}`).join(' Or ');
    expect(() => compileSql(parseCanonical(EQ('[txt]', TEXTS) + ' Or ' + many), src.ctx)).toThrow(/tooComplex/);
    const two = EQ('[txt]', ['"dupont"', '"a"', '"b"', '"c"', '"d"', '"e"', '"f"', '"g"']) + ' Or ' + EQ('[txt]', ['"été"', '"h"', '"i"', '"j"', '"k"', '"l"', '"m"', '"n"']);
    expect(viaSql(parseCanonical(two))).toEqual(viaSql(parseCanonical(swapAll(two))));
  });
  it.each([...ORS, ...ORS2.slice(3)])('or-equals %s', async (s) => {
    await check(parseCanonical(s));
    await check(parseCanonical(s, { criteria: true }), src, 'txt');
  });

  it('IIf: 1/0 in the branch not taken gives no error; a Null condition takes the false branch', async () => {
    expect(await check(parseCanonical('IIf([n] = 0, 0, 1 / [n]) >= 0'))).not.toContain('divByZero');
    expect(await check(parseCanonical('IIf([i] > 2, 1 / 0, 1) = 1'))).toEqual([true, true, true, 'divByZero', true, true, 'divByZero', true, 'divByZero', 'divByZero']);
  });

  it('adopted table: text, BLOB and 2^60 rows behave like the evaluator', async () => {
    expect(await check(parseCanonical('[n] > 5'), ext)).toEqual([false, true, 'typeMismatch', false, null, 'typeMismatch', true]);
    expect(viaSql(parseCanonical('[id] > 100'), ext)).toEqual([Number(BIG)]);
  });

  it.each([['>2', 'n'], ['Like "d*"', 'txt'], ['Between 1 And 3', 'i'], ['Is Null', 'd']])('criteria %s on %s', async (s, subject) => {
    await check(parseCanonical(s, { criteria: true }), src, subject);
  });

  it('random expressions', async () => {
    const gen = generator(0x5eed);
    let nonTrivial = 0;
    for (let k = 0; k < RANDOM_COUNT; k++) {
      const s = gen();
      const ev = await check(parseCanonical(s), src, undefined, s);
      const kept = ev.filter((x) => x === true).length;
      if (kept > 0 && kept < ev.length) nonTrivial++;
    }
    expect(nonTrivial).toBeGreaterThan(RANDOM_COUNT / 4); // le générateur ne produit pas que des cas triviaux
  }, 60_000); // 3000 cas × deux modes : ~5 s, au-delà du délai par défaut
});

describe('compileSql', () => {
  it('literals are parameters', () => {
    const { sql, params } = compileSql(parseCanonical('[txt] = "x\'); DROP TABLE T; --"'), src.ctx);
    expect(sql).not.toContain('DROP');
    expect(params).toContain("x'); DROP TABLE T; --");
  });
  it('member references are refused', () => expect(() => compileSql(parseCanonical('[TempVars]![v]'), { fields: [], locale: 'fr-FR' }))
    .toThrow(expect.objectContaining({ code: 'memberNotAllowed' })));
  it('a filter or a table rule still refuses members', () => {
    // a context that resolves its own names (a filter, a rule) has no member parameters: still refused
    const ctx: SqlCompileCtx = { ...src.ctx, ref: () => null };
    for (const t of ['[n] = [Forms]![F]![C]', '[n] > [TempVars]![v]']) expect(() => compileSql(parseCanonical(t), ctx)).toThrow(expect.objectContaining({ code: 'memberNotAllowed' }));
  });
  it('unknown field', () => expect(() => compileSql(parseCanonical('[zz] = 1'), src.ctx)).toThrow(expect.objectContaining({ code: 'unknownField' })));
  it('missing subject', () => expect(() => compileSql(parseCanonical('>2', { criteria: true }), src.ctx)).toThrow(expect.objectContaining({ code: 'unknownField' })));
  it('subject', () => expect(compileSql(parseCanonical('>2', { criteria: true }), { ...src.ctx, subject: 'n' }).sql).toContain('"n"'));
  it('field names resolved like Access and quoted', () => {
    const c: SqlCompileCtx = { fields: [{ name: 'Prix "TTC" été', type: 'currency' }], locale: LOCALE };
    expect(compileSql(parseCanonical('[prix "ttc" ÉTÉ] > 1'), c).sql).toContain('"Prix ""TTC"" été"');
  });
  it('no native operator: the declared type does not guarantee the stored class', () => {
    for (const s of ['[i] > 2', '[id] Is Not Null']) expect(compileSql(parseCanonical(s), src.ctx).sql).toMatch(/^bc_(truth|cmp|fxt)\(/);
  });
  it('onError: a bad row excludes it, or fails the query on demand', () => {
    const e = parseCanonical('[txt] * 2 > 0');
    expect(viaSql(e)).toEqual([9]);
    const { sql, params } = compileSql(e, src.ctx, { onError: 'throw' });
    expect(() => db.prepare(`SELECT "id" FROM "T" WHERE ${sql}`).all(...params)).toThrow(expect.objectContaining({ code: 'typeMismatch' }));
  });
  it('SQLite limits: In lists over 900 and nesting over 450 are rejected with a typed error', () => {
    const list = (k: number) => parseCanonical(`[i] In (${Array.from({ length: k }, (_, j) => j).join(', ')})`);
    const sum = (k: number) => parseCanonical(`[i]${' + 1'.repeat(k)} > 0`);
    expect(viaSql(list(900))).toEqual([1, 2, 4, 6, 7, 9, 10]);
    expect(viaSql(sum(440))).toEqual([1, 2, 4, 5, 6, 7, 9, 10]);
    for (const e of [list(901), sum(450)]) expect(() => compileSql(e, src.ctx)).toThrow(expect.objectContaining({ name: 'ExprSyntaxError', code: 'tooComplex' }));
  });
  it('the schema never needs bc_* functions', () => {
    const p = path.join(dir, 'test.basecraft');
    const plain = new DatabaseSync(p);
    try {
      plain.prepare('INSERT INTO "T" ("txt", "n", "i", "d", "b") VALUES (?, ?, ?, ?, ?)').run('x', 1, 1, '2026-01-01 00:00:00', 1);
      plain.prepare('DELETE FROM "T" WHERE "txt" = ?').run('x');
      expect(() => plain.prepare('SELECT bc_truth(1)').get()).toThrow();
    } finally {
      plain.close();
    }
  });
});

describe('compileValue (A3)', () => {
  const Q = { qualified: true };
  const oneSelect: SelectQuery = { k: 'select', distinct: false, items: [{ e: { k: 'num', v: '1' } }], from: [], groupBy: [], orderBy: [] };

  it('compileValue with a ref resolver', () => {
    const ref = (r: { name: string; table?: string }) => r.table === 'C' ? { sql: '"c"."Nom"', params: [], type: 'shortText' as const } : null;
    const f = compileValue(parseCanonical('[C].[Nom] & "!"', Q), { fields: [], locale: 'fr-FR', ref });
    expect(f.sql).toContain('"c"."Nom"'); expect(f.sql).toMatch(/^bc_fx\(/); // fused: the "!" lives in the compiled tree
  });

  it('a ref is resolved first by ctx.ref, then by ctx.fields; its value runs in SQLite', () => {
    const ref = (r: { name: string; table?: string }): SqlRef | null =>
      r.table === 'c' ? { sql: `"c".${quoteIdent(r.name)} || ?`, params: ['?'], type: 'shortText' } : r.name === 'raw' ? { sql: '?', params: [2.5], type: null } : null;
    const ctx: SqlCompileCtx = { ...src.ctx, ref };
    const f = compileValue(parseCanonical('[c].[txt] & [raw] & [i]', Q), ctx);
    expect(db.prepare(`SELECT ${f.sql} AS v FROM "T" AS "c" WHERE "id" = 1`).get(...f.params)).toEqual({ v: 'Dupont?2,51' });
    expect(() => compileValue(parseCanonical('[x].[txt]', Q), ctx)).toThrow(expect.objectContaining({ code: 'unknownField' })); // never by name alone
    const w = compileSql(parseCanonical('[c].[txt] = "dupont?"', Q), ctx); // compileSql = bc_truth(compileValue)
    expect(db.prepare(`SELECT "id" FROM "T" AS "c" WHERE ${w.sql}`).all(...w.params)).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it('subqueries are delegated to ctx.sub', () => {
    const sub = (_q: SelectQuery, mode: 'scalar' | 'exists' | 'in') => ({ sql: `(<${mode}> ?)`, params: [mode] });
    const ctx: SqlCompileCtx = { ...src.ctx, sub };
    expect(compileValue({ k: 'sub', mode: 'scalar', q: oneSelect }, ctx)).toEqual({ sql: '(<scalar> ?)', params: ['scalar'] });
    expect(compileValue({ k: 'sub', mode: 'exists', q: oneSelect }, ctx)).toEqual({ sql: 'bc_val(?, (<exists> ?))', params: ['yesNo', 'exists'] });
    expect(compileValue({ k: 'inSub', e: { k: 'id', name: 'i' }, q: oneSelect, not: true }, ctx))
      .toEqual({ sql: 'bc_insub(?, ?, bc_val(?, "i"), (<in> ?))', params: [LOCALE, 1, 'number', 'in'] });
    expect(() => compileValue({ k: 'sub', mode: 'scalar', q: oneSelect }, src.ctx)).toThrow(expect.objectContaining({ code: 'badArgument' }));
  });

  it('aggregates compile only in an aggregate context', () => {
    const a = { name: 'a', type: 'number' as const };
    expect(() => compileValue(parseCanonical('Sum([a])'), { fields: [a], locale: 'fr-FR' })).toThrow(expect.objectContaining({ code: 'aggregateContext' }));
    expect(compileValue(parseCanonical('Count(*)'), { fields: [], locale: 'fr-FR', aggregate: true }).sql).toBe('count(*)');
    expect(compileValue(parseCanonical('StDev([a])'), { fields: [a], locale: 'fr-FR', aggregate: true }).sql).toMatch(/^bc_agg_StDev\(/);
  });

  it('an aggregate passes its argument type as JSON; aggregates never nest', () => {
    const a = { name: 'a', type: 'currency' as const };
    const argType = (e: Expr) => (e.k === 'id' ? { type: 'currency' as const, props: defaultProps('currency') } : { type: null });
    const ctx: SqlCompileCtx = { fields: [a], locale: LOCALE, aggregate: true, argType };
    expect(compileValue(parseCanonical('Sum([a]) + Avg(1)'), ctx)).toEqual({
      sql: 'bc_op(?, ?, bc_agg_Sum(?, ?, "a", ?), bc_agg_Avg(?, ?, ?))',
      params: [LOCALE, '+', LOCALE, JSON.stringify(argType({ k: 'id', name: 'a' })), 'currency', LOCALE, '{"type":null}', 1],
    });
    expect(compileValue(parseCanonical('Max([a])'), { ...ctx, argType: undefined }).params).toEqual([LOCALE, null, 'currency']);
    for (const s of ['Sum(Count(*))', 'Max(1 + Min([a]))']) expect(() => compileValue(parseCanonical(s), ctx), s).toThrow(expect.objectContaining({ code: 'aggregateContext' }));
    expect(compileSql(parseCanonical('Count(*) > 1'), { ...ctx }).sql).toContain('count(*)'); // HAVING
  });

  it('SQLite adds expression heights up across subqueries: tooComplex, never its raw "Expression tree is too large"', () => {
    const one: Expr = { k: 'num', v: '1' };
    const plus = (l: Expr, r: Expr): Expr => ({ k: 'bin', op: '+', l, r });
    const chain = (k: number, first: Expr = one): Expr => Array.from({ length: k - 1 }).reduce<Expr>((l) => plus(l, one), first);
    const select = (e: Expr): SelectQuery => ({ ...oneSelect, items: [{ e }] });
    // Subqueries compiled as Task 4 will (max stands in for bc_one), and as plain SQL: a direct subquery counts twice in SQLite.
    const shapes: Record<string, (s: string) => string> = {
      direct: (s) => `(SELECT ${s} FROM "T")`,
      derived: (s) => `(SELECT max(c0) FROM (SELECT ${s} AS c0 FROM "T"))`,
    };
    const outcome = (e: Expr, shape: (s: string) => string): 'ok' | 'tooComplex' => {
      const ctx: SqlCompileCtx = { ...src.ctx, sub: (q, mode) => {
        const item = q.items[0] as { e: Expr };
        if (mode === 'exists') { const w = compileSql(item.e, ctx); return { sql: `EXISTS (SELECT 1 FROM "T" WHERE ${w.sql})`, params: w.params }; }
        const v = compileValue(item.e, ctx);
        return { sql: shape(v.sql), params: v.params };
      } };
      let f;
      try { f = compileSql(e, ctx); } catch (x) {
        expect(x).toMatchObject({ name: 'ExprSyntaxError', code: 'tooComplex' });
        return 'tooComplex';
      }
      db.prepare(`SELECT "id" FROM "T" WHERE ${f.sql}`); // never "Expression tree is too large"
      return 'ok';
    };
    const scalar = (k: number): Expr => ({ k: 'sub', mode: 'scalar', q: select(chain(k)) });
    const exists = (k: number): Expr => ({ k: 'sub', mode: 'exists', q: select({ k: 'bin', op: '>', l: chain(k), r: one }) });
    const cases: [Expr, 'ok' | 'tooComplex' | undefined][] = [
      [plus(chain(850, scalar(850)), one), 'tooComplex'], // the reviewer's (SELECT 1 + … FROM [T]) + 1 + … > 0
      [plus(chain(1, scalar(500)), one), 'tooComplex'], // a direct subquery counts twice
      [plus(chain(890), scalar(440)), 'tooComplex'], // the deeper sibling counts, not only the path to the subquery
      [plus(one, exists(600)), 'tooComplex'],
      [plus(chain(100, scalar(100)), one), 'ok'],
      [plus(chain(50, exists(100)), one), 'ok'],
      [plus(scalar(5), scalar(75)), 'ok'],
      [{ k: 'sub', mode: 'scalar', q: select(plus(one, scalar(50))) }, 'ok'], // nested two levels
      ...[1, 100, 300, 450, 600, 800, 890].flatMap((a) => [1, 100, 300, 450, 600, 850].map((b): [Expr, undefined] => [chain(b, scalar(a)), undefined])),
      ...[1, 50, 150, 250].map((a): [Expr, undefined] => [{ k: 'sub', mode: 'scalar', q: select(chain(a, scalar(a))) }, undefined]),
    ];
    for (const [shapeName, shape] of Object.entries(shapes)) {
      for (const [e, want] of cases) {
        const got = outcome({ k: 'bin', op: '>', l: e, r: { k: 'num', v: '0' } }, shape);
        if (want) expect(got, shapeName).toBe(want);
      }
    }
  });
});

// ---- Générateur d'expressions aléatoires bien typées ----

const RANDOM_COUNT = 3000;
type Ty = 'num' | 'str' | 'date' | 'bool';

function generator(seed: number): () => string {
  let s = seed >>> 0;
  const rnd = (): number => { // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <X>(xs: readonly X[]): X => xs[Math.floor(rnd() * xs.length)];
  const p = (x: string): string => `(${x})`;
  const quote = (x: string): string => `"${x.replace(/"/g, '""')}"`;
  const CMP = ['=', '<>', '<', '<=', '>', '>='];

  const leaf: Record<Ty, () => string> = {
    num: () => pick(['[n]', '[i]', '[id]', '0', '1', '2', '1.5', '-2', '3', '10', 'Null']),
    str: () => pick(['[txt]', '[txt]', quote(pick(['dupont', 'ÉTÉ', 'été', '', "O'Brien", '50%', ';', '12', 'a', 'Z', '2,5'])), 'Null']),
    date: () => pick(['[d]', '[d]', '#2026-10-01#', '#2026-01-01 12:00:00#', '#2025-12-31#', 'Null']),
    bool: () => pick(['[b]', '[b]', 'True', 'False', 'Null']),
  };
  const node: Record<Ty, (d: number) => string> = {
    num: (d) => pick([
      () => `${p(g('num', d))} ${pick(['+', '-', '*', '/'])} ${p(g('num', d))}`,
      () => `-${p(g('num', d))}`,
      () => `Len(${g('str', d)})`, () => `Year(${g('date', d)})`,
      () => `IIf(${g('bool', d)}, ${g('num', d)}, ${g('num', d)})`, () => `Nz(${g('num', d)}, ${g('num', d)})`, () => `Nz(${g('num', d)})`,
      () => `${p(g('date', d))} - ${p(g('date', d))}`,
    ])(),
    str: (d) => pick([
      () => `${p(g(pick(['str', 'str', 'num', 'date', 'bool'] as const), d))} & ${p(g('str', d))}`,
      () => `Left(${g('str', d)}, ${pick(['0', '1', '2', '[i]'])})`, () => `UCase(${g('str', d)})`,
      () => `IIf(${g('bool', d)}, ${g('str', d)}, ${g('str', d)})`, () => `Nz(${g('str', d)}, ${g('str', d)})`, () => `Nz(${g('str', d)})`,
    ])(),
    date: (d) => pick([
      () => `DateAdd(${quote(pick(['d', 'm', 'yyyy', 'h']))}, ${pick(['1', '-1', '30', '[i]'])}, ${g('date', d)})`,
      () => `${p(g('date', d))} + ${p(g('num', d))}`,
    ])(),
    bool: (d) => pick([
      () => { const ty = pick(['num', 'num', 'str', 'str', 'date', 'bool'] as const); return `${p(g(ty, d))} ${pick(CMP)} ${p(g(ty, d))}`; },
      () => `${p(g(pick(['num', 'str', 'date'] as const), d))} ${pick(CMP)} ${p(g(pick(['num', 'str', 'date'] as const), d))}`, // types mêlés
      () => `${p(g('str', d))} ${pick(['Like', 'Not Like'])} ${quote(pick(['d*', '*T*', '[a-e]*', '?????', '#*', '*;*', '*%', 'É*', '*']))}`,
      () => `${p(g('num', d))} ${pick(['In', 'Not In'])} (${g('num', d)}, ${g('num', d)})`,
      () => `${p(g('str', d))} In (${g('str', d)}, ${g('str', d)}, ${g('str', d)})`,
      () => { const ty = pick(['num', 'str', 'date'] as const); return `${p(g(ty, d))} ${pick(['Between', 'Not Between'])} ${p(g(ty, d))} And ${p(g(ty, d))}`; },
      () => `${p(g(pick(['num', 'str', 'date', 'bool'] as const), d))} ${pick(['Is Null', 'Is Not Null'])}`,
      () => `${p(g('bool', d))} ${pick(['And', 'Or', 'Xor'])} ${p(g('bool', d))}`,
      () => `Not ${p(g('bool', d))}`,
    ])(),
  };
  function g(ty: Ty, depth: number): string {
    return depth <= 0 || rnd() < 0.3 ? leaf[ty]() : node[ty](depth - 1);
  }
  return () => (rnd() < 0.9 ? g('bool', 4) : g(pick(['num', 'str', 'date'] as const), 3));
}

describe('bc_cmp (a comparison of two simple operands in one call)', () => {
  it('gives what bc_truth(bc_op) gives on every pair of columns and literals, malformed values of an adopted table included', () => {
    for (const [name, t] of [['T', src], ['X', ext]] as const) {
      const ops = [...t.ctx.fields.map((f) => `[${f.name}]`), '"zoe"', '"1,5"', '""', '12', '0'];
      for (const a of ops) for (const b of ops) for (const op of ['=', '<>', '<', '>=']) {
        const cond = `${a} ${op} ${b}`;
        const fast = compileSql(parseCanonical(cond), t.ctx);
        if (!a.startsWith('[') && !b.startsWith('[')) continue; // two literals: compared once, no row read
        expect(fast.sql, cond).toMatch(/^bc_cmp\(/);
        const slow = compileSql(parseCanonical(`(${cond}) And True`), t.ctx); // not a bare comparison: bc_truth(bc_op)
        const read = (f: { sql: string; params: unknown[] }) => db.prepare(`SELECT ${f.sql} AS r FROM ${quoteIdent(name)} ORDER BY rowid`).all(...(f.params as never[])).map((x) => (x as { r: unknown }).r);
        expect(read(fast), `${name}: ${cond}`).toEqual(read(slow));
      }
    }
  });
});
