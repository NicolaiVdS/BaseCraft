# Builds an Access .accdb from a BaseCraft export folder (plan.json + data\ + attachments\), with Microsoft Access driven hidden.
#   powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File Build-Accdb.ps1 -Folder <export folder> -Out <file.accdb>
#   stdin (only with -Stdin): one line, JSON {"<credential key>": "<password>"} for the server links. Without -Stdin and when
#         the console is interactive, the password of each server link is asked (hidden typing). A link without a password
#         is not created (Access would wait on a login window it cannot show); its line is in the report.
#   stdout: "started <pid>" (the Access this script started, ended on exit), "pid <pid>" once verified as its own,
#           "step <done> <total>" after each step, "done" last.
#   exit  : 0 success, 2 Access not installed, 1 anything else. stderr: one line, the reason (no path, no password).
#   Writes <Folder>\build-report.json: the lines the build adds to the export report (what Access refused).
# Access is always driven hidden (Visible = false, never UserControl) and never left running: only an instance this script
# started is used (same rules as access-export.ps1), and it is quit, then ended by id if it lingers.
param([string]$Folder, [string]$Out, [switch]$Stdin)
$ErrorActionPreference = 'Stop'
try { [Console]::InputEncoding = New-Object Text.UTF8Encoding($false) } catch {}
function Fail([int]$code, [string]$msg) { [Console]::Error.WriteLine($msg); exit $code }
if (-not [Microsoft.Win32.Registry]::ClassesRoot.OpenSubKey('Access.Application')) { Fail 2 'Access is not installed' }

$secrets = @{}
if ($Stdin) {
  $ms = New-Object IO.MemoryStream; $in = [Console]::OpenStandardInput(); $buf = New-Object byte[] 4096
  while (($n = $in.Read($buf, 0, 4096)) -gt 0) { $ms.Write($buf, 0, $n); if ($buf[$n - 1] -eq 10) { break } }   # the one line, as UTF-8 bytes
  $line = [Text.Encoding]::UTF8.GetString($ms.ToArray()).Trim()
  if ($line) { $o = $line | ConvertFrom-Json; foreach ($p in $o.PSObject.Properties) { $secrets[$p.Name] = [string]$p.Value } }
}
$utf8 = New-Object Text.UTF8Encoding($false)
$inv = [Globalization.CultureInfo]::InvariantCulture
$sep = (Get-Culture).NumberFormat.NumberDecimalSeparator
$rep = New-Object Collections.Generic.List[object]
function Rep([string]$code, [string]$object, [string]$part, [string]$reason, $n) {
  $o = [ordered]@{ code = $code }
  if ($object) { $o.object = $object }; if ($part) { $o.part = $part }; if ($reason) { $o.reason = $reason }; if ($null -ne $n) { $o.n = [int]$n }
  $rep.Add($o)
}
function Tr([string]$m) { if ($env:BCX_TRACE) { Write-Output "trace $m" } }   # BCX_TRACE=1: where a run got to
function Br([string]$n) { '[' + $n.Replace(']', ']]') + ']' }

Add-Type -Namespace Win -Name U -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int cmd);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] public static extern System.IntPtr FindWindowEx(System.IntPtr parent, System.IntPtr after, string cls, System.IntPtr title);
'@
# Access never shows: hidden at once and after every open, the window hidden at the OS level too, no alert, and a check before each heavy step.
function Hide-Access {
  try { $app.Visible = $false } catch {}
  try { $app.UserControl = $false } catch {}
  try { [void][Win.U]::ShowWindow([IntPtr]$app.hWndAccessApp(), 0) } catch {}
}
function Assert-Hidden { Hide-Access; if ($app.Visible) { throw 'Access is visible' } }
function Get-AccessPid($a) { [uint32]$x = 0; [void][Win.U]::GetWindowThreadProcessId([IntPtr]$a.hWndAccessApp(), [ref]$x); $x }
# A DAO property: set it, or create it first.
function Set-Prop($obj, [string]$name, [int]$type, $value) {
  try { $obj.Properties.Item($name).Value = $value } catch { [void]$obj.Properties.Append($obj.CreateProperty($name, $type, $value)) }
}
function Dao-Type([string]$t) { switch ($t) { 'long' { 4 } 'text' { 10 } 'memo' { 12 } 'byte' { 2 } 'integer' { 3 } 'single' { 6 } 'double' { 7 } 'currency' { 5 } 'date' { 8 } 'yesNo' { 1 } 'decimal' { 20 } default { 4 } } }

