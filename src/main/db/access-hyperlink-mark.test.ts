// The mark `accessHyperlink` of a Long Text imported from an Access Hyperlink field: kept by every operation on the table, gone with the field's type.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { DEFAULT_COPY_OPTIONS, emptySelection } from '../../shared/copy-objects';
import { defaultProps, type FieldDef } from '../../shared/field-types';
import { localeInfo } from '../../shared/locale-format';
import { alterTable } from './alter';
import { copyObjects } from './copy-objects';
import { createBaseFile, openBaseFile } from './file-format';
import { createTable, renameTable, tableDesign } from './schema';

const fld = (name: string, type: 'autoNumber' | 'longText' | 'shortText', o: object = {}): FieldDef => ({ name, props: { ...defaultProps(type), ...o } });
const design = (table: string, hyper: FieldDef) => ({ name: table, fields: [fld('Id', 'autoNumber'), hyper] });
const marked = (d: DatabaseSync, table: string, field: string): unknown => tableDesign(d, table).fields.find((x) => x.name === field)?.props.accessHyperlink;

let dir: string; let db: DatabaseSync; let other: DatabaseSync;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bchl-'));
  for (const n of ['a', 'b']) createBaseFile(path.join(dir, `${n}.basecraft`), '0.0.0');
  db = openBaseFile(path.join(dir, 'a.basecraft'), 'write', '0.0.0').db;
  other = openBaseFile(path.join(dir, 'b.basecraft'), 'write', '0.0.0').db;
  createTable(db, design('T', fld('Site', 'longText', { accessHyperlink: true })));
  db.prepare('INSERT INTO T (Site) VALUES (?)').run('Site#https://example.org/p#sub#tip');
});
afterEach(() => { db.close(); other.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('the mark of an imported Hyperlink field', () => {
  it('is kept when the design is saved, a field or the table is renamed, the table is copied', async () => {
    expect(marked(db, 'T', 'Site')).toBe(true);
    const same = { allowDataLoss: false, info: localeInfo('fr-FR') };
    expect((await alterTable(db, 'T', design('T', fld('Site', 'longText', { accessHyperlink: true, caption: 'c' })), [{ name: 'Id', sourceName: 'Id' }, { name: 'Site', sourceName: 'Site' }], same)).ok).toBe(true);
    expect(marked(db, 'T', 'Site')).toBe(true);
    expect((await alterTable(db, 'T', design('T', fld('Adresse', 'longText', { accessHyperlink: true })), [{ name: 'Id', sourceName: 'Id' }, { name: 'Adresse', sourceName: 'Site' }], same)).ok).toBe(true);
    expect(marked(db, 'T', 'Adresse')).toBe(true);
    renameTable(db, 'T', 'T2');
    expect(marked(db, 'T2', 'Adresse')).toBe(true);
    copyObjects(db, other, { ...emptySelection(), tables: ['T2'] }, DEFAULT_COPY_OPTIONS);
    expect(marked(other, 'T2', 'Adresse')).toBe(true);
    expect(other.prepare('SELECT Adresse FROM T2').get()).toEqual({ Adresse: 'Site#https://example.org/p#sub#tip' });
  });
  it('goes when the field changes its type', async () => {
    // the design dialog sends back the props it read, mark included
    const r = await alterTable(db, 'T', design('T', fld('Site', 'shortText', { accessHyperlink: true })), [{ name: 'Id', sourceName: 'Id' }, { name: 'Site', sourceName: 'Site' }], { allowDataLoss: true, info: localeInfo('fr-FR') });
    expect(r.ok).toBe(true);
    expect(marked(db, 'T', 'Site')).toBeUndefined();
  });
});
