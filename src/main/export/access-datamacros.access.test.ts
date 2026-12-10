// Needs Microsoft Access (Windows) and BASECRAFT_ACCESS_TESTS=1: a table's data macros are exported with LoadFromText acTableDataMacro; the exported .accdb is then
// written to with DAO alone (the engine runs the macros) and the answer is the one BaseCraft gives for the same write.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';
import { dataMacrosFromXml } from '../../shared/macro/data-macro-xml';
import { setDataMacros } from '../db/schema';
import { exportToAccdb } from './access-build';
import { makeFixture, type Fixture } from './fixture';

const installed = process.platform === 'win32' && spawnSync('reg', ['query', 'HKCR\\Access.Application'], { stdio: 'ignore' }).status === 0 && process.env.BASECRAFT_ACCESS_TESTS === '1';
const ROOT = join(__dirname, '../../..');
const XML = `<?xml version="1.0" encoding="UTF-16" standalone="no"?><DataMacros xmlns="http://schemas.microsoft.com/office/accessservices/2009/11/application">
<DataMacro Event="AfterInsert"><Statements><LookUpRecord><Data><Reference>Customers</Reference><WhereCondition>[Id]=[Orders].[Customer]</WhereCondition></Data><Statements>
<EditRecord><Data/><Statements><Action Name="SetField"><Argument Name="Field">Qty</Argument><Argument Name="Value">[Qty]+1</Argument></Action></Statements></EditRecord></Statements></LookUpRecord></Statements></DataMacro>
<DataMacro Event="BeforeChange"><Statements><ConditionalBlock><If><Condition>[Orders].[Total]&lt;0</Condition><Statements><Action Name="RaiseError"><Argument Name="Number">5</Argument><Argument Name="Description">negative</Argument></Action></Statements></If></ConditionalBlock></Statements></DataMacro>
</DataMacros>`;

describe.skipIf(!installed)('export to .accdb: data macros (BASECRAFT_ACCESS_TESTS=1)', () => {
  let fx: Fixture;
  let target: string;
  let result: Awaited<ReturnType<typeof exportToAccdb>>;
  beforeAll(async () => {
    fx = makeFixture();
    expect(setDataMacros(fx.db, 'Orders', dataMacrosFromXml(XML)!.macros)).toBe(true);
    target = join(fx.dir, 'dm.accdb');
    result = await exportToAccdb({ db: fx.db, source: 'fixture.basecraft', target, script: join(ROOT, 'resources/access-build.ps1'), timeoutMs: 240_000 });
  }, 600_000);
  afterAll(() => fx?.close());

  it('reports the data macros as exported', () => {
    expect(result).toMatchObject({ ok: true, kind: 'accdb' });
    if (!result.ok) return;
    expect(result.report.lines).toContainEqual(expect.objectContaining({ code: 'dataMacrosExported', object: 'Orders' }));
    expect(result.report.lines.filter((l) => l.code === 'dataMacrosNotExported')).toEqual([]);
  });

  it('runs them in Access\'s engine: the After Insert macro bumps the customer, the Before Change refuses a negative total', () => {
    const script = join(fx.dir, 'run.ps1');
    fs.writeFileSync(script, [
      `$eng = New-Object -ComObject DAO.DBEngine.120`,
      `$db = $eng.Workspaces.Item(0).OpenDatabase('${target.replace(/'/g, "''")}')`,
      `$before = $db.OpenRecordset('SELECT Qty FROM Customers WHERE Id = 1').Fields.Item(0).Value`,
      `$db.Execute('INSERT INTO Orders (Customer, Total) VALUES (1, 7)', 128)`,
      `$after = $db.OpenRecordset('SELECT Qty FROM Customers WHERE Id = 1').Fields.Item(0).Value`,
      `$refused = 'no'; try { $db.Execute('INSERT INTO Orders (Customer, Total) VALUES (1, -1)', 128) } catch { $refused = 'yes' }`,
      `$db.Close()`,
      `Write-Output ("RESULT " + $before + " " + $after + " " + $refused)`,
    ].join('\r\n'));
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { encoding: 'utf8', timeout: 120_000 });
    const m = /RESULT (-?\d+) (-?\d+) (\w+)/.exec(r.stdout);
    expect(m, r.stdout + r.stderr).not.toBeNull();
    expect(Number(m![2]) - Number(m![1])).toBe(1);
    expect(m![3]).toBe('yes');
  });
});
