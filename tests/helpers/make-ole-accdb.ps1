# Makes an .accdb with an OLE Object field whose cells are the files cell1.bin, cell2.bin, ... of -Dir (in that order; a missing number is an
# empty cell), and writes what the engine reads back (<Path>.json: per row, the size and SHA-1 of the cell). The Access database engine alone
# (DAO): no Access window, no Access process.
param([string]$Path, [string]$Dir, [int]$Count)
$ErrorActionPreference = 'Stop'
if (Test-Path $Path) { Remove-Item $Path -Confirm:$false }
$e = New-Object -ComObject DAO.DBEngine.120
$db = $e.CreateDatabase($Path, ';LANGID=0x0409;CP=1252;COUNTRY=0', 128)
$t = $db.CreateTableDef('T')
$f = $t.CreateField('Id', 4); $f.Attributes = 17; $t.Fields.Append($f)
$t.Fields.Append($t.CreateField('Pic', 11))   # dbLongBinary: OLE Object
$db.TableDefs.Append($t)
$rs = $db.OpenRecordset('T')
for ($i = 1; $i -le $Count; $i++) {
  $rs.AddNew()
  $file = Join-Path $Dir "cell$i.bin"
  if (Test-Path $file) { $rs.Fields.Item('Pic').AppendChunk([byte[]][IO.File]::ReadAllBytes($file)) }
  $rs.Update()
}
$rs.Close()
$rs = $db.OpenRecordset('SELECT Id, Pic FROM T ORDER BY Id')
$sha = [Security.Cryptography.SHA1]::Create(); $rows = @()
while (-not $rs.EOF) {
  $v = $rs.Fields.Item('Pic').Value
  if ($v -is [DBNull] -or $null -eq $v) { $rows += [pscustomobject]@{ id = [int]$rs.Fields.Item('Id').Value; size = $null; sha1 = $null } }
  else { $b = [byte[]]$v; $rows += [pscustomobject]@{ id = [int]$rs.Fields.Item('Id').Value; size = $b.Length; sha1 = ([BitConverter]::ToString($sha.ComputeHash($b)) -replace '-', '') } }
  $rs.MoveNext()
}
$rs.Close(); $db.Close()
[IO.File]::WriteAllText("$Path.json", (ConvertTo-Json @{ rows = $rows } -Depth 5), (New-Object Text.UTF8Encoding $false))
'ok'
