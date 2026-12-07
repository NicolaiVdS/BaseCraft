# Makes an .accdb with a calculated field of every result type and writes what the engine reads in it (<Path>.json).
# The Access database engine alone (DAO): no Access window, no Access process.
param([string]$Path, [string]$Password = '')
$ErrorActionPreference = 'Stop'
if (Test-Path $Path) { Remove-Item $Path -Confirm:$false }
$e = New-Object -ComObject DAO.DBEngine.120
$loc = ';LANGID=0x0409;CP=1252;COUNTRY=0' + $(if ($Password) { ";pwd=$Password" } else { '' })
$db = $e.CreateDatabase($Path, $loc, 128)
$t = $db.CreateTableDef('T')
function Add-Field([string]$n, [int]$ty, [int]$size = 0, [string]$expr = '') {
  $f = if ($size) { $t.CreateField($n, $ty, $size) } else { $t.CreateField($n, $ty) }
  if ($expr) { $f.Expression = $expr }
  try { $t.Fields.Append($f) } catch { "REFUSED $n : $($_.Exception.Message)" }
}
Add-Field 'Id' 4; Add-Field 'Txt' 10 50; Add-Field 'N' 7; Add-Field 'D' 8; Add-Field 'M' 12; Add-Field 'B' 2; Add-Field 'I' 3; Add-Field 'S' 6; Add-Field 'C' 5; Add-Field 'Y' 1; Add-Field 'G' 15; Add-Field 'L' 16
Add-Field 'CText' 10 255 '[Txt] & "-" & [Id]'
Add-Field 'CMemo' 12 0 '[M] & "!"'
Add-Field 'CByte' 2 0 '[B]'
Add-Field 'CInt' 3 0 '[I]'
Add-Field 'CLong' 4 0 '[Id]*100000'
Add-Field 'CSingle' 6 0 '[S]'
Add-Field 'CDouble' 7 0 '[N]/3'
Add-Field 'CCur' 5 0 '[C]'
Add-Field 'CDate' 8 0 '[D]+1'
Add-Field 'CBool' 1 0 '[Id]>1'
Add-Field 'CGuid' 15 0 '[G]'
Add-Field 'CBig' 16 0 '[L]'
$db.TableDefs.Append($t)
$db.Execute("INSERT INTO T (Id, Txt, N, D, M, B, I, S, C, Y, G, L) VALUES (1, 'abc', 10.5, #2026-12-07 10:20:30#, 'short', 200, -1234, 1.1, 12.3456, True, '{11111111-2222-3333-4444-555555555555}', 9007199254740993)", 128)
$db.Execute("INSERT INTO T (Id, Txt, N, D, M) VALUES (2, '" + [char]0x65E5 + [char]0x672C + " " + [char]0x00E9 + "', -7, #1899-12-31#, '" + ('x' * 900) + "')", 128)
$db.Execute("INSERT INTO T (Id) VALUES (3)", 128)
$db.Execute("INSERT INTO T (Id, Txt, N, D, M) SELECT 4, 'big', 1, #2000-01-01#, M & M & M & M & M & M FROM T WHERE Id = 2", 128)
$rs = $db.OpenRecordset('SELECT * FROM T ORDER BY Id')
$inv = [Globalization.CultureInfo]::InvariantCulture
$out = @()
while (-not $rs.EOF) {
  $o = [ordered]@{}
  foreach ($f in $rs.Fields) { $v = $f.Value; $o[$f.Name] = if ($v -is [DBNull] -or $null -eq $v) { $null } elseif ($v -is [datetime]) { $v.ToString('yyyy-MM-dd HH:mm:ss', $inv) } elseif ($v -is [bool]) { $v } elseif ($v -is [string]) { $v } else { ([IFormattable]$v).ToString($null, $inv) } }
  $out += [pscustomobject]$o; $rs.MoveNext()
}
$rs.Close()
$ty = [ordered]@{}; foreach ($f in $db.TableDefs.Item('T').Fields) { $ty[$f.Name] = $f.Type }
$db.Close()
[IO.File]::WriteAllText("$Path.json", (ConvertTo-Json @{ rows = $out; types = $ty } -Depth 5), (New-Object Text.UTF8Encoding $false))
'ok'
