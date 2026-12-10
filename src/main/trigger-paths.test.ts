// A persistent trigger of a received base runs on no path while the content is not enabled (trigger-gate.ts: the connection's authorizer), and runs as usual once it is.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import en from './../shared/i18n/en.json';
import { createBaseFile, openBaseFile } from './db/file-format';
import { createTable } from './db/schema';
import { f, t } from '../shared/test-fixtures';
import { Session } from './session';

const probe = { platform: 'win32', env: {}, homedir: 'C:/Users/x', windowsDriveType: () => 3 };
const texts = { fieldPrefix: 'F', idName: 'N', errorSuffix: '_Err', errorFields: { error: 'Erreur', field: 'Champ', line: 'Ligne' }, messages: en.fieldError, log: en.importText.log };

async function run(enabled: boolean): Promise<Record<string, { threw: string; marks: number; rows: number }>> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bctp-'));
  const p = path.join(dir, 't.basecraft'); createBaseFile(p, '0.0.0');
  const db = openBaseFile(p, 'write', '0.0.0').db;
  createTable(db, t('T', [f('Id', 'autoNumber'), f('Nom', 'shortText', { size: 50 })]));
  createTable(db, t('A', [f('Id', 'autoNumber'), f('Pj', 'attachment')]));
  createTable(db, t('Marker', [f('Id', 'autoNumber'), f('X', 'shortText', { size: 20 })]));
  db.exec("INSERT INTO T (Nom) VALUES ('a'), ('b'), ('c')"); db.exec('INSERT INTO A DEFAULT VALUES');
  for (const tb of ['T', 'A']) for (const [op, c] of [['INSERT', 'i'], ['UPDATE', 'u'], ['DELETE', 'd']]) db.exec(`CREATE TRIGGER tg_${tb}${c} AFTER ${op} ON ${tb} BEGIN INSERT INTO Marker (X) VALUES ('${tb}${c}'); END`);
  db.close();
  const csv = path.join(dir, 'x.csv'); fs.writeFileSync(csv, 'Nom\nz1\nz2\n');
  const s = Session.open(p, { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' } as never);
  if (enabled) s.setContentEnabled(s.activeContent().fingerprint);
  const count = (table: string) => { const d = new DatabaseSync(p, { readOnly: true }); try { return (d.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n; } finally { d.close(); } };
  const out: Record<string, { threw: string; marks: number; rows: number }> = {};
  const attempt = async (name: string, fn: () => unknown) => {
    const m0 = count('Marker'), r0 = count('T'); let threw = '';
    try { await fn(); } catch (e) { threw = String((e as Error).message); }
    out[name] = { threw, marks: count('Marker') - m0, rows: count('T') - r0 };
  };
  await attempt('insert', () => s.insert('T', { Nom: 'n' }));
  await attempt('insertMany', () => s.insertMany('T', [{ Nom: 'm1' }, { Nom: 'm2' }]));
  await attempt('update', () => s.update('T', 1, { Nom: 'x' }));
  await attempt('updateMany', () => s.updateMany('T', [{ rowid: 2, changes: { Nom: 'y' } }]));
  await attempt('delete', () => s.delete('T', [3]));
  await attempt('attachmentAdd', () => s.attachmentAdd('A', 'Pj', 1, [{ name: 'a.txt', data: new Uint8Array([65]) }]));
  await attempt('attachmentRemove', () => s.attachmentRemove('A', 'Pj', 1, 1));
  const pv = s.importPreview(csv, null, 'F');
  await attempt('importAppend', () => s.importRun(csv, { spec: pv.spec, target: { kind: 'append', table: 'T', mapping: ['Nom'] } } as never, texts as never));
  s.close(); fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

describe('a trigger of the file, on every write path', () => {
  it('runs on none while the content is not enabled', async () => {
    const r = await run(false);
    for (const [name, v] of Object.entries(r)) expect({ name, marks: v.marks, rows: v.rows }, name).toEqual({ name, marks: 0, rows: 0 });
    expect(r.insert!.threw).toContain('bc:contentDisabled');
    expect(r.attachmentAdd!.threw).toContain('bc:contentDisabled');
    expect(r.importAppend!.threw + JSON.stringify(r)).toContain('contentDisabled');
  });
  it('runs on them once it is', async () => {
    const r = await run(true);
    for (const name of ['insert', 'update', 'delete', 'attachmentAdd', 'attachmentRemove']) expect(r[name]!.threw, name).toBe('');
    for (const name of ['insert', 'update', 'delete', 'attachmentAdd', 'attachmentRemove', 'importAppend']) expect(r[name]!.marks, name).toBeGreaterThan(0);
  });
});

describe('the gate follows the state of the content', () => {
  async function open2() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-gate-'));
    const p = path.join(dir, 'g.basecraft');
    createBaseFile(p, '0.0.0');
    const db = openBaseFile(p, 'write', '0.0.0').db;
    createTable(db, t('T', [f('Id', 'autoNumber'), f('Nom', 'shortText', { size: 50 })]));
    createTable(db, t('Marker', [f('Id', 'autoNumber'), f('X', 'shortText', { size: 20 })]));
    db.exec(`CREATE TRIGGER tg1 AFTER INSERT ON T BEGIN INSERT INTO Marker (X) VALUES ('1'); END`);
    db.close();
    const s = Session.open(p, { appVersion: '0.0.0', region: 'en-US', probe, sessionId: 'a' } as never);
    const marks = () => { const d = new DatabaseSync(p, { readOnly: true }); try { return (d.prepare('SELECT count(*) AS n FROM Marker').get() as { n: number }).n; } finally { d.close(); } };
    const other = (sql: string) => { const d = new DatabaseSync(p); try { d.exec(sql); } finally { d.close(); } };
    return { s, p, dir, marks, other };
  }
  const ins = (s: Session) => s.insert('T', { Nom: 'n' }).then(() => '', (e: Error) => e.message);
  it('GAP 2: disabling the content stops a trigger at once, statements already compiled included', async () => {
    const { s, dir, marks } = await open2();
    s.setContentEnabled(s.activeContent().fingerprint);
    expect(await ins(s)).toBe(''); expect(await ins(s)).toBe(''); expect(marks()).toBe(2);
    s.setContentEnabled(null);
    expect(await ins(s)).toContain('bc:contentDisabled'); expect(marks()).toBe(2);
    s.close(); fs.rmSync(dir, { recursive: true, force: true });
  });
  it('GAP 1 and 3: a trigger added by another process is not the content approved, at once', async () => {
    const { s, dir, marks, other } = await open2();
    s.setContentEnabled(s.activeContent().fingerprint);
    expect(await ins(s)).toBe(''); expect(marks()).toBe(1);
    other(`CREATE TRIGGER tg2 AFTER INSERT ON T BEGIN INSERT INTO Marker (X) VALUES ('2'); END`);
    expect(await ins(s)).toContain('bc:contentDisabled'); expect(marks()).toBe(1);
    s.setContentEnabled(s.activeContent().fingerprint);   // approved again, the new content included
    expect(await ins(s)).toBe(''); expect(marks()).toBe(3);
    s.close(); fs.rmSync(dir, { recursive: true, force: true });
  });
  it('a trigger added by another process under statements already compiled: bc:contentDisabled, nothing runs, at once and later', async () => {
    const { s, dir, marks, other } = await open2();
    other('DROP TRIGGER tg1');
    expect(await ins(s)).toBe(''); expect(await ins(s)).toBe('');   // statements compiled and cached, no trigger, content never enabled
    other(`CREATE TRIGGER tg2 AFTER INSERT ON T BEGIN INSERT INTO Marker (X) VALUES ('2'); END`);
    expect(await ins(s)).toBe('bc:contentDisabled');
    await new Promise((r) => setTimeout(r, 1200));
    expect(await ins(s)).toBe('bc:contentDisabled');
    expect(marks()).toBe(0);
    s.close(); fs.rmSync(dir, { recursive: true, force: true });
  });
});
