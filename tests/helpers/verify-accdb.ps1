# Opens an .accdb in a hidden Microsoft Access this script starts, and prints what it holds as JSON (tests of the .accdb export).
#   powershell -NoProfile -NonInteractive -File verify-accdb.ps1 -Path <file.accdb>
# stdout: "started <pid>" first, then one JSON line. Access is quit and ended by id on exit.
param([string]$Path)
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Win -Name U -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int cmd);
'@
$clsid = [string](Get-ItemProperty 'Registry::HKEY_CLASSES_ROOT\Access.Application\CLSID').'(default)'
$exe = [string](Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\CLSID\$clsid\LocalServer32").'(default)' -replace '(?i)^\s*"?(.*?\.exe).*$', '$1'
$si = New-Object Diagnostics.ProcessStartInfo($exe, '-Embedding'); $si.UseShellExecute = $false; $si.WindowStyle = 'Hidden'
$started = [Diagnostics.Process]::Start($si)
Write-Output "started $($started.Id)"
Start-Sleep -Seconds 3
$app = $null
try {
  # COM hands out the Access that has waited longest, perhaps another test's: ask again until it is ours
  $mine = $false
  for ($i = 0; $i -lt 30 -and -not $mine; $i++) {
    $app = New-Object -ComObject Access.Application
    [uint32]$p = 0; [void][Win.U]::GetWindowThreadProcessId([IntPtr]$app.hWndAccessApp(), [ref]$p)
    if ($p -eq $started.Id) { $mine = $true } else { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app); $app = $null; Start-Sleep -Milliseconds 700 }
  }
  if (-not $mine) { throw 'not our Access' }
  $app.Visible = $false; $app.UserControl = $false; [void][Win.U]::ShowWindow([IntPtr]$app.hWndAccessApp(), 0)
  $app.OpenCurrentDatabase((Resolve-Path -LiteralPath $Path).ProviderPath)
  $app.Visible = $false; [void][Win.U]::ShowWindow([IntPtr]$app.hWndAccessApp(), 0)
  $db = $app.CurrentDb()
  $tables = @()
  foreach ($td in $db.TableDefs) {
    if ($td.Name -like 'MSys*' -or $td.Name -like '~*') { continue }
    if ($td.Connect) { $tables += [ordered]@{ name = $td.Name; connect = [string]$td.Connect; rows = $null; fields = @(); indexes = @(); validationRule = '' }; continue }   # reading a server link's fields would ask for its password
    $fields = @(); foreach ($f in $td.Fields) { $o = [ordered]@{ name = $f.Name; type = [int]$f.Type; size = [int]$f.Size; required = [bool]$f.Required }
      foreach ($pn in 'Expression', 'Caption', 'Description', 'Format', 'InputMask', 'DefaultValue', 'ValidationRule', 'ValidationText', 'RowSource', 'RowSourceType', 'DisplayControl', 'TextFormat', 'DecimalPlaces', 'Precision', 'Scale') { try { $v = $f.Properties.Item($pn).Value; if ($null -ne $v -and "$v" -ne '') { $o[$pn] = "$v" } } catch {} }
      $o.attributes = [int]$f.Attributes; $fields += $o }
    $idx = @(); foreach ($ix in $td.Indexes) { $c = @(); foreach ($x in $ix.Fields) { $c += $x.Name }; $idx += [ordered]@{ name = $ix.Name; primary = [bool]$ix.Primary; unique = [bool]$ix.Unique; fields = $c } }
    $count = $null; if (-not $td.Connect) { $count = [int]($db.OpenRecordset("SELECT COUNT(*) FROM [$($td.Name)]").Fields.Item(0).Value) }
    $tables += [ordered]@{ name = $td.Name; connect = [string]$td.Connect; rows = $count; fields = $fields; indexes = $idx; validationRule = [string]$td.ValidationRule }
  }
  $queries = @()
  foreach ($q in $db.QueryDefs) {
    if ($q.Name -like '~*') { continue }
    $ok = $true; $err = ''; $n = 0
    try { if ($q.Type -eq 0 -and -not $q.Connect) { $n = $q.Fields.Count } } catch { $ok = $false; $err = $_.Exception.Message }
    $queries += [ordered]@{ name = $q.Name; type = [int]$q.Type; ok = $ok; fields = $n; error = $err; sql = [string]$q.SQL; connect = [string]$q.Connect }
  }
  $rels = @(); foreach ($r in $db.Relations) { if ($r.Name -like 'MSys*') { continue }; $f = @(); foreach ($x in $r.Fields) { $f += "$($x.Name)>$($x.ForeignName)" }; $rels += [ordered]@{ name = $r.Name; table = $r.Table; foreignTable = $r.ForeignTable; attributes = [int]$r.Attributes; fields = $f } }
  $calc = @(); try { $rs = $db.OpenRecordset('SELECT Id, [Double] FROM Customers ORDER BY Id'); while (-not $rs.EOF) { $calc += [int]$rs.Fields.Item(1).Value; $rs.MoveNext() } } catch {}
  $att = @(); try { $rs = $db.OpenRecordset('SELECT Photo.FileName, Photo.FileType FROM Customers WHERE Id = 1'); $att = @($rs.Fields.Item(0).Value, $rs.Fields.Item(1).Value) } catch {}
  $dbp = [ordered]@{}; foreach ($pn in 'AppTitle', 'StartupShowDBWindow', 'AllowFullMenus') { try { $dbp[$pn] = "$($db.Properties.Item($pn).Value)" } catch {} }
  Write-Output (ConvertTo-Json ([ordered]@{ tables = $tables; queries = $queries; relations = $rels; properties = $dbp; calc = $calc; attachment = $att }) -Depth 8 -Compress)
} finally {
  try { $app.CloseCurrentDatabase() } catch {}
  try { $app.Quit(2) } catch {}
  $app = $null
  try { if (-not $started.WaitForExit(15000)) { $started.Kill() } } catch {}
}