$app = $null; $folderFull = $null; $owned = $false; $accessPid = 0; $started = $null; $code = 1; $reason = 'export failed'; $db = $null; $tmpDirs = @()
try {
  if (-not $Folder -or -not $Out) { throw 'missing argument' }
  $plan = [IO.File]::ReadAllText((Join-Path $Folder 'plan.json'), $utf8) | ConvertFrom-Json
  $outFull = [IO.Path]::GetFullPath($Out)
  $dataDir = (Resolve-Path -LiteralPath (Join-Path $Folder 'data') -ErrorAction SilentlyContinue).ProviderPath
  $folderFull = (Resolve-Path -LiteralPath $Folder).ProviderPath
  $tables = @($plan.tables); $relations = @($plan.relations); $links = @($plan.links); $queries = @($plan.queries); $props = @($plan.properties)
  $modules = @($plan.modules); $macros = @($plan.macros); $dataMacros = @($plan.dataMacros); $forms = @($plan.forms); $reports = @($plan.reports)
  $total = 2 * $tables.Count + $relations.Count + $links.Count + $queries.Count + $modules.Count + $macros.Count + $dataMacros.Count + $forms.Count + $reports.Count + 4
  $done = 0
  function Step { $script:done++; Write-Output "step $($script:done) $total" }
  Write-Output "step 0 $total"

  # ---- 1. Access, hidden, and the file ----
  $gate = New-Object Threading.Mutex($false, 'Local\BaseCraft.AccessExport.Start')
  try { [void]$gate.WaitOne(60000) } catch {}
  try {
    $before = @(Get-Process MSACCESS -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
    try {
      $clsid = [string](Get-ItemProperty 'Registry::HKEY_CLASSES_ROOT\Access.Application\CLSID').'(default)'
      $exe = [string](Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\CLSID\$clsid\LocalServer32").'(default)' -replace '(?i)^\s*"?(.*?\.exe).*$', '$1'
      $si = New-Object Diagnostics.ProcessStartInfo($exe, '-Embedding')
      $si.UseShellExecute = $false
      $si.WindowStyle = 'Hidden'
      $started = [Diagnostics.Process]::Start($si)
      Write-Output "started $($started.Id)"
      $ready = $false
      for ($w = [Diagnostics.Stopwatch]::StartNew(); -not $ready -and $w.ElapsedMilliseconds -lt 10000 -and -not $started.HasExited; ) {
        Start-Sleep -Milliseconds 50
        for ($h = [IntPtr]::Zero; ($h = [Win.U]::FindWindowEx([IntPtr]::Zero, $h, 'OleDdeWndClass', [IntPtr]::Zero)) -ne [IntPtr]::Zero; ) {
          [uint32]$wp = 0; [void][Win.U]::GetWindowThreadProcessId($h, [ref]$wp)
          if ($wp -eq $started.Id) { $ready = $true; break }
        }
      }
    } catch { }
    try { $app = New-Object -ComObject Access.Application } catch { $code = 2; $reason = 'Access is not installed'; throw }
    $p = Get-AccessPid $app
    if ($started -and $p -ne $started.Id) {
      $other = New-Object -ComObject Access.Application
      $q = Get-AccessPid $other
      if ($q -eq $started.Id -or $before -contains [int]$p) { $drop = $app; $app = $other; $p = $q } else { $drop = $other }
      [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($drop); $drop = $null; $other = $null
    }
  } finally { try { $gate.ReleaseMutex() } catch {}; $gate.Dispose() }
  $current = ''; try { $current = [string]$app.CurrentProject.FullName } catch {}
  if ($p -le 0 -or $before -contains [int]$p -or $current) { throw 'refused to use an Access instance that was already running' }
  $owned = $true; $accessPid = $p
  Hide-Access
  $app.AutomationSecurity = 3
  try { $app.DoCmd.SetWarnings($false) } catch {}
  Write-Output "pid $accessPid"
  if (Test-Path -LiteralPath $outFull) { throw 'the output file already exists' }   # the caller builds into a new file and moves it over the target only on success
  $app.NewCurrentDatabase($outFull)
  Hide-Access
  $db = $app.CurrentDb()
  Step

  # ---- the tables' skeleton: the open database's own ADO connection (ANSI-92 DDL: DECIMAL needs it, DAO cannot make one) ----
  # The file is made by Access and stays open: a file opened again would be in sandbox mode, which refuses the text driver.
  $cn = $app.CurrentProject.Connection
  $late = @{}   # table -> fields DAO adds after the skeleton (attachment, hyperlink): they come after the others
  foreach ($t in $tables) {
    $cols = New-Object Collections.Generic.List[string]
    $lf = New-Object Collections.Generic.List[object]
    foreach ($f in @($t.fields)) {
      if ($f.type -eq 'attachment' -or $f.hyperlink -or $f.calculated) { if (-not $f.calculated) { $lf.Add($f) }; continue }
      $ty = switch ($f.type) {
        'counter' { 'COUNTER' } 'text' { "TEXT($([int]$f.size))" } 'memo' { 'MEMO' } 'byte' { 'BYTE' } 'integer' { 'SHORT' } 'long' { 'LONG' }
        'single' { 'SINGLE' } 'double' { 'DOUBLE' } 'decimal' { "DECIMAL($([int]$f.precision),$([int]$f.scale))" } 'currency' { 'CURRENCY' }
        'date' { 'DATETIME' } 'yesNo' { 'YESNO' } default { 'MEMO' }
      }
      $cols.Add("$(Br $f.name) $ty$(if ($f.required -and $f.type -ne 'counter') { ' NOT NULL' })")
    }
    if (@($t.primaryKey).Count -gt 0) { $cols.Add("CONSTRAINT [PrimaryKey] PRIMARY KEY ($((@($t.primaryKey) | ForEach-Object { Br $_ }) -join ', '))") }
    $late[$t.name] = $lf
    try { [void]$cn.Execute("CREATE TABLE $(Br $t.name) ($($cols -join ', '))") }
    catch { Tr ("error: " + $_.Exception.Message); Rep 'tableNotExported' $t.name '' 'refused' $null; $t | Add-Member -NotePropertyName skip -NotePropertyValue $true -Force }
  }
  $cn = $null
  $db.TableDefs.Refresh()
  Step


  # ---- 3. per table: late fields, text properties, data, calculated fields, properties, indexes, attachments ----
  $schemaDir = Join-Path $folderFull ('_tmp-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory $schemaDir | Out-Null; $tmpDirs += $schemaDir
  Remove-Item -LiteralPath (Join-Path $dataDir 'schema.ini') -ErrorAction SilentlyContinue
  $keysToFix = @{}
  foreach ($t in $tables) {
    if ($t.skip) { Step; continue }
    $tn = $t.name
    $td = $db.TableDefs.Item($tn)
    Assert-Hidden
    Tr "table $tn late"
    # attachment and hyperlink fields
    foreach ($f in $late[$tn]) {
      try {
        if ($f.type -eq 'attachment') { $nf = $td.CreateField($f.name, 101) }
        else { $nf = $td.CreateField($f.name, 12); $nf.Attributes = 32768 }
        $td.Fields.Append($nf)
      } catch { Tr ("error: " + $_.Exception.Message); Rep 'fieldApproximated' $tn $f.name 'format' $null }
    }
    Tr "table $tn zls"
    # properties that must exist before the rows (a zero-length string is stored back after the load)
    foreach ($f in @($t.fields)) {
      if ($f.calculated -or $f.type -eq 'attachment') { continue }
      try {
        $fld = $td.Fields.Item($f.name)
        if ($f.type -eq 'text' -or $f.type -eq 'memo') { $fld.AllowZeroLength = [bool]$f.allowZeroLength }
        if ($f.richText) { Set-Prop $fld 'TextFormat' 4 1 }
      } catch { Tr ("error: " + $_.Exception.Message); Rep 'propertyNotCarried' $tn $f.name 'refused' $null }
    }
    Tr "table $tn data"
    # data: CSV + schema.ini through Access's text driver
    if ($t.dataFile -and [int]$t.rows -gt 0) {
      $csvName = [string]$t.dataFile
      $csvPath = Join-Path $dataDir $csvName
      $dirForDb = $dataDir
      if ($dataDir -match '[;\[\]]') {   # the text driver's connection string cannot hold these in a folder name
        $dirForDb = Join-Path $schemaDir ('d' + $done); New-Item -ItemType Directory $dirForDb | Out-Null
        Copy-Item -LiteralPath $csvPath -Destination (Join-Path $dirForDb $csvName)
      }
      $sec = New-Object Text.StringBuilder
      [void]$sec.AppendLine("[$csvName]"); [void]$sec.AppendLine('Format=Delimited(;)'); [void]$sec.AppendLine('ColNameHeader=False')
      [void]$sec.AppendLine('CharacterSet=65001'); [void]$sec.AppendLine('DecimalSymbol=.'); [void]$sec.AppendLine('DateTimeFormat=yyyy-mm-dd hh:nn:ss')
      $sel = New-Object Collections.Generic.List[string]; $tgt = New-Object Collections.Generic.List[string]
      foreach ($f in @($t.fields)) {
        if ($null -eq $f.csv) { continue }
        $c = [int]$f.csv + 1
        $sty = switch ($f.type) {
          'counter' { 'Long' } 'long' { 'Long' } 'integer' { 'Short' } 'byte' { 'Byte' } 'single' { 'Single' } 'double' { 'Double' } 'currency' { 'Currency' }
          'date' { 'DateTime' } 'yesNo' { 'Bit' } 'decimal' { 'Text Width 40' } 'memo' { 'LongChar' } default { 'Text Width 255' }
        }
        [void]$sec.AppendLine("Col$c=c$c $sty")
        $expr = "[c$c]"
        if ($f.type -eq 'decimal') { $expr = "IIf(IsNull([c$c]),Null,Replace([c$c],""."",""$sep""))" }
        if ($f.calculated) { $keysToFix[$tn + '|' + $f.name] = $c; continue }   # a calculated column is computed by Access
        $sel.Add($expr); $tgt.Add((Br $f.name))
      }
      $iniPath = Join-Path $dirForDb 'schema.ini'
      $prev = ''; if (Test-Path -LiteralPath $iniPath) { $prev = [IO.File]::ReadAllText($iniPath) }
      [IO.File]::WriteAllText($iniPath, $prev + $sec.ToString() + "`r`n", (New-Object Text.UTF8Encoding($false)))
      $src = "[Text;DATABASE=$dirForDb;HDR=NO].[$csvName]"
      Tr "sql INSERT INTO $(Br $tn) ($($tgt -join ', ')) SELECT $($sel -join ', ') FROM $src"
      try { $db.Execute("INSERT INTO $(Br $tn) ($($tgt -join ', ')) SELECT $($sel -join ', ') FROM $src", 128) }
      catch { Tr ("error: " + $_.Exception.Message); Rep 'tableNotExported' $tn '' 'refused' $null }
      foreach ($em in @($t.emptyMarks)) {
        try { $db.Execute("UPDATE $(Br $tn) SET $(Br $em.field) = '' WHERE $(Br $em.field) = '$(([string]$em.mark).Replace("'", "''"))'") } catch { Tr ("error: " + $_.Exception.Message); Rep 'valuesLost' $tn $em.field 'emptyString' $null }
      }
    }
    Tr "table $tn calc"
    # calculated fields (after the rows: Access computes them)
    $calcDone = New-Object Collections.Generic.List[string]
    foreach ($f in @($t.fields)) {
      if (-not $f.calculated) { continue }
      try {
        $dt = Dao-Type $f.type
        $nf = if ($f.type -eq 'text') { $td.CreateField($f.name, $dt, [int]$f.size) } else { $td.CreateField($f.name, $dt) }
        $nf.Expression = [string]$f.calculated
        $td.Fields.Append($nf)
        $calcDone.Add($f.name)
      } catch {
        # Access refused the expression: a plain column with the stored values (filled from the CSV by the table's key)
        Rep 'fieldApproximated' $tn $f.name 'calculatedRefused' $null
        try {
          $nf = if ($f.type -eq 'text') { $td.CreateField($f.name, (Dao-Type $f.type), [int]$f.size) } else { $td.CreateField($f.name, (Dao-Type $f.type)) }
          $td.Fields.Append($nf)
          $c = $keysToFix[$tn + '|' + $f.name]; $k = $t.keyField
          if ($c -and $k -and $t.dataFile) {
            $kc = ([int](@($t.fields) | Where-Object { $_.name -eq $k } | Select-Object -First 1).csv) + 1
            $dirForDb = $dataDir
            if ($dataDir -match '[;\[\]]') { $dirForDb = Join-Path $schemaDir ('d' + $done) }
            $conv = if ($f.type -eq 'decimal') { "IIf(IsNull(s.[c$c]),Null,Replace(s.[c$c],""."",""$sep""))" } else { "s.[c$c]" }
            $db.Execute("UPDATE $(Br $tn) AS t INNER JOIN [Text;DATABASE=$dirForDb;HDR=NO].[$([string]$t.dataFile)] AS s ON t.$(Br $k) = s.[c$kc] SET t.$(Br $f.name) = $conv")
          }
        } catch { Tr ("error: " + $_.Exception.Message); Rep 'propertyNotCarried' $tn $f.name 'refused' $null }
      }
    }
    $td = $db.TableDefs.Item($tn)
    Tr "table $tn props"
    # field and table properties (after the rows, so a rule never stops the load)
    foreach ($f in @($t.fields)) {
      $fld = $null; try { $fld = $td.Fields.Item($f.name) } catch { continue }
      $setp = {
        param($n, $ty, $v, $direct)
        try { if ($direct) { $fld.$n = $v } else { Set-Prop $fld $n $ty $v } } catch { Tr ("error: " + $_.Exception.Message); Rep 'propertyNotCarried' $tn $f.name 'refused' $null }
      }
      if ($f.description) { & $setp 'Description' 10 ([string]$f.description) $false }
      if ($f.caption) { & $setp 'Caption' 10 ([string]$f.caption) $false }
      if ($f.format) { & $setp 'Format' 10 ([string]$f.format) $false }
      if ($f.inputMask) { & $setp 'InputMask' 10 ([string]$f.inputMask) $false }
      if ($null -ne $f.decimalPlaces) { & $setp 'DecimalPlaces' 2 ([byte]$f.decimalPlaces) $false }
      if ($null -ne $f.columnWidth) { & $setp 'ColumnWidth' 3 ([int]$f.columnWidth) $false }
      if ($f.defaultValue) { & $setp 'DefaultValue' 10 ([string]$f.defaultValue) $true }
      if ($f.validationRule) { & $setp 'ValidationRule' 10 ([string]$f.validationRule) $true }
      if ($f.validationText) { & $setp 'ValidationText' 10 ([string]$f.validationText) $true }
      if ($f.lookup) {
        $l = $f.lookup
        $cw = ([string]$l.columnWidths).Replace('.', $sep); $lw = ([string]$l.listWidth).Replace('.', $sep)
        try {
          Set-Prop $fld 'DisplayControl' 3 $(if ($l.control -eq 'list') { 110 } else { 111 })
          Set-Prop $fld 'RowSourceType' 10 ([string]$l.sourceType); Set-Prop $fld 'RowSource' 10 ([string]$l.source)
          Set-Prop $fld 'BoundColumn' 3 ([int]$l.boundColumn); Set-Prop $fld 'ColumnCount' 3 ([int]$l.columnCount)
          Set-Prop $fld 'ColumnHeads' 1 ([bool]$l.columnHeads); if ($cw) { Set-Prop $fld 'ColumnWidths' 10 $cw }
          if ($l.control -ne 'list') {
            Set-Prop $fld 'ListRows' 3 ([int]$l.listRows); Set-Prop $fld 'ListWidth' 10 $lw; Set-Prop $fld 'LimitToList' 1 ([bool]$l.limitToList)
            Set-Prop $fld 'AllowValueListEdits' 1 ([bool]$l.allowValueListEdits)
          }
        } catch { Tr ("error: " + $_.Exception.Message); Rep 'propertyNotCarried' $tn $f.name 'refused' $null }
      }
    }
    if ($t.description) { try { Set-Prop $td 'Description' 10 ([string]$t.description) } catch { Tr ("error: " + $_.Exception.Message); Rep 'propertyNotCarried' $tn '' 'refused' $null } }
    if ($t.validationRule) { try { $td.ValidationRule = [string]$t.validationRule; if ($t.validationText) { $td.ValidationText = [string]$t.validationText } } catch { Tr ("error: " + $_.Exception.Message); Rep 'propertyNotCarried' $tn '' 'refused' $null } }
    Tr "table $tn indexes"
    # indexes
    foreach ($ix in @($t.indexes)) {
      try {
        $cols = (@($ix.fields) | ForEach-Object { (Br $_.name) + $(if ($_.desc) { ' DESC' } else { '' }) }) -join ', '
        $db.Execute("CREATE $(if ($ix.unique) { 'UNIQUE ' })INDEX $(Br $ix.name) ON $(Br $tn) ($cols)")
      } catch { Tr ("error: " + $_.Exception.Message); Rep 'indexNotCarried' $tn $ix.name '' $null }
    }
    Tr "table $tn attachments"
    # attachments: a file at a time through the field's child recordset
    foreach ($a in @($t.attachments)) {
      try {
        $kv = if ($a.key -is [string]) { "'" + ([string]$a.key).Replace("'", "''") + "'" } else { [string]$a.key }
        $rs = $db.OpenRecordset("SELECT $(Br $a.field) FROM $(Br $tn) WHERE $(Br $t.keyField) = $kv")
        if (-not $rs.EOF) {
          $rs.Edit()
          $child = $rs.Fields.Item($a.field).Value
          foreach ($file in @($a.files)) {
            try {
              $child.AddNew()
              $child.Fields.Item('FileName').Value = [string]$file.name
              $child.Fields.Item('FileData').LoadFromFile((Join-Path $folderFull ([string]$file.file).Replace('/', '\')))
              $child.Update()
            } catch { try { $child.CancelUpdate() } catch {}; Rep 'valuesLost' $tn $a.field 'attachmentKey' 1 }
          }
          $child.Close(); $rs.Update()
        }
        $rs.Close()
      } catch { Tr ("error: " + $_.Exception.Message); Rep 'valuesLost' $tn $a.field 'attachmentKey' @($a.files).Count }
    }
    Tr "table $tn order"
    # the column order: fields added after the skeleton come back to their place
    if ($late[$tn].Count -gt 0 -or $calcDone.Count -gt 0) {
      $i = 0
      foreach ($f in @($t.fields)) { try { $td.Fields.Item($f.name).OrdinalPosition = $i; $i++ } catch { Tr ("error: " + $_.Exception.Message) } }
    }
    Step
  }

  # ---- 4. relationships ----
  Assert-Hidden
  foreach ($r in $relations) {
    try {
      $attr = 0
      if (-not $r.enforce) { $attr = $attr -bor 2 } else { if ($r.cascadeUpdate) { $attr = $attr -bor 256 }; if ($r.cascadeDelete) { $attr = $attr -bor 4096 } }
      if ($r.joinType -eq 2) { $attr = $attr -bor 16777216 } elseif ($r.joinType -eq 3) { $attr = $attr -bor 33554432 }
      $rel = $db.CreateRelation($r.name, $r.parent, $r.child, $attr)
      $pf = @($r.parentFields); $cf = @($r.childFields)
      for ($i = 0; $i -lt $pf.Count; $i++) { $f = $rel.CreateField($pf[$i]); $f.ForeignName = $cf[$i]; $rel.Fields.Append($f) }
      $db.Relations.Append($rel)
      Rep 'relationExported' $r.name '' '' $null
    } catch { Tr ("error: " + $_.Exception.Message); Rep 'relationNotExported' $r.name '' 'refused' $null }
    Step
  }

  # ---- 5. linked tables ----
  Assert-Hidden
  $drivers = @(); foreach ($hive in 'HKLM:\SOFTWARE\ODBC\ODBCINST.INI\ODBC Drivers', 'HKLM:\SOFTWARE\WOW6432Node\ODBC\ODBCINST.INI\ODBC Drivers') {
    try { $drivers += (Get-Item $hive).Property } catch {} }
  function Bq([string]$v) { '{' + $v.Replace('}', '}}') + '}' }   # an ODBC value in braces: a ';' or '=' in it cannot end it
function Connect-String($c, [string]$pwd) {
    $drv = $null; foreach ($d in @($c.drivers)) { if ($drivers -contains $d) { $drv = $d; break } }
    if ($c.kind -eq 'odbc') { $s = 'ODBC;' + ([string]$c.connection).Trim().TrimEnd(';') + ';'; if ($c.user) { $s += "UID=$(Bq $c.user);" }; if ($pwd) { $s += "PWD=$(Bq $pwd);" }; return $s }
    if (-not $drv) { return $null }
    if ($c.kind -eq 'postgresql') {
      $ssl = switch ($c.tls) { 'disable' { 'disable' } 'require' { 'require' } default { 'verify-full' } }
      $s = "ODBC;Driver={$drv};Server=$(Bq $c.server);Port=$($c.port);Database=$(Bq $c.database);UID=$(Bq $c.user);sslmode=$ssl;"
    } else {
      $srv = [string]$c.server; if ($c.port) { $srv += ",$($c.port)" }
      $s = "ODBC;Driver={$drv};Server=$(Bq $srv);Database=$(Bq $c.database);UID=$(Bq $c.user);"
      if ($c.tls -eq 'disable') { $s += 'Encrypt=no;' } elseif ($c.tls -eq 'require') { $s += 'Encrypt=yes;TrustServerCertificate=yes;' } else { $s += 'Encrypt=yes;' }
    }
    if ($pwd) { $s += "PWD=$(Bq $pwd);" }
    $s
  }
  foreach ($l in $links) {
    try {
      $td = $db.CreateTableDef($l.name)
      $strip = $null
      if ($l.kind -eq 'server') {
        $pwd = $secrets[[string]$l.connection.credential]
        if (-not $pwd -and -not [Console]::IsInputRedirected) { $pwd = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host -AsSecureString "Password of $($l.name)"))) }
        $full = Connect-String $l.connection $pwd
        if (-not $full) { Rep 'linkNotExported' $l.name '' 'unreadable' $null; Step; continue }
        $strip = Connect-String $l.connection ''
        # a quick connect, in another runspace and for 8 s at most: Access would wait on a login window it never shows
        $ps = [powershell]::Create(); [void]$ps.AddScript({ param($cs) $o = New-Object Data.Odbc.OdbcConnection($cs); try { $o.Open(); 'ok' } finally { $o.Dispose() } }).AddArgument($full.Substring(5))
        $ar = $ps.BeginInvoke(); $good = $false
        if ($ar.AsyncWaitHandle.WaitOne(8000)) { try { $good = (@($ps.EndInvoke($ar)) -contains 'ok') } catch { $good = $false } } else { try { $ps.Stop() } catch {} }
        if (-not $good) { Rep 'linkNotExported' $l.name '' 'credentialsRefused' $null; Step; continue }
        $td.Connect = $full
        $td.SourceTableName = $(if ($l.schema) { "$($l.schema).$($l.remote)" } else { [string]$l.remote })
      } elseif ($l.kind -eq 'excel') {
        $td.Connect = "Excel 12.0 Xml;HDR=$(if ($l.hasHeader) { 'YES' } else { 'NO' });IMEX=2;DATABASE=$($l.path)"
        $td.SourceTableName = [string]$l.sheet
      } elseif ($l.kind -eq 'text') {
        $td.Connect = "Text;DATABASE=$([IO.Path]::GetDirectoryName([string]$l.path));HDR=$(if ($l.hasHeader) { 'YES' } else { 'NO' });IMEX=2"
        $td.SourceTableName = ([IO.Path]::GetFileName([string]$l.path)).Replace('.', '#')
      } else {
        $td.Connect = ";DATABASE=$($l.path)"
        $td.SourceTableName = [string]$l.remote
      }
      $db.TableDefs.Append($td)
      if ($strip) {   # the password never stays in the file
        $db.TableDefs.Item($l.name).Connect = $strip
        $db.TableDefs.Item($l.name).Connect = $strip
        if (([string]$db.TableDefs.Item($l.name).Connect) -match '(?i)PWD=') { $db.TableDefs.Delete($l.name); throw 'a password stayed in the link' }
      }
      $keys = @($l.key); if ($keys.Count -gt 0 -and $keys[0]) {
        try { $db.Execute("CREATE UNIQUE INDEX [PrimaryKey] ON $(Br $l.name) ($((@($keys) | ForEach-Object { Br $_ }) -join ', '))") } catch {}
      }
      Rep 'linkExported' $l.name '' '' $null
    } catch { Tr ("error: " + $_.Exception.Message); Rep 'linkNotExported' $l.name '' 'refused' $null }
    Step
  }

  # ---- 6. queries ----
  Assert-Hidden
  foreach ($q in $queries) {
    try {
      if ($q.passThrough) {
        $cs = Connect-String $q.passThrough.link ''
        if (-not $cs) { throw 'no driver' }
        $qd = $db.CreateQueryDef($q.name)
        $qd.Connect = $cs; $qd.SQL = [string]$q.sql; $qd.ReturnsRecords = [bool]$q.passThrough.returnsRecords
      } else {
        [void]$db.CreateQueryDef($q.name, [string]$q.sql)
      }
    } catch { Tr ("error: " + $_.Exception.Message); Rep 'queryNotExported' $q.name '' 'refused' $null }
    Step
  }

  # ---- 6b. modules, macros, forms, reports (Application.LoadFromText: acForm 2, acReport 3, acMacro 4, acModule 5), a subform before its holder ----
  Assert-Hidden
  $loadedForms = @{}
  $B = [string][char]92
  foreach ($set in @(@(5, 'moduleExported', 'moduleNotExported', $modules), @(4, 'macroExported', 'macroNotExported', $macros), @(2, 'formExported', 'formNotExported', $forms), @(3, 'reportExported', 'reportNotExported', $reports))) {
    foreach ($d in @($set[3])) {
      try {
        $file = (Resolve-Path -LiteralPath (Join-Path $folderFull ([string]$d.file).Replace('/', $B))).ProviderPath
        try { $app.LoadFromText([int]$set[0], [string]$d.name, $file) }
        catch {
          # the code-behind is what Access may refuse (VBA project access not trusted): the object without its code, and a line
          if (-not $d.fileNoCode) { throw }
          Tr ("error: " + $d.name + " with its code: " + $_.Exception.Message)
          $app.LoadFromText([int]$set[0], [string]$d.name, (Resolve-Path -LiteralPath (Join-Path $folderFull ([string]$d.fileNoCode).Replace('/', $B))).ProviderPath)
          Rep 'codeNotLoaded' $d.name '' 'trust' $null
        }
        Hide-Access
        if ($set[0] -eq 2) { $loadedForms[[string]$d.name] = $true }
      } catch {
        Hide-Access
        Tr ("error: " + $d.name + ": " + $_.Exception.Message)
        Rep $set[2] $d.name '' 'refused' $null
      }
      Step
    }
  }
  # the data macros of the tables (LoadFromText acTableDataMacro 12, once every table and query exists)
  foreach ($d in $dataMacros) {
    try {
      $file = (Resolve-Path -LiteralPath (Join-Path $folderFull ([string]$d.file).Replace('/', $B))).ProviderPath
      $app.LoadFromText(12, [string]$d.name, $file)
      Hide-Access
    } catch {
      Hide-Access
      Tr ("error: data macros of " + $d.name + ": " + $_.Exception.Message)
      Rep 'dataMacrosNotExported' $d.name '' 'refused' $null
    }
    Step
  }
  # conditional formats: the object model, in design view (hidden)
  foreach ($set in @(@(2, $forms), @(3, $reports))) {
    foreach ($d in @($set[1])) {
      if (-not $d.conditions) { continue }
      $isForm = ($set[0] -eq 2)
      if ($isForm -and -not $loadedForms[[string]$d.name]) { continue }
      $opened = $false
      try {
        if ($isForm) { $app.DoCmd.OpenForm([string]$d.name, 1, '', '', 0, 1) } else { $app.DoCmd.OpenReport([string]$d.name, 1, '', '', 1) }
        Hide-Access
        $opened = $true
        if ($isForm) { $obj = $app.Forms.Item([string]$d.name) } else { $obj = $app.Reports.Item([string]$d.name) }
        foreach ($c in @($d.conditions)) {
          try {
            $fc = $obj.Controls.Item([string]$c.control).FormatConditions
            if ($fc.Count -gt 0) { $fc.Delete() }
            foreach ($r in @($c.rules)) {
              $ops = @{ between = 0; notBetween = 1; equal = 2; notEqual = 3; greater = 4; less = 5; greaterEqual = 6; lessEqual = 7 }
              $f = if ($r.op -eq 'expression') { $fc.Add(1, 0, [string]$r.a) } elseif ($r.op -eq 'hasFocus') { $fc.Add(2, 0) } elseif ($r.op -eq 'dataBar') { $fc.Add(3, 0, '0') } elseif ($r.op -eq 'between' -or $r.op -eq 'notBetween') { $fc.Add(0, $ops[[string]$r.op], [string]$r.a, [string]$r.b) } else { $fc.Add(0, $ops[[string]$r.op], [string]$r.a) }
              if ($r.op -eq 'dataBar') {
                $f.ShortestBarLimit = [int]$r.barShort; $f.LongestBarLimit = [int]$r.barLong
                if ($r.barShort -and $r.a) { $f.ShortestBarValue = [string]$r.a }; if ($r.barLong -and $r.b) { $f.LongestBarValue = [string]$r.b }
                $f.ShowBarOnly = [bool]$r.barOnly
              }
              if ($r.disabled) { $f.Enabled = $false }
              if ($null -ne $r.fore) { $f.ForeColor = [int]$r.fore }
              if ($null -ne $r.back) { $f.BackColor = [int]$r.back }
              if ($r.bold) { $f.FontBold = $true }; if ($r.italic) { $f.FontItalic = $true }; if ($r.underline) { $f.FontUnderline = $true }
            }
          } catch { Tr ("error: conditions " + $d.name + "." + $c.control + ": " + $_.Exception.Message); Rep 'conditionsNotCarried' $d.name $c.control '' $null }
        }
      } catch { Tr ("error: conditions " + $d.name + ": " + $_.Exception.Message); Rep 'conditionsNotCarried' $d.name '' '' $null }
      finally {
        if ($opened) { try { $app.DoCmd.Close($set[0], [string]$d.name, 1) } catch { Tr ("error: close " + $_.Exception.Message) } }
        Hide-Access
      }
    }
  }
  Step

  # ---- 7. database properties ----
  foreach ($pr in $props) {
    if ($pr.name -eq 'StartupForm' -and -not $loadedForms[[string]$pr.value]) { Rep 'startupNotCarried' '' 'startupForm' ''; continue }
    try { Set-Prop $db $pr.name $(if ($pr.type -eq 'bool') { 1 } else { 10 }) $(if ($pr.type -eq 'bool') { [bool]$pr.value } else { [string]$pr.value }) } catch { Tr ("error: " + $_.Exception.Message); Rep 'startupNotCarried' '' $pr.name '' $null }
  }
  Step
  $code = 0
} catch {
  if ($code -eq 0) { $code = 1 }
  if ($code -ne 2) { $reason = $reason + " (line $($_.InvocationInfo.ScriptLineNumber)): " + ($_.Exception.Message -replace '[A-Za-z]:[\\/][^"''<>|*?]*', '<path>' -replace '\s+', ' ') }
} finally {
  $db = $null; $td = $null; $rs = $null; $child = $null; $fld = $null; $rel = $null; $qd = $null; $nf = $null
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
  if ($app -and $owned) {
    try { $app.CloseCurrentDatabase() } catch {}
    try { $app.Quit(2) } catch {}
  }
  $app = $null
  if ($accessPid -gt 0) {
    $pr = Get-Process -Id $accessPid -ErrorAction SilentlyContinue
    try { if ($pr -and -not $pr.WaitForExit(15000)) { $pr.Kill(); $pr.WaitForExit(5000) | Out-Null } } catch {}
  } elseif ($started -and -not $started.HasExited) {
    try { $started.Kill() } catch {}   # started by this script, never reached COM
  }
  foreach ($d in $tmpDirs) { Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue }
  try { if ($folderFull) { [IO.File]::WriteAllText((Join-Path $folderFull 'build-report.json'), (ConvertTo-Json -InputObject $rep.ToArray() -Depth 4), $utf8) } } catch {}
}
if ($code -ne 0) { Fail $code $reason }
Write-Output 'done'
exit 0
