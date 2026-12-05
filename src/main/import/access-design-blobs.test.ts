import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import MDBReader from 'mdb-reader';
import { describe, expect, it } from 'vitest';
import { convertAccessDesign } from '../../shared/access-design';
import { parseAccessText } from '../../shared/access-text';
import { BLOB_PROPERTY_PLACES } from './access-blob-names';
import { BlobError, LIBRARY_NUMBERING, OLD_NUMBERING, designBlobText, libraryId, parseDesignBlob, propertyName, readDesignBlobs } from './access-design-blobs';
import type { VbaStorage } from './access-vba-storage';

const fixture = (file: string) => new MDBReader(readFileSync(join(__dirname, '../../../tests/fixtures/access', file)));

// One record: slot, property id, type, a size, the data's size, the data.
const rec = (id: number, type: number, data: number[], slot = 0): Buffer => {
  const b = Buffer.alloc(18 + data.length);
  b.writeUInt32LE(slot, 0); b.writeUInt16LE(id, 4); b.writeUInt32LE(type, 6); b.writeUInt32LE(data.length, 14); Buffer.from(data).copy(b, 18);
  return b;
};
const text16 = (s: string): number[] => [...Buffer.from(s, 'utf16le')];
const head = (version: number, cls: number): Buffer => { const b = Buffer.alloc(10); b.writeUInt16LE(version, 0); b.writeUInt16LE(20, 2); b.writeUInt16LE(cls, 8); return b; };
const mark = (...bytes: number[]): Buffer => Buffer.from(bytes);
const TRAILER = mark(0xfd, 0, 0, 0);
/** The slot of the property of class `cls` whose id is `oldId` in the old numbering (BLOB_PROPERTY_PLACES). */
const slotOf = (cls: number, oldId: number): number => {
  const flat = BLOB_PROPERTY_PLACES[cls]!;
  for (let i = 0; i + 1 < flat.length; i += 2) if (flat[i + 1] === oldId) return flat[i]!;
  throw new Error(`no place for ${oldId} in class ${cls}`);
};
const TEXT_BOX = 109, BUTTON = 104, RIGHT_PADDING = 456, BOTTOM_PADDING = 457, ON_CLICK = 490; // ids in the old numbering
/** A form of one detail section holding one control of class `cls` with the given records. */
const formWith = (header: number, cls: number, ...recs: Buffer[]): Buffer =>
  Buffer.concat([head(header, 150), mark(0xff, 0, 0, 0, 1, 0, 152, 0), mark(0xff, 0, 0, 0, 1, 0, cls, 0), ...recs, TRAILER]);

