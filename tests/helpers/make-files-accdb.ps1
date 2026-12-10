# Makes an .accdb with Attachment fields (several files in a cell, a device name (the engine refuses two of one name), a 17 MiB file, one
# over 25 MB, an empty one, 600 rows of 100 KB) and writes what the engine reads in it (<Path>.json: per row, each file's name, size and SHA-1).
# The Access database engine alone (DAO): no Access window, no Access process.
param([string]$Path, [string]$Password = '')
$ErrorActionPreference = 'Stop'
if (Test-Path $Path) { Remove-Item $Path -Confirm:$false }
$tmp = "$Path.files"; if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Confirm:$false }
New-Item -ItemType Directory -Path "$tmp\a", "$tmp\b" | Out-Null
[IO.File]::WriteAllText("$tmp\a\same.txt", 'first, of the folder a'); [IO.File]::WriteAllText("$tmp\b\same.txt", 'second, of the folder b')
[IO.File]::WriteAllText("$tmp\con.txt", 'a device name')
$rnd = New-Object byte[] (17MB); (New-Object Random 7).NextBytes($rnd); [IO.File]::WriteAllBytes("$tmp\big.bin", $rnd)
[IO.File]::WriteAllBytes("$tmp\huge.bin", (New-Object byte[] (26MB)))
[IO.File]::WriteAllBytes("$tmp\empty.dat", (New-Object byte[] 0))
$small = New-Object byte[] (100KB); (New-Object Random 3).NextBytes($small); [IO.File]::WriteAllBytes("$tmp\small.bin", $small)
$e = New-Object -ComObject DAO.DBEngine.120
$loc = ';LANGID=0x0409;CP=1252;COUNTRY=0' + $(if ($Password) { ";pwd=$Password" } else { '' })
$db = $e.CreateDatabase($Path, $loc, 128)
foreach ($n in 'T', 'Many') {
  $t = $db.CreateTableDef($n)
  $f = $t.CreateField('Id', 4); $f.Attributes = 17; $t.Fields.Append($f)
  $t.Fields.Append($t.CreateField('Att', 101))
  $db.TableDefs.Append($t)
}
function Add-Row($rs, $files) {
  $rs.AddNew(); $rs.Update(); $rs.Bookmark = $rs.LastModified   # the record exists before its files are added (the engine refuses them on a new one)
  $rs.Edit()
  $a = $rs.Fields.Item('Att').Value
  foreach ($f in $files) { $a.AddNew(); $a.Fields.Item('FileData').LoadFromFile($f.path); $a.Update() }
  $rs.Update()
}
$rs = $db.OpenRecordset('T')
Add-Row $rs @(@{ path = "$tmp\a\same.txt" },@{ path = "$tmp\con.txt" })
Add-Row $rs @(@{ path = "$tmp\big.bin" })
Add-Row $rs @(@{ path = "$tmp\huge.bin" })
Add-Row $rs @(@{ path = "$tmp\empty.dat" })
$rs.AddNew(); $rs.Update()   # no file at all
$rs.Close()
$rs = $db.OpenRecordset('Many')
for ($i = 1; $i -le 600; $i++) { Add-Row $rs @(@{ path = "$tmp\small.bin" }) }
$rs.Close()
# what the engine reads: every file of T saved and hashed
$rs = $db.OpenRecordset('SELECT Id, Att FROM T ORDER BY Id')
$sha = [Security.Cryptography.SHA1]::Create(); $rows = @()
while (-not $rs.EOF) {
  $files = @(); $a = $rs.Fields.Item('Att').Value
  while (-not $a.EOF) {
    $out = "$tmp\out.bin"; if (Test-Path $out) { Remove-Item $out }
    $a.Fields.Item('FileData').SaveToFile($out)
    $bytes = [IO.File]::ReadAllBytes($out)
    $files += [pscustomobject]@{ name = [string]$a.Fields.Item('FileName').Value; size = $bytes.Length; sha1 = ([BitConverter]::ToString($sha.ComputeHash($bytes)) -replace '-', '') }
    $a.MoveNext()
  }
  $rows += [pscustomobject]@{ id = [int]$rs.Fields.Item('Id').Value; files = $files }
  $rs.MoveNext()
}
$rs.Close(); $db.Close()
Remove-Item $tmp -Recurse -Confirm:$false
[IO.File]::WriteAllText("$Path.json", (ConvertTo-Json @{ rows = $rows } -Depth 6), (New-Object Text.UTF8Encoding $false))
'ok'
