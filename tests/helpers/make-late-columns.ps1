# Makes tables whose last columns were added after rows were written (after others were dropped, in some), a few rows then updated, and writes
# what the engine reads (<Path>.json). -Version 128: .accdb, 64: Jet 4 .mdb. The Access database engine alone (DAO): no Access window, no Access process.
param([string]$Path, [int]$Version = 128)
$ErrorActionPreference = 'Stop'
if (Test-Path $Path) { Remove-Item $Path -Confirm:$false }
$e = New-Object -ComObject DAO.DBEngine.120
$db = $e.CreateDatabase($Path, ';LANGID=0x0409;CP=1252;COUNTRY=0', $Version)
$all = [ordered]@{}
foreach ($n in 8, 9, 16) { foreach ($dropped in 0, 2) {
  $t = "T${n}_$dropped"
  $db.Execute("CREATE TABLE $t (" + ((0..($n - 1) | % { "c$_ LONG" }) -join ', ') + ')')
  for ($i = 1; $i -le 20; $i++) { $db.Execute("INSERT INTO $t VALUES (" + ((0..($n - 1) | % { $i * 1000 + $_ }) -join ', ') + ')') }
  for ($k = 1; $k -le $dropped; $k++) { $db.Execute("ALTER TABLE $t DROP COLUMN c$k") }
  foreach ($c in 'n LONG', 'm DOUBLE', 'y YESNO', 'x TEXT(20)', 'g GUID') { $db.Execute("ALTER TABLE $t ADD COLUMN $c") }
  foreach ($i in 2, 5, 9, 14) { $db.Execute("UPDATE $t SET n = $($i * 1000 + 8), m = 1.5, y = TRUE, x = 'late', g = '{09D7A6F2-1E4C-496E-9732-D88CA6A72A45}' WHERE c0 = $($i * 1000)") }
  $rs = $db.OpenRecordset("SELECT * FROM $t ORDER BY c0"); $out = @()
  while (-not $rs.EOF) {
    $o = [ordered]@{}
    foreach ($f in $rs.Fields) {
      $v = $f.Value
      $o[$f.Name] = if ($v -is [DBNull] -or $null -eq $v) { $null } else { [Convert]::ToString($v, [Globalization.CultureInfo]::InvariantCulture) -replace '^\{guid \{(.*)\}\}$', '$1' }
    }
    $out += [pscustomobject]$o; $rs.MoveNext()
  }
  $rs.Close(); $all[$t] = $out
} }
$db.Close()
[IO.File]::WriteAllText("$Path.json", (ConvertTo-Json $all -Depth 5), (New-Object Text.UTF8Encoding $false))
'ok'