describe('designBlobText', () => {
  it('writes the properties and the children as SaveAsText does', () => {
    const blob = Buffer.concat([head(21, 150),
      rec(314, 1, []), rec(150, 3, [0x3e, 0x2e]), rec(156, 12, text16('Clients')),            // DividingLines, Width, RecordSource
      mark(0xff, 0, 0, 0, 2, 0, 100, 0), rec(35, 3, [11, 0]),                                  // 2 children; a Label block: FontSize
      mark(0xfd, 0, 0, 0, 152, 0), rec(44, 3, [0x10, 0x27]),                                   // the detail section: Height
      mark(0xff, 0, 0, 0, 1, 0, 109, 0), rec(20, 10, text16('Nom')), rec(376, 9, [...Array(16).keys()]), // a TextBox: Name, GUID
      mark(0xfe, 0, 0, 0, 100, 0), rec(17, 12, text16('a "b"\r\n')),                           // its label: Caption
      TRAILER]);
    expect(designBlobText(blob).split('\r\n')).toEqual([
      'Version =21', 'VersionRequired =20', 'Begin Form',
      '    DividingLines = NotDefault', '    Width =11838', '    RecordSource ="Clients"', '    NoSaveCTIWhenDisabled =1',
      '    Begin',
      '        Begin Label', '            FontSize =11', '        End',
      '        Begin Section', '            Height =10000',
      '            Begin',
      '                Begin TextBox', '                    Name ="Nom"',
      '                    GUID = Begin', '                        0x000102030405060708090a0b0c0d0e0f', '                    End',
      '                    Begin',
      '                        Begin Label', String.raw`                            Caption ="a \"b\"\015\012"`, '                        End',
      '                    End',
      '                End',
      '            End',
      '        End',
      '    End',
      'End', '']);
  });
  it('a form made from a text holds NoSaveCTIWhenDisabled as a record: Access writes it, then writes its own', () => {
    // class 150: ShowPageMargins at slot 392 (stored 560 by a recent Access) tells the numbering; 742 is the stored property
    const blob = Buffer.concat([head(21, 150), rec(560, 1, [1], 392), rec(742, 1, [1], 500), TRAILER]);
    expect(designBlobText(blob).split('\r\n').slice(2, 7)).toEqual(['Begin Form', '    ShowPageMargins =1', '    NoSaveCTIWhenDisabled =1', '    NoSaveCTIWhenDisabled =1', 'End']);
  });
  it('writes the versions of the header as they are', () => {
    expect(designBlobText(Buffer.concat([head(22, 151), TRAILER]))).toBe('Version =22\r\nVersionRequired =20\r\nBegin Report\r\n    NoSaveCTIWhenDisabled =1\r\nEnd\r\n');
  });
  it('a whole number is read on the size of its data: a short kept on 4 bytes is a number', () => {
    expect(designBlobText(formWith(20, TEXT_BOX, rec(450, 3, [1, 0, 0, 0]), rec(54, 3, [0x55, 0x05])))).toContain('GroupTable =1\r\n                    Left =1365\r\n');
  });
  it('writes the extra properties (in place of the record of the same name) and the empty cells of a section', () => {
    const b = Buffer.concat([head(21, 150), mark(0xff, 0, 0, 0, 2, 0, 152, 0), mark(0xff, 0, 0, 0, 1, 0, 109, 0), rec(54, 3, [5, 0]), rec(141, 3, [7, 0]),
      mark(0xfd, 0, 0, 0, 154, 0), TRAILER]);
    const text = designBlobText(b, {
      extra: (blob) => new Map([[blob.root.kids[0]!.kids[0]!, [['Top', 9], ['RowStart', 2]]]]),
      cells: (blob) => new Map([[blob.root.kids[0]!, [[['Left', 10], ['GroupTable', 3]]]], [blob.root.kids[1]!, [[['Width', 4]]]]]),
    });
    expect(text.split('\r\n').map((l) => l.trim()).slice(4, -3)).toEqual([
      'Begin', 'Begin Section', 'Begin',
      'Begin TextBox', 'Left =5', 'Top =9', 'RowStart =2', 'End',
      'Begin EmptyCell', 'Left =10', 'GroupTable =3', 'End',
      'End', 'End',
      'Begin FormFooter', 'Begin', 'Begin EmptyCell', 'Width =4', 'End', 'End', 'End']);
    expect(() => convertAccessDesign(text, 'form')).not.toThrow();
  });
  it('what it does not know is left out or refused, never guessed', () => {
    // the record without a name (id 0) and an embedded macro that is not understood are left out
    expect(designBlobText(formWith(21, BUTTON, rec(0, 3, [1, 0]), rec(ON_CLICK + 1, 17, [1, 2, 3], slotOf(BUTTON, ON_CLICK))))).not.toMatch(/Value|Macro/);
    expect(() => parseDesignBlob(Buffer.concat([head(19, 150), TRAILER]))).toThrow(BlobError);                                  // a version not checked
    expect(() => designBlobText(Buffer.concat([head(21, 150), mark(0xff, 0, 0, 0, 1, 0, 99, 0), TRAILER]))).toThrow(BlobError); // an unknown class
    expect(() => designBlobText(Buffer.concat([head(21, 109), TRAILER]))).toThrow(BlobError);                                   // not a form or a report
    expect(() => parseDesignBlob(Buffer.concat([head(21, 150), rec(150, 3, [1, 0]).subarray(0, 19), TRAILER, TRAILER]))).toThrow(BlobError); // a record cut short
    expect(() => parseDesignBlob(Buffer.alloc(4))).toThrow(BlobError);
    let deep = Buffer.concat([head(21, 150)]);
    for (let i = 0; i < 60; i++) deep = Buffer.concat([deep, mark(0xfe, 0, 0, 0, 152, 0)]);
    expect(() => parseDesignBlob(Buffer.concat([deep, TRAILER]))).toThrow(BlobError);                                           // nested too deep
  });
});

