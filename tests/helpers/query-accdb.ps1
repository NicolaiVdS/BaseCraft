# Runs SELECT queries against the Access database engine (DAO alone: no Access window, no Access process) and writes what it answers:
# per query, the error it refuses it with, or the fields (name, whether multivalued), whether the result is updatable, and the rows (a multivalued cell as the list of its values).
# -Queries: a JSON file holding an array of SQL texts; -Out: the answers, as JSON.
param([string]$Path, [string]$Queries, [string]$Out, [string]$Password = '')
$ErrorActionPreference = 'Stop'
$e = New-Object -ComObject DAO.DBEngine.120
$db = if ($Password) { $e.OpenDatabase($Path, $false, $false, ";pwd=$Password") } else { $e.OpenDatabase($Path) }
$sqls = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($Queries, [Text.Encoding]::UTF8))
$answers = @()
foreach ($sql in @($sqls)) {
  $a = [ordered]@{ sql = $sql; error = $null; updatable = $false; fields = @(); rows = @() }
  $rs = $null
  try { $rs = $db.OpenRecordset($sql, 2) } catch { try { $rs = $db.OpenRecordset($sql) } catch { $a.error = [string]$_.Exception.Message } }
  if ($rs) {
    $a.updatable = [bool]$rs.Updatable
    $a.fields = @($rs.Fields | ForEach-Object { [ordered]@{ name = $_.Name; multi = [bool]$_.IsComplex } })
    $rows = New-Object System.Collections.ArrayList
    while (-not $rs.EOF -and $rows.Count -lt 500) {
      $cells = New-Object System.Collections.ArrayList
      foreach ($f in $rs.Fields) {
        if ($f.IsComplex) {
          $vals = @(); $c = $f.Value
          while (-not $c.EOF) { $vals += [string]$c.Fields.Item('Value').Value; $c.MoveNext() }
          [void]$cells.Add($vals)
        } elseif ($f.Value -is [DBNull] -or $null -eq $f.Value) { [void]$cells.Add($null) }
        else { [void]$cells.Add([string]$f.Value) }
      }
      [void]$rows.Add($cells)
      $rs.MoveNext()
    }
    $a.rows = $rows
    $rs.Close()
  }
  $answers += $a
}
$db.Close()
[IO.File]::WriteAllText($Out, (ConvertTo-Json @($answers) -Depth 6), (New-Object Text.UTF8Encoding $false))
'ok'
