# Opens an .accdb in a hidden Microsoft Access this script starts, opens each form (hidden) and each report (print preview, hidden) and prints what they hold as JSON
# (tests of the .accdb export, forms / reports / macros / modules).
#   powershell -NoProfile -NonInteractive -File verify-accdb-documents.ps1 -Path <file.accdb>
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
function Hide { $app.Visible = $false; try { $app.UserControl = $false } catch {}; [void][Win.U]::ShowWindow([IntPtr]$app.hWndAccessApp(), 0) }
function Pv($o, [string]$n) { try { $v = $o.Properties.Item($n).Value; if ($null -eq $v) { '' } else { "$v" } } catch { '' } }
function Describe-Controls($obj) {
  $list = @()
  foreach ($c in $obj.Controls) {
    $e = [ordered]@{ name = $c.Name; type = [int]$c.ControlType }
    foreach ($pn in 'ControlSource', 'SourceObject', 'LinkMasterFields', 'LinkChildFields', 'RowSource', 'RowSourceType', 'Caption', 'Format', 'OnClick', 'OnDblClick', 'Left', 'Top', 'Width', 'Height', 'FontName', 'FontSize', 'ForeColor', 'BackColor', 'Locked', 'Visible') {
      $v = Pv $c $pn; if ($v -ne '') { $e[$pn] = $v }
    }
    try { $fc = $c.FormatConditions.Count; if ($fc -gt 0) { $r = @(); for ($i = 0; $i -lt $fc; $i++) { $f = $c.FormatConditions.Item($i); $r += [ordered]@{ type = [int]$f.Type; op = [int]$f.Operator; e1 = [string]$f.Expression1; fore = [int]$f.ForeColor; bold = [bool]$f.FontBold } }; $e.conditions = $r } } catch {}
    $list += $e
  }
  $list
}
try {
  $mine = $false
  for ($i = 0; $i -lt 30 -and -not $mine; $i++) {
    $app = New-Object -ComObject Access.Application
    [uint32]$p = 0; [void][Win.U]::GetWindowThreadProcessId([IntPtr]$app.hWndAccessApp(), [ref]$p)
    if ($p -eq $started.Id) { $mine = $true } else { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app); $app = $null; Start-Sleep -Milliseconds 700 }
  }
  if (-not $mine) { throw 'not our Access' }
  Hide
  $app.AutomationSecurity = 3
  $app.OpenCurrentDatabase((Resolve-Path -LiteralPath $Path).ProviderPath)
  Hide
  $forms = @(); $reports = @(); $macros = @(); $modules = @()
  foreach ($f in @($app.CurrentProject.AllForms | ForEach-Object { $_.Name })) {
    $o = [ordered]@{ name = $f }
    try {
      $app.DoCmd.OpenForm($f, 0, '', '', 0, 1); Hide
      $fm = $app.Forms.Item($f)
      $o.recordSource = [string]$fm.RecordSource; $o.caption = [string]$fm.Caption; $o.defaultView = [int]$fm.DefaultView; $o.hasModule = [bool]$fm.HasModule
      $o.onLoad = [string]$fm.OnLoad
      try { $rs = $fm.Recordset; if (-not $rs.EOF) { [void]$rs.MoveLast }; $o.records = [int]$rs.RecordCount } catch {}
      try { $o.moduleLines = [int]$fm.Module.CountOfLines } catch {}
      $o.controls = @(Describe-Controls $fm)
      $subs = @(); foreach ($c in $fm.Controls) { if ($c.ControlType -eq 112) { try { $subs += [ordered]@{ name = $c.Name; form = [string]$c.Form.Name; records = $(try { $rs = $c.Form.Recordset; if (-not $rs.EOF) { [void]$rs.MoveLast }; [int]$rs.RecordCount } catch { -1 }) } } catch { $subs += [ordered]@{ name = $c.Name; error = $_.Exception.Message } } } }
      $o.subforms = $subs
      $app.DoCmd.Close(2, $f, 0); Hide
    } catch { $o.error = $_.Exception.Message; try { $app.DoCmd.Close(2, $f, 0) } catch {} }
    $forms += $o
  }
  foreach ($r in @($app.CurrentProject.AllReports | ForEach-Object { $_.Name })) {
    $o = [ordered]@{ name = $r }
    try {
      $app.DoCmd.OpenReport($r, 2, '', '', 1); Hide
      $rp = $app.Reports.Item($r)
      $o.recordSource = [string]$rp.RecordSource; $o.hasModule = [bool]$rp.HasModule
      try { $o.groupLevel0 = [string]$rp.GroupLevel(0).ControlSource } catch {}
      $g = @(); for ($i = 0; $i -lt 4; $i++) { try { $gl = $rp.GroupLevel($i); $g += [ordered]@{ expr = [string]$gl.ControlSource; header = [bool]$gl.GroupHeader; footer = [bool]$gl.GroupFooter; desc = [bool]$gl.SortOrder } } catch { break } }; $o.groups = $g
      $o.controls = @(Describe-Controls $rp)
      $app.DoCmd.Close(3, $r, 0); Hide
    } catch { $o.error = $_.Exception.Message; try { $app.DoCmd.Close(3, $r, 0) } catch {} }
    $reports += $o
  }
  foreach ($m in @($app.CurrentProject.AllMacros | ForEach-Object { $_.Name })) { $macros += $m }
  foreach ($m in @($app.CurrentProject.AllModules | ForEach-Object { $_.Name })) { $modules += $m }
  $dbp = [ordered]@{}; foreach ($pn in 'StartupForm', 'AppTitle') { try { $dbp[$pn] = "$($app.CurrentDb().Properties.Item($pn).Value)" } catch {} }
  Write-Output (ConvertTo-Json ([ordered]@{ forms = $forms; reports = $reports; macros = $macros; modules = $modules; properties = $dbp }) -Depth 8 -Compress)
} finally {
  try { $app.CloseCurrentDatabase() } catch {}
  try { $app.Quit(2) } catch {}
  $app = $null
  try { if (-not $started.WaitForExit(15000)) { $started.Kill() } } catch {}
}