describe('record types and sizes', () => {
  // the property lines of the one control of formWith, trimmed
  const props = (...recs: Buffer[]): string[] => {
    const lines = designBlobText(formWith(21, TEXT_BOX, ...recs)).split('\r\n').map((l) => l.trim());
    return lines.slice(lines.indexOf('Begin TextBox') + 1, -6); // after them: the End of the text box, of the section, of the form, of their two wrappers, and the last line end
  };
  const float = (f: number): number[] => { const b = Buffer.alloc(4); b.writeFloatLE(f); return [...b]; };
  it('a flag is NotDefault without data and a number with data, whatever the size of the data', () => {
    expect(props(rec(56, 1, []), rec(63, 1, [1]), rec(64, 1, [1, 0, 0, 0]), rec(65, 1, [1, 2, 0, 0]))).toEqual(
      ['Locked = NotDefault', 'MaxRecButton =1', 'ResyncCommand =1', 'UniqueTable =513']);
  });
  it('a number of one byte is unsigned, of two or four bytes signed; another size is written as its bytes', () => {
    expect(props(rec(63, 2, [0xff]), rec(64, 3, [0xff, 0xff]), rec(65, 4, [0xff, 0xff, 0xff, 0xff]), rec(66, 3, [1, 2, 3]))).toEqual(
      ['MaxRecButton =255', 'ResyncCommand =-1', 'UniqueTable =-1', 'InputParameters = Begin', '0x010203', 'End']);
  });
  it('a fraction has its decimal point; a value the text has no form for is left out', () => {
    expect(props(rec(63, 6, float(95)), rec(64, 6, float(12.5)), rec(65, 6, float(NaN)), rec(66, 6, float(Infinity)), rec(67, 6, float(1e-10)), rec(68, 6, float(-0.5)))).toEqual(
      ['MaxRecButton =95.0', 'ResyncCommand =12.5', 'AutoExpand =-0.5']);
  });
  it('a record type never seen is refused, not written as a guess', () => {
    for (const type of [0, 5, 7, 13, 16, 18, 20, 21, 4096]) expect(() => parseDesignBlob(formWith(21, TEXT_BOX, rec(63, type, [1, 0])))).toThrow(BlobError);
    for (const type of [1, 2, 3, 4, 6, 8, 9, 10, 11, 12, 17]) expect(() => parseDesignBlob(formWith(21, TEXT_BOX, rec(63, type, [1, 0, 0, 0])))).not.toThrow();
  });
});

describe('the tree', () => {
  it('a child that has children of its own: the marker after them goes back to the right parent', () => {
    const blob = Buffer.concat([head(21, 150),
      mark(0xff, 0, 0, 0, 2, 0, 152, 0),                                    // the form: 2 children, the first a detail section
      mark(0xff, 0, 0, 0, 2, 0, 109, 0), rec(20, 10, text16('a')),          //   the section: 2 children, a text box…
      mark(0xfd, 0, 0, 0, 100, 0), rec(20, 10, text16('b')),                //   … and a label
      mark(0xfd, 0, 0, 0, 154, 0), rec(44, 3, [5, 0]),                      // the form's second child: a footer
      TRAILER]);
    const { root } = parseDesignBlob(blob);
    expect(root.kids.map((k) => [k.cls, k.kids.map((c) => c.cls)])).toEqual([[152, [109, 100]], [154, []]]);
    expect(root.kids[1]!.recs.length).toBe(1);
  });
  it('a sibling announced and missing, a count over what the blob holds', () => {
    expect(() => parseDesignBlob(Buffer.concat([head(21, 150), mark(0xff, 0, 0, 0, 3, 0, 152, 0), mark(0xfd, 0, 0, 0, 154, 0), TRAILER]))).toThrow(BlobError);
    expect(() => parseDesignBlob(Buffer.concat([head(21, 150), mark(0xff, 0, 0, 0, 0xff, 0xff, 152, 0), TRAILER]))).toThrow(BlobError);
  });
});

describe('the size of the text', () => {
  it('a text that would go over the limit of the import is refused as it grows', () => {
    // one embedded macro said to be 600 000 lines long: 20 million characters from a blob of 60 bytes
    const blob = formWith(21, BUTTON, rec(ON_CLICK, 17, [1, 2, 3], slotOf(BUTTON, ON_CLICK)));
    const t = performance.now();
    expect(() => designBlobText(blob, { macro: () => Array<string>(600_000).fill('x'.repeat(30)) })).toThrow(BlobError);
    expect(performance.now() - t).toBeLessThan(5000);
    expect(designBlobText(blob, { macro: () => ['Version =196611'] })).toContain('OnClickEmMacro = Begin\r\n                        Version =196611\r\n                    End');
  });
});

