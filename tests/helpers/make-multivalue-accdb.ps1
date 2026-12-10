# Makes an .accdb with multivalued fields of every kind (text with a list of values, Long shown through a table, Decimal, GUID, Byte, Integer,
# Single, Double), parents with an AutoNumber key, a text key, a key of two fields and no key, a table already named like a new one, a
# parent name too long for its table, and writes what the engine reads in each (<Path>.json: per table and field, the key and the values of each row).
# The Access database engine alone (DAO): no Access window, no Access process.
param([string]$Path, [string]$Password = '')
$ErrorActionPreference = 'Stop'
if (Test-Path $Path) { Remove-Item $Path -Confirm:$false }
$e = New-Object -ComObject DAO.DBEngine.120
$loc = ';LANGID=0x0409;CP=1252;COUNTRY=0' + $(if ($Password) { ";pwd=$Password" } else { '' })
$db = $e.CreateDatabase($Path, $loc, 128)
function New-Table([string]$name, $fields, [string[]]$key = @()) {
  $t = $db.CreateTableDef($name)
  foreach ($f in $fields) {
    $x = $t.CreateField($f.n, $f.t)
    if ($f.s) { $x.Size = $f.s }
    if ($f.a) { $x.Attributes = $f.a }
    $t.Fields.Append($x)
  }
  if ($key.Count) {
    $ix = $t.CreateIndex('PrimaryKey'); $ix.Primary = $true; $ix.Unique = $true
    foreach ($k in $key) { $ix.Fields.Append($ix.CreateField($k)) }
    $t.Indexes.Append($ix)
  }
  $db.TableDefs.Append($t)
}
function Set-Prop([string]$table, [string]$field, [string]$name, [int]$type, $value) {
  $f = $db.TableDefs.Item($table).Fields.Item($field)
  $p = $f.CreateProperty($name, $type, $value)
  $f.Properties.Append($p)
}
function Set-Value($rs, [string]$name, $v) {
  $f = $rs.Fields.Item($name)
  try { $f.Value = $v } catch { [void][System.__ComObject].InvokeMember('Value', [Reflection.BindingFlags]::SetProperty, $null, $f, @($v)) }
}
# one record, then its values (the engine refuses values on a record that does not exist yet)
function Add-Record($rs, $cells, $multi) {
  $rs.AddNew()
  foreach ($k in $cells.Keys) { Set-Value $rs $k $cells[$k] }
  $rs.Update(); $rs.Bookmark = $rs.LastModified
  if ($multi.Count) {
    $rs.Edit()
    foreach ($k in $multi.Keys) {
      $c = $rs.Fields.Item($k).Value
      foreach ($v in $multi[$k]) { $c.AddNew(); Set-Value $c 'Value' $v; $c.Update() }
      $c.Close()
    }
    $rs.Update()
  }
}

New-Table 'Colors' @(@{ n = 'ColorId'; t = 4; a = 17 }, @{ n = 'ColorName'; t = 10; s = 30 })
$rs = $db.OpenRecordset('Colors'); foreach ($c in 'red', 'green', 'blue') { Add-Record $rs @{ ColorName = $c } @{} }; $rs.Close()

New-Table 'Clients' @(@{ n = 'Num'; t = 4; a = 17 }, @{ n = 'Nom'; t = 10; s = 50 }, @{ n = 'Couleurs'; t = 109 }) @('Num')
Set-Prop 'Clients' 'Couleurs' 'DisplayControl' 3 111
Set-Prop 'Clients' 'Couleurs' 'RowSourceType' 10 'Value List'
Set-Prop 'Clients' 'Couleurs' 'RowSource' 10 '"a";"b";"c";"d";"e"'
$rs = $db.OpenRecordset('Clients')
Add-Record $rs @{ Nom = 'one' } @{ Couleurs = @('b', 'd') }
Add-Record $rs @{ Nom = 'two' } @{}
Add-Record $rs @{ Nom = 'three' } @{ Couleurs = @('a') }
Add-Record $rs @{ Nom = 'four' } @{ Couleurs = @('e', 'a', 'c') }
$rs.Close()

# a text key, a Long list shown through a table (the numbers are what is stored), a Decimal list
New-Table 'Items' @(@{ n = 'Ref'; t = 10; s = 20 }, @{ n = 'Tags'; t = 104 }, @{ n = 'Poids'; t = 108 }) @('Ref')
Set-Prop 'Items' 'Tags' 'DisplayControl' 3 111
Set-Prop 'Items' 'Tags' 'RowSourceType' 10 'Table/Query'
Set-Prop 'Items' 'Tags' 'RowSource' 10 'SELECT ColorId, ColorName FROM Colors'
Set-Prop 'Items' 'Tags' 'BoundColumn' 3 1
Set-Prop 'Items' 'Tags' 'ColumnCount' 3 2
Set-Prop 'Items' 'Tags' 'ColumnWidths' 10 '0;1440'
$rs = $db.OpenRecordset('Items')
Add-Record $rs @{ Ref = 'a1' } @{ Tags = @(1, 3); Poids = @([decimal]15, [decimal]22) }
Add-Record $rs @{ Ref = 'b2' } @{ Tags = @(2) }
Add-Record $rs @{ Ref = 'c3' } @{}
$rs.Close()

