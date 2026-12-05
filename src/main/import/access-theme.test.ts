import { deflateSync } from 'node:zlib';
import JSZip from 'jszip';
import type MDBReader from 'mdb-reader';
import { describe, expect, it } from 'vitest';
import { attachmentFile, readAccessTheme } from './access-theme';

const clr = (s: string, v: string) => `<a:${s}>\n  <a:srgbClr val="${v}"/></a:${s}>`;   // a line break inside: some writers indent the scheme
const xml = (major = 'Georgia') => `<?xml version="1.0"?><a:theme xmlns:a="x" name="T"><a:themeElements><a:clrScheme name="C">
<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
${clr('dk2', '0E2841')}${clr('lt2', 'E8E8E8')}${['156082', 'E97132', '196B24', '0F9ED5', 'A02B93', '4EA72E'].map((v, i) => clr(`accent${i + 1}`, v)).join('')}${clr('hlink', '467886')}${clr('folHlink', '96607D')}
</a:clrScheme><a:fontScheme name="F"><a:majorFont>\n<a:latin typeface="${major}"/></a:majorFont><a:minorFont><a:latin typeface="Verdana"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;
async function thmx(text: string | null = xml()): Promise<Buffer> {
  const z = new JSZip();
  z.file(text === null ? 'other.xml' : 'theme/theme/theme1.xml', text ?? '<x/>');
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
/** An attachment as Access stores it: stored (0) or deflated (1), a length, then a header (its own length first) and the file. */
function attachment(file: Buffer, deflated = true): Buffer {
  const header = Buffer.alloc(20);
  header.writeUInt32LE(20, 0);
  const content = Buffer.concat([header, file]);
  const head = Buffer.alloc(8);
  head.writeUInt32LE(deflated ? 1 : 0, 0);
  head.writeUInt32LE(content.length, 4);
  return Buffer.concat([head, deflated ? deflateSync(content) : content]);
}
interface Flat { FileType: unknown; FileData: unknown }
/** A reader whose attachment table of MSysResources holds `rows`; `asked` counts the rows whose bytes were read. */
function reader(rows: Flat[], opts: { owner?: string; tables?: string[]; kinds?: string[] } = {}): { r: MDBReader; asked: () => number } {
  const flat = `f_${'0123456789ABCDEF'.repeat(2)}_Data`;
  let asked = 0;
  const names = opts.tables ?? ['MSysObjects', `f_${'B'.repeat(32)}_Data`, `f_${'A'.repeat(32)}_Data`, flat, 'MSysResources'];
  const table = (name: string) => {
    if (name === 'MSysObjects') return { getData: () => names.map((Name) => ({ Name })) };
    if (name === 'MSysResources') return { getData: () => (opts.kinds ?? ['img', 'thmx']).map((Type) => ({ Type })) };
    if (name.startsWith('f_B')) throw new Error('a table the reader does not open');
    if (name !== flat) return { getColumns: () => [{ name: 'Other_Data' }], getData: () => { throw new Error('not this one'); } };
    return {
      getColumns: () => [{ name: 'FileType' }, { name: 'FileData' }, { name: opts.owner ?? 'MSysResources_Data' }],
      getData: (o: { columns: string[]; rowOffset?: number; rowLimit?: number }) => {
        const part = rows.slice(o.rowOffset ?? 0, (o.rowOffset ?? 0) + (o.rowLimit ?? Infinity));
        if (o.columns.includes('FileData')) asked += part.length;
        return part.map((x) => Object.fromEntries(o.columns.map((c) => [c, x[c as keyof Flat]])));
      },
    };
  };
  return { r: { getTable: table } as unknown as MDBReader, asked: () => asked };
}

describe('attachmentFile', () => {
  it('gives the file of a deflated and of a stored attachment', () => {
    const file = Buffer.from('PK-the-file');
    expect(attachmentFile(attachment(file))?.equals(file)).toBe(true);
    expect(attachmentFile(attachment(file, false))?.equals(file)).toBe(true);
  });
  it('refuses a short one, another kind, a header out of the content, bytes that do not inflate, and one that inflates past the cap', () => {
    const good = attachment(Buffer.from('PK'));
    expect(attachmentFile(good.subarray(0, 11))).toBeNull();
    const kind = Buffer.from(good); kind.writeUInt32LE(2, 0);
    expect(attachmentFile(kind)).toBeNull();
    const far = attachment(Buffer.from('PK'), false); far.writeUInt32LE(5000, 8);
    expect(attachmentFile(far)).toBeNull();
    expect(attachmentFile(Buffer.concat([good.subarray(0, 8), Buffer.from('not deflate at all')]))).toBeNull();
    const head = Buffer.alloc(8); head.writeUInt32LE(1, 0); head.writeUInt32LE(11 * 1024 * 1024, 4);
    expect(attachmentFile(Buffer.concat([head, deflateSync(Buffer.alloc(11 * 1024 * 1024))]))).toBeNull();   // 11 MB of zeros in a few KB
  });
});

describe('readAccessTheme', () => {
  it("reads the fonts and the 12 colours in the order of Access's index, and the bytes of the theme only", async () => {
    const picture = { FileType: 'png', FileData: Buffer.from('picture') };
    const { r, asked } = reader([picture, picture, { FileType: 'THMX', FileData: attachment(await thmx()) }, picture]);
    expect(await readAccessTheme(r)).toEqual({ fonts: ['Georgia', 'Verdana'],
      colors: ['000000', 'ffffff', '0e2841', 'e8e8e8', '156082', 'e97132', '196b24', '0f9ed5', 'a02b93', '4ea72e', '467886', '96607d'] });
    expect(asked()).toBe(1);
  });
  it('a theme row with no type is found by what it holds, among pictures and other untyped rows', async () => {
    const picture = { FileType: 'jpg', FileData: attachment(Buffer.from('picture'), false) };
    const theme = attachment(await thmx());
    for (const type of ['', null]) {
      const { r, asked } = reader([picture, { FileType: '', FileData: attachment(Buffer.from('PK but no theme')) }, picture, { FileType: type, FileData: theme }]);
      expect((await readAccessTheme(r))?.fonts).toEqual(['Georgia', 'Verdana']);
      expect(asked()).toBe(2);
    }
  });
  it('no theme, or several: null', async () => {
    const one = { FileType: 'thmx', FileData: attachment(await thmx()) };
    expect(await readAccessTheme(reader([{ FileType: 'png', FileData: Buffer.from('x') }]).r)).toBeNull();
    expect(await readAccessTheme(reader([one, { FileType: 'thmx', FileData: attachment(await thmx(xml('Arial'))) }]).r)).toBeNull();
    expect(await readAccessTheme(reader([]).r)).toBeNull();
    expect(await readAccessTheme(reader([one], { kinds: ['thmx', 'thmx'] }).r)).toBeNull();
    expect(await readAccessTheme(reader([one], { kinds: ['img'] }).r)).toBeNull();
    expect(await readAccessTheme(reader([one, { FileType: '', FileData: attachment(await thmx(xml('Arial'))) }]).r)).toBeNull();
  });
  it('a file without the table, a table of another owner, a theme that is not one: null, never an error', async () => {
    const one = { FileType: 'thmx', FileData: attachment(await thmx()) };
    expect(await readAccessTheme(reader([one], { tables: ['MSysObjects', 'Customers'] }).r)).toBeNull();
    expect(await readAccessTheme(reader([one], { owner: 'Customers_Data' }).r)).toBeNull();
    expect(await readAccessTheme({ getTable: () => { throw new Error('no table'); } } as unknown as MDBReader)).toBeNull();
    for (const data of [Buffer.from('short'), attachment(Buffer.from('not a zip')), attachment(await thmx(null)), attachment(await thmx(xml().replace('accent3', 'accentX'))), 'text', null])
      expect(await readAccessTheme(reader([{ FileType: 'thmx', FileData: data }]).r)).toBeNull();
  });
  it('a theme file whose text inflates past the cap is refused', async () => {
    const huge = xml() + ' '.repeat(5 * 1024 * 1024);   // 5 MB of text in a zip of a few KB
    expect(await readAccessTheme(reader([{ FileType: 'thmx', FileData: attachment(await thmx(huge)) }]).r)).toBeNull();
  });
});
