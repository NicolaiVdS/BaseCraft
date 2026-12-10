// A full disk during a data macro: the user reads « the disk is full », whatever the macro did, and nothing is half written (review of batch 17).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBaseFile, openBaseFile } from './file-format';
import { createTable, setDataMacros } from './schema';
import { insertRow } from './write-layer';
import { countRows } from './rows';
import { clients } from '../../shared/test-fixtures';
import { localeInfo } from '../../shared/locale-format';
import type { MacroItem } from '../../shared/macro/model';

let dir: string;
let db: DatabaseSync;
const fr = localeInfo('fr-FR');
const act = (action: string, args: Record<string, string> = {}, items?: MacroItem[]): MacroItem => ({ k: 'action', action, args, ...(items && { items }) });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcfull-'));
  const p = path.join(dir, 'test.basecraft');
  createBaseFile(p, '0.0.0');
  db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, clients);
});
afterEach(() => {
  try { db.close(); } catch { /* already closed */ }
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('a full disk under a data macro', () => {
  it('a LogEvent that cannot be written says the disk is full, the macro does not go on, the insert is undone', async () => {
    expect(setDataMacros(db, 'Clients', { events: { afterInsert: { formatVersion: '1.0', items: [act('LogEvent', { Description: '"x"' }), act('OnError', { Goto: 'Next' }), act('LogEvent', { Description: '"y"' })] } } })).toBe(true);
    const pages = Number((db.prepare('PRAGMA page_count').get() as { page_count: number }).page_count);
    db.exec(`PRAGMA max_page_count = ${pages}`);   // the file can no longer grow: the log table has no room
    await expect(insertRow(db, clients, { Nom: 'a' }, fr)).rejects.toThrow('bc:diskFull');
    expect(db.isTransaction).toBe(false);
    expect(countRows(db, 'Clients')).toBe(0);
  });
  it('a Before macro that compares a text to a number refuses with words, naming the macro and the expression, not a bare code', async () => {
    expect(setDataMacros(db, 'Clients', { events: { beforeChange: { formatVersion: '1.0', items: [{ k: 'if', branches: [{ cond: '[Nom] < 0', items: [act('StopMacro')] }] }] } } })).toBe(true);
    const res = await insertRow(db, clients, { Nom: 'abc' }, fr);
    const r = JSON.stringify(res);
    expect(r ?? '').not.toMatch(/typeMismatch/);
    expect(r ?? '').toContain('Type mismatch');
    expect(r ?? '').toContain('[Nom] < 0');
    expect(r ?? '').toContain('data macro Clients');
  });
  it('an After Insert that deletes its own record: the insert is ok and says the record is gone (no row to show), as Access', async () => {
    expect(setDataMacros(db, 'Clients', { events: { afterInsert: { formatVersion: '1.0', items: [act('LookUpRecord', { TableName: 'Clients', WhereCondition: '[Nom]="a"' }, [act('DeleteRecord')])] } } })).toBe(true);
    const gone = await insertRow(db, clients, { Nom: 'a' }, fr);
    expect(gone).toMatchObject({ ok: true, gone: true });
    const kept = await insertRow(db, clients, { Nom: 'b' }, fr);
    expect(kept.ok && !('gone' in kept)).toBe(true);
    expect(countRows(db, 'Clients')).toBe(1);
  });
});
