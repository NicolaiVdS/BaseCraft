# Makes an .accdb with a Currency column holding values that BaseCraft's storage (a number of 64 bits with a fraction) cannot keep to the last decimal.
# The Access database engine alone (DAO): no Access window, no Access process.
param([string]$Path)
$ErrorActionPreference = 'Stop'
if (Test-Path $Path) { Remove-Item $Path -Confirm:$false }
$e = New-Object -ComObject DAO.DBEngine.120
$db = $e.CreateDatabase($Path, ';LANGID=0x0409;CP=1252;COUNTRY=0', 128)
[void]$db.Execute('CREATE TABLE T (Id COUNTER PRIMARY KEY, C CURRENCY)')
$cn = New-Object -ComObject ADODB.Connection
$db.Close()
$cn.Open("Provider=Microsoft.ACE.OLEDB.16.0;Data Source=$Path")
foreach ($v in '12.3400', '-922337203685477.5808', '922337203685477.5807', '0.0001', '123456789012345.6789') { [void]$cn.Execute("INSERT INTO T (C) VALUES ($v)") }
$cn.Close()
Write-Output ok
