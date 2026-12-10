import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EXCEL_SPEC } from '../../shared/exchange';
import { defaultSpec } from '../../shared/import-text';

const calls: [string, ...unknown[]][] = [];
const rec = <T,>(name: string, v: T) => vi.fn(async (...a: unknown[]) => { calls.push([name, ...a]); return v; });
const tables = [{ name: 'Clients' }];
const api = {
  app: { getSettings: async () => ({ region: 'en-US' }) },
  tables: { list: async () => tables, design: async () => ({ fields: [{ name: 'Id' }, { name: 'Name' }] }) },
  objects: { list: async () => [{ name: 'QSel' }] },
  sources: { describe: vi.fn(async () => ({ parameters: [] })) },
  exchange: { exportTextTo: rec('exportTextTo', { ok: true, rows: 1, warnings: {} }), exportExcelTo: rec('exportExcelTo', { ok: true, rows: 1, warnings: {} }) },
  importText: { allowPath: vi.fn(async (p: string) => { calls.push(['allowPath', p]); return p; }), specs: async () => ({ Spec1: { ...defaultSpec, delimiter: ';' } }),
    preview: vi.fn(async (_p: string, spec: unknown) => ({ spec: spec ?? { ...defaultSpec, hasHeader: true, fields: [{ name: 'Id', type: 'integer', indexed: 'no', skip: false }, { name: 'Name', type: 'shortText', indexed: 'no', skip: false }] } })),
    run: vi.fn(async (...a: unknown[]) => { calls.push(['textRun', ...a]); return { ok: true, table: 'Clients', imported: 2, errors: 0 }; }) },
  importExcel: { preview: vi.fn(async () => ({ sheet: 'S1', fields: [{ name: 'A', type: 'shortText', indexed: 'no', skip: false }] })),
    run: vi.fn(async (...a: unknown[]) => { calls.push(['excelRun', ...a]); return { ok: true, table: 'New', imported: 1, errors: 0 }; }) },
};
vi.mock('../bridge', () => ({ api }));
vi.mock('../exchange/export', () => ({ exportObject: vi.fn(async () => {}) }));
vi.mock('../exchange/saved-import', () => ({ runSavedImportNamed: vi.fn(async () => true) }));
const { transferSpreadsheet, transferText } = await import('./macro-transfer');
const d = { dispatch: vi.fn(), modal: {} } as never;

beforeEach(() => { calls.length = 0; vi.clearAllMocks(); });

describe('ImportExportText', () => {
  it('exports a table to the file the macro names, with the header when asked', async () => {
    await transferText(d, { TransferType: 'export', TableName: 'clients', FileName: 'C:/x/c.csv', HasFieldNames: 'yes' });
    expect(calls[0]).toMatchObject(['exportTextTo', { ref: { kind: 'table', name: 'Clients' } }, { hasHeader: true }, 'C:/x/c.csv']);
  });
  it('a parameter query or a missing source is refused, not asked', async () => {
    api.sources.describe.mockResolvedValueOnce({ parameters: [{ name: 'p' }] } as never);
    await expect(transferText(d, { TransferType: 'export', TableName: 'QSel', FileName: 'C:/x/c.csv' })).rejects.toThrow('bc:commandUnavailable');
    await expect(transferText(d, { TransferType: 'export', TableName: 'Nope', FileName: 'C:/x/c.csv' })).rejects.toThrow('bc:notFound||Nope');
    await expect(transferText(d, { TransferType: 'export', TableName: 'Clients', FileName: 'C:/x/c.csv', SpecificationName: 'S' })).rejects.toThrow('bc:commandUnavailable');
  });
  it('imports through the path the main process allowed, appending to an existing table by the header names', async () => {
    await transferText(d, { TransferType: 'import', TableName: 'Clients', FileName: 'C:/x/c.csv', HasFieldNames: 'yes' });
    expect(calls[0]).toEqual(['allowPath', 'C:/x/c.csv']);
    expect(calls[1]).toMatchObject(['textRun', 'C:/x/c.csv', { target: { kind: 'append', table: 'Clients', mapping: ['Id', 'Name'] } }]);
    expect(d.dispatch).toHaveBeenCalledWith({ type: 'tableSaved', name: 'Clients' });
  });
  it('a new table when there is none; a saved specification by name (and a missing one is not found); the first line is data without Has Field Names', async () => {
    await transferText(d, { TransferType: 'import', TableName: 'Fresh', FileName: 'C:/x/c.csv', HasFieldNames: 'no' });
    const plan = calls.find((c) => c[0] === 'textRun')![2] as { spec: { hasHeader: boolean }; target: unknown };
    expect(plan.target).toEqual({ kind: 'new', table: 'Fresh', primaryKey: { kind: 'auto' } });
    expect(plan.spec.hasHeader).toBe(false);
    await transferText(d, { TransferType: 'import', SpecificationName: 'Spec1', TableName: 'Fresh', FileName: 'C:/x/c.csv' });
    expect(api.importText.preview).toHaveBeenLastCalledWith('C:/x/c.csv', expect.objectContaining({ delimiter: ';' }));
    await expect(transferText(d, { TransferType: 'import', SpecificationName: 'None', TableName: 'Fresh', FileName: 'C:/x/c.csv' })).rejects.toThrow('bc:notFound||None');
  });
  it('the file is required', async () => { await expect(transferText(d, { TransferType: 'import', TableName: 'T' })).rejects.toThrow('bc:missingArgument'); });
});

describe('ImportExportSpreadsheet', () => {
  it('exports to the workbook the macro names', async () => {
    await transferSpreadsheet(d, { TransferType: 'export', TableName: 'Clients', FileName: 'C:/x/c.xlsx' });
    expect(calls[0]).toMatchObject(['exportExcelTo', { ref: { name: 'Clients' } }, 'C:/x/c.xlsx']);
  });
  it('imports the first sheet with the readers of the dialog, into a new table', async () => {
    await transferSpreadsheet(d, { TransferType: 'import', TableName: 'New', FileName: 'C:/x/c.xlsx', HasFieldNames: 'yes' });
    expect(api.importExcel.preview).toHaveBeenCalledWith('C:/x/c.xlsx', null, true);
    expect(calls.find((c) => c[0] === 'excelRun')).toMatchObject(['excelRun', 'C:/x/c.xlsx', 'S1', true, { spec: { delimiter: EXCEL_SPEC.delimiter, hasHeader: true, fields: [{ name: 'A' }] }, target: { kind: 'new', table: 'New' } }]);
  });
});