describe('numbering of the property ids', () => {
  const padding = (id: number) => rec(id, 3, [38, 0], slotOf(TEXT_BOX, RIGHT_PADDING));
  it('the places of two properties, as two public blobs hold them (not taken from the table under test)', () => {
    // a text box: RightPadding sits at slot 266, stored 456 by an older Access and 457 by a recent one;
    // a command button: its click macro at slot 275, stored 490 or 491
    expect(designBlobText(formWith(21, 109, rec(456, 3, [38, 0], 266)))).toContain('RightPadding =38');
    expect(designBlobText(formWith(21, 109, rec(457, 3, [38, 0], 266)))).toContain('RightPadding =38');
    expect(designBlobText(formWith(20, 104, rec(490, 17, [0], 275)), { macro: () => [] })).toContain('OnClickEmMacro = Begin');
    expect(designBlobText(formWith(21, 104, rec(491, 17, [0], 275)), { macro: () => [] })).toContain('OnClickEmMacro = Begin');
  });
  it('is read from where the records sit, not from the header', () => {
    for (const header of [20, 21, 22]) {
      const old = parseDesignBlob(formWith(header, TEXT_BOX, padding(RIGHT_PADDING)));           // saved by an older Access
      expect(old.version).toBe(OLD_NUMBERING);
      expect(propertyName(old.root.kids[0]!.kids[0]!.recs[0]!, old.version)).toBe('RightPadding');
      const recent = parseDesignBlob(formWith(header, TEXT_BOX, padding(RIGHT_PADDING + 1)));    // saved by a recent one
      expect(recent.version).toBe(LIBRARY_NUMBERING);
      expect(propertyName(recent.root.kids[0]!.kids[0]!.recs[0]!, recent.version)).toBe('RightPadding');
      expect(designBlobText(formWith(header, TEXT_BOX, padding(RIGHT_PADDING)))).toContain('RightPadding =38\r\n');
      expect(designBlobText(formWith(header, TEXT_BOX, padding(RIGHT_PADDING + 1)))).toContain('RightPadding =38\r\n');
    }
    expect(libraryId(RIGHT_PADDING, OLD_NUMBERING)).toBe(RIGHT_PADDING + 1);
    expect(libraryId(RIGHT_PADDING + 1, LIBRARY_NUMBERING)).toBe(RIGHT_PADDING + 1);
    expect(libraryId(450, OLD_NUMBERING)).toBe(450);   // under 454 the two numberings are the same
  });
  it('a blob without an id of 454 or more reads the same either way', () => {
    expect(() => parseDesignBlob(formWith(21, TEXT_BOX, rec(54, 3, [5, 0], slotOf(TEXT_BOX, RIGHT_PADDING))))).not.toThrow();
  });
  it('a blob whose numbering cannot be told for sure is refused', () => {
    const bottom = (id: number) => rec(id, 3, [38, 0], slotOf(TEXT_BOX, BOTTOM_PADDING));
    expect(() => parseDesignBlob(formWith(21, TEXT_BOX, padding(RIGHT_PADDING), bottom(BOTTOM_PADDING + 1)))).toThrow(BlobError);   // two records disagree
    expect(() => parseDesignBlob(formWith(21, TEXT_BOX, rec(RIGHT_PADDING, 3, [38, 0], 5)))).toThrow(BlobError);                    // no record at a known place
    expect(() => parseDesignBlob(formWith(21, TEXT_BOX, padding(700)))).toThrow(BlobError);                                         // a known place, an id of neither numbering
    expect(() => parseDesignBlob(formWith(21, TEXT_BOX, padding(RIGHT_PADDING), bottom(BOTTOM_PADDING)))).not.toThrow();
  });
});