# no key, no AutoNumber; every other kind of value, two multivalued fields in one table
New-Table 'NoKey' @(@{ n = 'Label'; t = 10; s = 20 }, @{ n = 'Ints'; t = 103 }, @{ n = 'Guids'; t = 107 }, @{ n = 'Reals'; t = 106 }, @{ n = 'Singles'; t = 105 }, @{ n = 'Bytes'; t = 102 })
$rs = $db.OpenRecordset('NoKey')
Add-Record $rs @{ Label = 'x' } @{ Ints = @([int16]-5, [int16]300); Guids = @('{11111111-AAAA-BBBB-CCCC-DDDDDDDDDDDD}', '{09D7A6F2-1E4C-496E-9732-D88CA6A72A45}'); Reals = @([double]2.5, [double]-0.125); Singles = @([single]1.5); Bytes = @([byte]7, [byte]255) }
Add-Record $rs @{ Label = 'y' } @{ Ints = @([int16]1) }
Add-Record $rs @{ Label = 'x' } @{}
$rs.Close()

# a key of two fields, and the name of a new table that is already taken
New-Table 'Pair' @(@{ n = 'A'; t = 4 }, @{ n = 'B'; t = 10; s = 10 }, @{ n = 'Vals'; t = 109 }) @('A', 'B')
New-Table 'Pair_Vals' @(@{ n = 'Other'; t = 10; s = 10 })
$rs = $db.OpenRecordset('Pair')
Add-Record $rs @{ A = 1; B = 'p' } @{ Vals = @('u', 'v') }
Add-Record $rs @{ A = 1; B = 'q' } @{ Vals = @('w') }
$rs.Close()

# orders (a table that repeats a parent in a join), and a table joined to itself on its multivalued field
New-Table 'Orders' @(@{ n = 'Id'; t = 4; a = 17 }, @{ n = 'ClientNum'; t = 4 }, @{ n = 'Amount'; t = 4 }) @('Id')
$rs = $db.OpenRecordset('Orders')
foreach ($o in @(@(1, 10), @(1, 20), @(4, 100), @(2, 5))) { Add-Record $rs @{ ClientNum = $o[0]; Amount = $o[1] } @{} }
$rs.Close()
New-Table 'Emp' @(@{ n = 'Id'; t = 4 }, @{ n = 'Boss'; t = 4 }, @{ n = 'Skills'; t = 109 }) @('Id')
$rs = $db.OpenRecordset('Emp')
Add-Record $rs @{ Id = 1; Boss = 0 } @{ Skills = @('x', 'y') }
Add-Record $rs @{ Id = 2; Boss = 1 } @{ Skills = @('y', 'z') }
Add-Record $rs @{ Id = 3; Boss = 1 } @{}
$rs.Close()

# a name too long once the field's is added (64 characters at most)
$long = 'P' + ('x' * 59)
New-Table $long @(@{ n = 'Id'; t = 4; a = 17 }, @{ n = 'Valeurs'; t = 109 }) @('Id')
$rs = $db.OpenRecordset($long); Add-Record $rs @{} @{ Valeurs = @('k') }; $rs.Close()

# the same value twice in a cell, in a different case: what the engine keeps
New-Table 'Dup' @(@{ n = 'Id'; t = 4; a = 17 }, @{ n = 'V'; t = 109 }) @('Id')
$rs = $db.OpenRecordset('Dup')
$rs.AddNew(); $rs.Update(); $rs.Bookmark = $rs.LastModified; $rs.Edit()
$c = $rs.Fields.Item('V').Value
$twice = 'none'
try { foreach ($v in 'a', 'A', 'a') { $c.AddNew(); $c.Fields.Item('Value').Value = $v; $c.Update() }; $twice = 'kept' } catch { $twice = 'refused' }
try { $rs.Update() } catch { }
$rs.Close()

# a query that names a multivalued field, and one that names its Value
$db.CreateQueryDef('QUsesMulti', 'SELECT Clients.Nom, Clients.Couleurs FROM Clients') | Out-Null
$db.CreateQueryDef('QUsesValue', 'SELECT Clients.Nom, Clients.Couleurs.Value FROM Clients') | Out-Null
$db.CreateQueryDef('QPlain', 'SELECT Clients.Nom FROM Clients') | Out-Null

# what the engine reads: the key and the values of each record
function Read-Multi([string]$table, [string[]]$key, [string[]]$multi) {
  $out = [ordered]@{}
  foreach ($m in $multi) {
    $rows = @()
    $rs = $db.OpenRecordset("SELECT * FROM [$table]")
    while (-not $rs.EOF) {
      $c = $rs.Fields.Item($m).Value
      $vals = @()
      while (-not $c.EOF) { $vals += [string]$c.Fields.Item('Value').Value; $c.MoveNext() }
      $c.Close()
      $rows += [pscustomobject]@{ key = @($key | ForEach-Object { [string]$rs.Fields.Item($_).Value }); values = @($vals) }
      $rs.MoveNext()
    }
    $rs.Close()
    $out[$m] = $rows
  }
  $out
}
$engine = [ordered]@{
  Clients = Read-Multi 'Clients' @('Num') @('Couleurs')
  Items = Read-Multi 'Items' @('Ref') @('Tags', 'Poids')
  NoKey = Read-Multi 'NoKey' @('Label') @('Ints', 'Guids', 'Reals', 'Singles', 'Bytes')
  Pair = Read-Multi 'Pair' @('A', 'B') @('Vals')
  Long = Read-Multi $long @('Id') @('Valeurs')
  Dup = [ordered]@{ twice = $twice; V = (Read-Multi 'Dup' @('Id') @('V')).V }
}
$db.Close()
[IO.File]::WriteAllText("$Path.json", (ConvertTo-Json $engine -Depth 8), (New-Object Text.UTF8Encoding $false))
'ok'
