# Runs a macro of an .accdb in a hidden Microsoft Access this script starts and prints the TempVars it left as JSON (tests of the .accdb export).
#   powershell -NoProfile -NonInteractive -File run-accdb-macro.ps1 -Path <file.accdb> -Macro <name>
# stdout: "started <pid>" first, then one JSON line {"<name>": <value>}. Access is quit and ended by id on exit.
param([string]$Path, [string]$Macro)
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
try {
  $mine = $false
  for ($i = 0; $i -lt 30 -and -not $mine; $i++) {
    $app = New-Object -ComObject Access.Application
    [uint32]$p = 0; [void][Win.U]::GetWindowThreadProcessId([IntPtr]$app.hWndAccessApp(), [ref]$p)
    if ($p -eq $started.Id) { $mine = $true } else { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app); $app = $null; Start-Sleep -Milliseconds 700 }
  }
  if (-not $mine) { throw 'not our Access' }
  Hide
  $app.OpenCurrentDatabase((Resolve-Path -LiteralPath $Path).ProviderPath)
  Hide
  $app.DoCmd.RunMacro($Macro)
  $vars = [ordered]@{}
  for ($i = 0; $i -lt $app.TempVars.Count; $i++) { $t = $app.TempVars.Item($i); $vars[$t.Name] = "$($t.Value)" }
  Write-Output (ConvertTo-Json $vars -Compress)
} finally {
  try { $app.CloseCurrentDatabase() } catch {}
  try { $app.Quit(2) } catch {}
  $app = $null
  try { if (-not $started.WaitForExit(15000)) { $started.Kill() } } catch {}
}
