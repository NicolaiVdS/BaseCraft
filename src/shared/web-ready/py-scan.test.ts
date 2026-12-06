import { describe, expect, it } from 'vitest';
import { scanPython } from './py-scan';

describe('scanPython', () => {
  it('finds calls with their line and constant string arguments', () => {
    const s = scanPython('x = 1\n\ndb.execute("DELETE FROM T WHERE a = 1")\n');
    expect(s.calls).toHaveLength(1);
    const c = s.calls[0]!;
    expect(c.callee).toBe('db.execute');
    expect(c.line).toBe(3);
    expect(c.args[0]!.str).toBe('DELETE FROM T WHERE a = 1');
  });
  it('joins adjacent literals and + of literals, triple quotes, escapes', () => {
    const s = scanPython('db.execute("DELETE " "FROM T" + \' WHERE a = 1\')\ndb.execute("""UPDATE T\nSET a = \\"x\\\\" """)');
    expect(s.calls[0]!.args[0]!.str).toBe('DELETE FROM T WHERE a = 1');
    expect(s.calls[1]!.args[0]!.str).toBe('UPDATE T\nSET a = "x\\" ');
    expect(s.calls[1]!.line).toBe(2);
  });
  it('is not fooled by comments and strings', () => {
    const s = scanPython('# open("x")\nmsg = "call open(\\"x\\") now"\nok = 1\n');
    expect(s.calls).toEqual([]);
    expect(s.imports).toEqual([]);
  });
  it('an f-string with a field is not constant, one without is', () => {
    const s = scanPython('db.execute(f"DELETE FROM T WHERE a = {n}")\ndb.execute(f"DELETE FROM T")\ndb.execute("a" + x)');
    expect(s.calls.map((c) => c.args[0]!.str)).toEqual([null, 'DELETE FROM T', null]);
  });
  it('reads keyword arguments and nested calls', () => {
    const s = scanPython('docmd.run_sql(sql_statement="DELETE FROM T", use_transaction=f(1, 2))');
    const c = s.calls.find((x) => x.callee === 'docmd.run_sql')!;
    expect(c.kwargs.sql_statement!.str).toBe('DELETE FROM T');
    expect(c.args).toHaveLength(0);
    expect(s.calls.some((x) => x.callee === 'f')).toBe(true);
  });
  it('lists imports with their line', () => {
    const s = scanPython('import os, sys\nfrom subprocess import run\nif x:\n    import shutil as sh\nfrom . import y\n');
    expect(s.imports).toEqual([{ module: 'os', line: 1 }, { module: 'sys', line: 1 }, { module: 'subprocess', line: 2 }, { module: 'shutil', line: 4 }, { module: '.', line: 5 }]);
  });
  it('ignores def and class headers and attribute chains after a subscript', () => {
    const s = scanPython('def open(x):\n    return forms["F"].execute(1)\nclass A(B): pass\n');
    expect(s.calls.map((c) => c.callee)).toEqual(['.execute']);
  });
  it('gives the offsets of a call to rewrite it', () => {
    const src = 'a = db.execute("X")  # t';
    const c = scanPython(src).calls[0]!;
    expect(src.slice(c.start, c.end)).toBe('db.execute("X")');
    expect(src.slice(c.args[0]!.start, c.args[0]!.end)).toBe('"X"');
  });
});
