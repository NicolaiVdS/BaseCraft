# Read-only ODBC reader for BaseCraft's External Data > Import > ODBC Database (Windows; Linux uses unixODBC's isql).
#   powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File odbc.ps1
#   stdin : one UTF-8 JSON line: {"op":"dsns"} | {"op":"tables","connection":"<ODBC connection string>"}
#           | {"op":"read","connection":"...","schema":"<or empty>","table":"<a name 'tables' listed>"}
#           | {"op":"exec","connection":"...","sql":"<text run as typed>"}: first line {"columns":[...]} (none: []), the rows of the first
#           result, then {"affected":n} (a pass-through: the text is the user's, run as the login allows).
#           The connection string (login included) only travels on stdin, never on the command line.
#   stdout: one JSON value per line. dsns: ["name",...]. tables: [{"name":..,"schema":..},...].
#           read: first line {"columns":[{"name":..,"kind":"int|float|bool|date|text|longText|other","size":n}]}, then one JSON array
#           per row (null, or the value as text: dates "yyyy-MM-dd HH:mm:ss", numbers invariant, yes/no "1"/"0", binary null).
#   exit  : 0 success; 1 failure, one line on stderr (the driver's message).
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Web.Extensions
$json = New-Object Web.Script.Serialization.JavaScriptSerializer
$json.MaxJsonLength = [int]::MaxValue
$inv = [Globalization.CultureInfo]::InvariantCulture
function Out-Line($v) { [Console]::Out.WriteLine($json.Serialize($v)) }
function Kind([Type]$t, [int]$size) {
  switch ($t.FullName) {
    { $_ -in 'System.Int16', 'System.Int32', 'System.Byte', 'System.SByte', 'System.UInt16' } { return 'int' }
    'System.Decimal' { return 'decimal' }
    { $_ -in 'System.Int64', 'System.UInt32', 'System.UInt64', 'System.Single', 'System.Double' } { return 'float' }
    'System.Boolean' { return 'bool' }
    'System.DateTime' { return 'date' }
    { $_ -in 'System.String', 'System.TimeSpan', 'System.Guid' } { if ($size -gt 0 -and $size -le 255) { return 'text' } else { return 'longText' } }
    default { return 'other' }
  }
}
# $force: column indexes read as numbers although the driver gave them as text (the BIGINT columns of Read-Fallback).
function Out-Reader($r, $force = @()) {
  $cols = @($r.GetSchemaTable().Rows | ForEach-Object { @{ name = [string]$_['ColumnName']; kind = (Kind $_['DataType'] ([int]$_['ColumnSize'])); size = [int]$_['ColumnSize'] } })
  foreach ($i in $force) { $cols[$i].kind = 'float' }
  Out-Line @{ columns = $cols }
  while ($r.Read()) {
    $row = New-Object object[] $cols.Count
    for ($i = 0; $i -lt $cols.Count; $i++) {
      if ($cols[$i].kind -eq 'other') { continue }
      # an integer is asked as text, before anything else reads it: the driver may clip it to 32 bits (SQLite ODBC: 3000000000
      # comes back as 2147483647). A NULL makes GetString throw: it stays null.
      if ($cols[$i].kind -eq 'int') { try { $row[$i] = $r.GetString($i) } catch { if (-not $r.IsDBNull($i)) { throw } }; continue }
      # a date the driver cannot give as a date (a text in a date column, a year .NET does not hold): its text, or `#`; the import then
      # leaves the field empty and says so, the row and the table are read all the same
      if ($cols[$i].kind -eq 'date') {
        try { if (-not $r.IsDBNull($i)) { $row[$i] = ([datetime]$r.GetValue($i)).ToString('yyyy-MM-dd HH:mm:ss', $inv) } }
        catch { try { $row[$i] = $r.GetString($i) } catch { $row[$i] = '#' } }
        continue
      }
      if ($r.IsDBNull($i)) { continue }
      $v = $r.GetValue($i)
      $row[$i] = switch ($cols[$i].kind) {
        'date' { ([datetime]$v).ToString('yyyy-MM-dd HH:mm:ss', $inv) }
        'bool' { if ($v) { '1' } else { '0' } }
        { $_ -in 'int', 'float', 'decimal' } { [string]::Format($inv, '{0}', $v) }
        default { [string]$v }
      }
    }
    Out-Line $row
  }
}
# A driver that reports a type System.Data.Odbc does not know (SQLite ODBC: BIGINT as -25) makes GetSchemaTable throw: the columns
# are then listed by the source's catalog and each BIGINT is read as its text, kept as a number.
function Read-Fallback($conn, $b, $q, [string]$schema, [string]$table) {
  $cols = @($conn.GetSchema('Columns').Rows | Where-Object { $_['TABLE_NAME'] -ceq $table -and ($schema -eq '' -or $_['TABLE_SCHEM'] -ceq $schema) } | Sort-Object { [int]$_['ORDINAL_POSITION'] })
  if ($cols.Count -eq 0) { throw 'Unknown table.' }
  $force = @(); $list = @()
  for ($i = 0; $i -lt $cols.Count; $i++) {
    $c = $b.QuoteIdentifier([string]$cols[$i]['COLUMN_NAME'], $conn)
    if ([int]$cols[$i]['DATA_TYPE'] -eq -5) { $list += "CAST($c AS VARCHAR(40)) AS $c"; $force += $i } else { $list += $c }
  }
  $cmd = $conn.CreateCommand()
  $cmd.CommandText = "SELECT $($list -join ', ') FROM $q"
  $cmd.CommandTimeout = 0
  Out-Reader $cmd.ExecuteReader() $force
}
try {
  $req = $json.DeserializeObject([Console]::In.ReadLine())
  if ($req['op'] -eq 'dsns') {
    Out-Line ([string[]]@(Get-OdbcDsn | Where-Object { $_.Platform -ne '32-bit' } | ForEach-Object { [string]$_.Name } | Sort-Object -Unique))
    exit 0
  }
  $conn = New-Object Data.Odbc.OdbcConnection($req['connection'])
  $conn.Open()
  try {
    if ($req['op'] -eq 'exec') {
      $cmd = $conn.CreateCommand()
      $cmd.CommandText = [string]$req['sql']
      $cmd.CommandTimeout = 0 # no driver limit: the Node side kills the process at the pass-through's timeout
      $r = $cmd.ExecuteReader()
      if ($r.FieldCount -gt 0) { Out-Reader $r } else { Out-Line @{ columns = @() } }
      while ($r.NextResult()) { }
      $r.Close()
      Out-Line @{ affected = [Math]::Max(0, [int]$r.RecordsAffected) }
      exit 0
    }
    $found = @($conn.GetSchema('Tables').Rows | Where-Object { $_['TABLE_TYPE'] -in 'TABLE', 'VIEW', 'BASE TABLE' } |
      ForEach-Object { @{ name = [string]$_['TABLE_NAME']; schema = [string]$_['TABLE_SCHEM'] } })
    if ($req['op'] -eq 'tables') { Out-Line $found; exit 0 }
    # the table must be one the source listed: its name is quoted by the driver's own rule, never pasted as typed
    $schema = [string]$req['schema']; $table = [string]$req['table']
    if (-not ($found | Where-Object { $_.name -ceq $table -and $_.schema -ceq $schema })) { throw 'Unknown table.' }
    $b = New-Object Data.Odbc.OdbcCommandBuilder
    $q = $b.QuoteIdentifier($table, $conn)
    if ($schema) { $q = $b.QuoteIdentifier($schema, $conn) + '.' + $q }
    $cmd = $conn.CreateCommand()
    $cmd.CommandText = "SELECT * FROM $q"
    $cmd.CommandTimeout = 0
    $r = $cmd.ExecuteReader()
    $known = $true
    try { $null = $r.GetSchemaTable() } catch { $known = $false }
    if ($known) { Out-Reader $r } else { $r.Close(); Read-Fallback $conn $b $q $schema $table }
  } finally { $conn.Dispose() }
} catch {
  [Console]::Error.WriteLine(($_.Exception.Message -replace '\s+', ' '))
  exit 1
}
