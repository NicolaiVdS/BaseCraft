# Makes an .accdb with a field of the types BaseCraft reads through its own layer (Date/Time Extended, Replication ID, Hyperlink,
# Attachment, multivalued) and writes what the engine reads in it (<Path>.json). The Access database engine alone (DAO): no Access window, no Access process.
param([string]$Path, [string]$Password = '')
$ErrorActionPreference = 'Stop'
if (Test-Path $Path) { Remove-Item $Path -Confirm:$false }
$e = New-Object -ComObject DAO.DBEngine.120
$loc = ';LANGID=0x0409;CP=1252;COUNTRY=0' + $(if ($Password) { ";pwd=$Password" } else { '' })
$db = $e.CreateDatabase($Path, $loc, 128)
$t = $db.CreateTableDef('T')
function Add-Field([string]$n, [int]$ty, [int]$attr = 0) {
  $f = $t.CreateField($n, $ty)
  if ($attr) { $f.Attributes = $attr }
  $t.Fields.Append($f)
}
Add-Field 'Id' 4 17; Add-Field 'Ext' 26; Add-Field 'Guid' 15; Add-Field 'Hyper' 12 32768; Add-Field 'Att' 101; Add-Field 'Mv' 103
$db.TableDefs.Append($t)
$t3 = $db.CreateTableDef('Notes')   # Long Text columns only, one of them a hyperlink
$t3.Fields.Append($t3.CreateField('M', 12)); $h = $t3.CreateField('H', 12); $h.Attributes = 32768; $t3.Fields.Append($h); $db.TableDefs.Append($t3)
$db.Execute("INSERT INTO Notes (M, H) VALUES ('note', 'Site#https://example.org#')")
$t2 = $db.CreateTableDef('Plain')   # a table with a Replication ID and no other special column
$t2.Fields.Append($t2.CreateField('G', 15)); $db.TableDefs.Append($t2)
function Set-Value($rs, [string]$name, $v) {
  $f = $rs.Fields.Item($name)
  try { $f.Value = $v } catch { [void][System.__ComObject].InvokeMember('Value', [Reflection.BindingFlags]::SetProperty, $null, $f, @($v)) }
}
$dates = @('2026-12-17 13:45:30.1234567', '0001-01-01 00:00:00.0000000', '2025-12-31 23:59:59.9999999', '2026-01-01 00:00:00.0000001', '9999-12-31 23:59:59.9999999', '2024-02-29 12:00:00.5000000', $null)
$guids = @('{11111111-AAAA-BBBB-CCCC-DDDDDDDDDDDD}', '{09D7A6F2-1E4C-496E-9732-D88CA6A72A45}', '{00000000-0000-0000-0000-000000000001}')
$rs = $db.OpenRecordset('T')
$i = 0
foreach ($d in $dates) {
  $rs.AddNew()
  if ($d) { Set-Value $rs 'Ext' $d }
  if ($i -lt $guids.Count) { Set-Value $rs 'Guid' $guids[$i] }
  Set-Value $rs 'Hyper' "Site#https://example.org/p?a=1#sub$i#tip$i"
  $rs.Update(); $i++
}
$rs.MoveFirst()
$rs.Edit()
$c = $rs.Fields.Item('Mv').Value
foreach ($v in 10, 20) { $c.AddNew(); $c.Fields.Item('Value').Value = [int16]$v; $c.Update() }
$a = $rs.Fields.Item('Att').Value
$tmp = "$Path.att.txt"; [IO.File]::WriteAllText($tmp, 'hello attachment')
$a.AddNew(); $a.Fields.Item('FileData').LoadFromFile($tmp); $a.Update()
Remove-Item $tmp
$rs.Update(); $rs.Close()
$rs = $db.OpenRecordset('Plain'); $rs.AddNew(); Set-Value $rs 'G' $guids[1]; $rs.Update(); $rs.Close()
$rs = $db.OpenRecordset('SELECT Id, Ext, Guid, Hyper FROM T ORDER BY Id')
$out = @()
while (-not $rs.EOF) {
  $o = [ordered]@{}
  foreach ($f in $rs.Fields) {
    $v = $f.Value
    $o[$f.Name] = if ($v -is [DBNull] -or $null -eq $v) { $null } else {
      $s = [string]$v
      $s = $s -replace '^\{guid (\{.*\})\}$', '$1'                           # DAO shows a Replication ID as "{guid {...}}" here
      $s -replace '^(\d\d)/(\d\d)/(\d{4}) ', '$3-$1-$2 '                      # US date text of the engine to ISO order
    }
  }
  $out += [pscustomobject]$o; $rs.MoveNext()
}
$rs.Close()
$db.Close()
[IO.File]::WriteAllText("$Path.json", (ConvertTo-Json @{ rows = $out } -Depth 5), (New-Object Text.UTF8Encoding $false))
'ok'