describe('readDesignBlobs', () => {
  it('Ventes.mdb: its forms and reports, each with a text the import reads', () => {
    const designs = readDesignBlobs(fixture('Ventes.mdb'));
    expect(designs.length).toBeGreaterThan(0);
    for (const d of designs) {
      expect(d.text, d.name).not.toBeNull();
      expect(parseAccessText(d.text!).root.type, d.name).toBe(d.kind === 'form' ? 'Form' : 'Report');
      expect(() => convertAccessDesign(d.text!, d.kind), d.name).not.toThrow();
    }
  });
  it('a file without forms or reports gives none', () => {
    expect(readDesignBlobs(fixture('Ventes.accdb'))).toEqual([]);
  });

  // A storage table as Access keeps it: a root, a folder Forms, its index and one folder per form holding a Blob.
  const storage = (forms: [name: string, folder: number][], blobs: Record<number, Buffer>): MDBReader => {
    const index = Buffer.concat([Buffer.alloc(4), ...forms.map(([name, folder]) => {
      const n = Buffer.from(name, 'utf16le'), e = Buffer.alloc(2 + n.length + 4);
      e[0] = 4; e[1] = n.length + 4; n.copy(e, 2); e.writeUInt32LE(folder, 2 + n.length);
      return e;
    })]);
    const rows: Record<string, unknown>[] = [{ Id: 1, ParentId: 1, Name: 'MSysAccessStorage_ROOT', Lv: null }, { Id: 2, ParentId: 1, Name: 'Forms', Lv: null },
      { Id: 3, ParentId: 2, Name: '\u0003DirData', Lv: index }];
    Object.entries(blobs).forEach(([folder, data], i) => { rows.push({ Id: 10 + 2 * i, ParentId: 2, Name: folder, Lv: null }, { Id: 11 + 2 * i, ParentId: 10 + 2 * i, Name: 'Blob', Lv: data }); });
    return { getTable: () => ({ getData: () => rows }) } as unknown as MDBReader;
  };
  const FORM_BLOB = Buffer.concat([head(21, 150), TRAILER]);
  it('reads each form named by the index; leaves out Access\'s temporary ones; a folder serves one name; what is not read has no text', () => {
    const got = readDesignBlobs(storage([['F1', 0], ['~TMPCLP1', 1], ['Twice', 0], ['Lost', 5], ['Broken', 2]], { 0: FORM_BLOB, 1: FORM_BLOB, 2: Buffer.alloc(40, 7) }));
    expect(got.map((d) => [d.kind, d.name, d.text === null])).toEqual([['form', 'F1', false], ['form', 'Twice', true], ['form', 'Lost', true], ['form', 'Broken', true]]);
    expect(got[0]!.text).toBe('Version =21\r\nVersionRequired =20\r\nBegin Form\r\n    NoSaveCTIWhenDisabled =1\r\nEnd\r\n');
    expect(got.map((d) => d.reason)).toEqual([undefined, 'fileNotRead', 'fileNotRead', 'fileNotRead']); // the report then says the file did not give it, not that an export folder lacks it
  });
  it('a form whose code the VBA reader could not read is marked; one that is not read itself only says that', () => {
    const vba: VbaStorage = { modules: [], codeBehind: () => null, codeNotRead: (_kind, name) => name !== 'Plain', locked: false, refused: null };
    const got = readDesignBlobs(storage([['Coded', 0], ['Plain', 1], ['Broken', 2]], { 0: FORM_BLOB, 1: FORM_BLOB, 2: Buffer.alloc(40, 7) }), vba);
    expect(got.map((d) => [d.name, d.codeNotRead, d.reason])).toEqual([['Coded', true, undefined], ['Plain', undefined, undefined], ['Broken', undefined, 'fileNotRead']]);
  });
  it('once the texts kept reach the cap, the following objects are not read', () => {
    const got = readDesignBlobs(storage([['A', 0], ['B', 1], ['C', 2]], { 0: FORM_BLOB, 1: FORM_BLOB, 2: FORM_BLOB }), undefined, 10);
    expect(got.map((d) => d.text === null)).toEqual([false, true, true]);
  });
  it('thirty thousand forms are looked up once each, not once per row of the table', () => {
    const forms: [string, number][] = [], blobs: Record<number, Buffer> = {};
    for (let i = 0; i < 30_000; i++) { forms.push([`F${i}`, i]); blobs[i] = FORM_BLOB; }
    const reader = storage(forms, blobs);
    const t = performance.now();
    expect(readDesignBlobs(reader).filter((d) => d.text !== null).length).toBe(30_000);
    expect(performance.now() - t).toBeLessThan(5000);
  });
});
