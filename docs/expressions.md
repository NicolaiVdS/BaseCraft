# Expressions

BaseCraft evaluates expressions the way Access does: in queries, calculated fields, validation rules, default values, form and report controls, filters, macro conditions and Python's `eval_expr`. One library serves all of them, so an expression gives the same answer everywhere. Its answers were measured on the Access engine (see *How exact is it* below).

## Numbers

- A number with a decimal point, or a whole number beyond Long, is a **Decimal**: exact, up to 28 digits. `0.1 + 0.2` is exactly `0.3`, `Int(19.99 * 100)` is `1999`. A Double, a Single and a Currency field keep their own type.
- The result type follows Access: Integer and Byte arithmetic gives a Long, a Single with a Single stays a Single, a Currency stays a Currency (rounded to 4 decimals) beside a whole number, and gives a Double with a Decimal in a product or a quotient.
- A Double is shown with **15 significant digits**: `CStr(1/3)` is `0,333333333333333`; from 1E+15 up, or beyond 15 decimals, it is shown in E notation. A Single shows 7 digits.
- A minus in front of a number binds tighter than `^` when it is written against a number: `-2^2` is 4, as in Access; `- 2^2`, `-[A]^2` and `-(2)^2` are -4 and -25.
- `Round` rounds half to even, exactly on a Decimal and a Currency, and on the scaled value of a Double.

## Null, truth and text

- `Null & Null` is Null, `"x" & Null` is `"x"`. `Null` in a typed function argument (`CInt(Null)`, `Left("ab", Null)`) is an error; `Len(Null)`, `UCase(Null)`, `Year(Null)` stay Null.
- `3 In (1, Null)` is False, `5 Between 10 And 1` is True (the bounds are put in order), `1 Between 2 And Null` is Null.
- A text is true unless it reads as zero (`"0"`); `IIf(0.5, 1, 2)` rounds its condition (0.5 is false, 0.6 is true). An error on the right of `And`, `Or`, `Xor`, `Eqv`, `Imp` counts as Null: `True Or 1/0` is True.
- Text equality ignores spaces at the end and reads `ß` as `ss`; `StrComp` keeps the spaces.
- A text is read as a number or a date with the region's rules: in a French region `"1.5"` is not a number, `"15/03/2026"` and `"15 mars 2026"` are dates, a two-digit year 00 to 49 is 20xx and 50 to 99 is 19xx (Windows' limit).

## Format

`Format(value, format)` and the **Format** property of a field or control are one engine for numbers, dates and text:

- named formats: General Number, Currency, Euro, Fixed, Standard, Percent, Scientific, Yes/No, True/False, On/Off, General Date, Long Date, Medium Date, Short Date, Long Time, Medium Time, Short Time;
- custom number formats with sections (`positive;negative;zero;null`), `0 # . , % E+ E-`, `,` to divide by 1000, colours `[Red]`, fill characters `*x`, literal text;
- custom date formats: `d dd ddd dddd ddddd dddddd w ww m mm mmm mmmm q y yy yyyy h hh n nn s ss ttttt AM/PM A/P c`; `mm` is the month, or the minute after `h`;
- text formats: `@` (a character, or a space), `&` (a character, or nothing), `!` (fill from the left), `<` and `>`.

A text given to a number format is formatted when it reads as a number or a date. A time alone shows without a date (`14:30:00`). In a form or a report, a Yes/No result with no Format shows as True/False in the user's language (Vrai/Faux in French); in text (`CStr(True)`, `"x" & True`) it is `-1`.

## Functions

### Text

| Function | French name | Arguments |
|---|---|---|
| `Len` | `NbCar` | 1 |
| `Left` | `Gauche` | 2 |
| `Right` | `Droite` | 2 |
| `Mid` | `ExtracChaîne` | 2 to 3 |
| `Trim` | `SupprEspace` | 1 |
| `LTrim` | `SupprGauche` | 1 |
| `RTrim` | `SupprDroite` | 1 |
| `UCase` | `Majuscule` | 1 |
| `LCase` | `Minuscule` | 1 |
| `InStr` | `DansChaîne` | 2 to 4 |
| `Replace` | `Remplacer` | 3 to 6 |
| `Space` | `Espace` | 1 |
| `String` | `Chaîne` | 2 |
| `StrComp` | `CompChaîne` | 2 to 3 |
| `Format` | `Format` | 1 to 4 |
| `InStrRev` | `InStrRev` | 2 to 4 |
| `StrReverse` | `StrReverse` | 1 |
| `StrConv` | `ConvChaîne` | 2 to 3 |
| `Chr` | `Car` | 1 |
| `ChrW` | `ChrW` | 1 |
| `Asc` | `Asc` | 1 |
| `AscB` | `AscB` | 1 |
| `AscW` | `AscW` | 1 |
| `Hex` | `Hex` | 1 |
| `Oct` | `Oct` | 1 |
| `LenB` | `NbCarB` | 1 |
| `Partition` | `Partition` | 4 |
| `FormatNumber` | `FormatNumber` | 1 to 5 |
| `FormatCurrency` | `FormatCurrency` | 1 to 5 |
| `FormatPercent` | `FormatPercent` | 1 to 5 |
| `FormatDateTime` | `FormatDateTime` | 1 to 2 |

### Numbers

| Function | French name | Arguments |
|---|---|---|
| `Round` | `Round` | 1 to 2 |
| `Int` | `Int` | 1 |
| `Fix` | `Fix` | 1 |
| `Abs` | `Abs` | 1 |
| `Sgn` | `Sgn` | 1 |
| `Sqr` | `Racine` | 1 |
| `Exp` | `Exp` | 1 |
| `Log` | `Log` | 1 |
| `Sin` | `Sin` | 1 |
| `Cos` | `Cos` | 1 |
| `Tan` | `Tan` | 1 |
| `Atn` | `Atn` | 1 |
| `Rnd` | `Rnd` | 0 to 1 |

### Conversion and type

| Function | French name | Arguments |
|---|---|---|
| `Val` | `Val` | 1 |
| `CStr` | `CChaîne` | 1 |
| `Str` | `Str` | 1 |
| `CInt` | `CEnt` | 1 |
| `CLng` | `CLong` | 1 |
| `CDbl` | `CDbl` | 1 |
| `CCur` | `CMonnaie` | 1 |
| `CDate` | `CDate` | 1 |
| `CBool` | `CBool` | 1 |
| `CSng` | `CSng` | 1 |
| `CByte` | `CByte` | 1 |
| `CVar` | `CVar` | 1 |
| `TypeName` | `TypeName` | 1 |
| `RGB` | `RGB` | 3 |
| `QBColor` | `QBColor` | 1 |
| `VarType` | `VarType` | 1 |

### Dates and times

| Function | French name | Arguments |
|---|---|---|
| `Date` | `Date` | 0 |
| `Time` | `Temps` | 0 |
| `Now` | `Maintenant` | 0 |
| `Year` | `Année` | 1 |
| `Month` | `Mois` | 1 |
| `Day` | `Jour` | 1 |
| `Hour` | `Heure` | 1 |
| `Minute` | `Minute` | 1 |
| `Second` | `Seconde` | 1 |
| `Weekday` | `JourSem` | 1 to 2 |
| `DateAdd` | `AjDate` | 3 |
| `DateDiff` | `DiffDate` | 3 to 5 |
| `DatePart` | `PartDate` | 2 to 4 |
| `DateValue` | `ValDate` | 1 |
| `TimeValue` | `TimeValue` | 1 |
| `Timer` | `Timer` | 0 |
| `MonthName` | `MonthName` | 1 to 2 |
| `WeekdayName` | `WeekdayName` | 1 to 3 |
| `DateSerial` | `SérieDate` | 3 |
| `TimeSerial` | `SérieHeure` | 3 |

### Choice and tests

| Function | French name | Arguments |
|---|---|---|
| `IIf` | `VraiFaux` | 3 |
| `Nz` | `Nz` | 1 to 2 |
| `IsNull` | `EstNull` | 1 |
| `IsNumeric` | `EstNum` | 1 |
| `IsDate` | `EstDate` | 1 |
| `IsEmpty` | `EstVide` | 1 |
| `IsError` | `IsError` | 1 |
| `IsMissing` | `IsMissing` | 1 |
| `IsObject` | `IsObject` | 1 |
| `Switch` | `Switch` | 2 to 254 |
| `Choose` | `Choisir` | 2 to 255 |

### Finance

| Function | French name | Arguments |
|---|---|---|
| `Pmt` | `Pmt` | 3 to 5 |
| `IPmt` | `IPmt` | 4 to 6 |
| `PPmt` | `PPmt` | 4 to 6 |
| `NPer` | `NPer` | 3 to 5 |
| `Rate` | `Rate` | 3 to 6 |
| `FV` | `FV` | 3 to 5 |
| `PV` | `PV` | 3 to 5 |
| `SLN` | `SLN` | 3 |
| `SYD` | `SYD` | 4 |
| `DDB` | `DDB` | 4 to 5 |

### Domain functions

| Function | French name | Arguments |
|---|---|---|
| `DLookup` | `RechDom` | 2 to 3 |
| `DCount` | `CpteDom` | 2 to 3 |
| `DSum` | `SomDom` | 2 to 3 |
| `DAvg` | `MoyDom` | 2 to 3 |
| `DMin` | `MinDom` | 2 to 3 |
| `DMax` | `MaxDom` | 2 to 3 |
| `DFirst` | `PremDom` | 2 to 3 |
| `DLast` | `DernDom` | 2 to 3 |
| `DStDev` | `DStDev` | 2 to 3 |
| `DStDevP` | `DStDevP` | 2 to 3 |
| `DVar` | `DVar` | 2 to 3 |
| `DVarP` | `DVarP` | 2 to 3 |

The French Access of this PC has French names for the first eight only (checked with `Application.BuildCriteria`); the other four keep their English name.

They work as in Access, everywhere an expression runs: a calculated column, criterion, sort and total of a query, update and append queries, a control, default value, conditional format and rule of a form, a report, a macro's condition and arguments, `eval_expr` and `vba` in Python, and the Expression Builder (category *Domain aggregate*). `DLookup("Name", "Clients", "[Id]=" & [ClientId])` reads the first record of the table or saved query `Clients` that meets the criterion; `DCount("*", "Orders")` counts every record, `DCount("[Total]", "Orders")` the records that have a `Total`.

- **The three texts.** The expression is a field, `*` (only `DCount`), a calculation or a name in brackets. The domain is a table or a saved query, with or without brackets (a name with spaces needs them, and a blank around it is an error). The criterion is the text of a condition as in a query's WHERE, written in English with the decimal point and dates between `#` in the month/day/year order: `"[Date]=#" & Format(d, "mm/dd/yyyy") & "#"`. Concatenating a number in a region with a decimal comma gives `1,5`, which Access refuses as well: use `Str(x)`. A text criterion with a quote in the value needs the quote doubled. `[Forms]![F]![N]` and `[TempVars]![x]` inside the criterion's text are replaced by their value, as Access does.
- **What they answer.** No criterion (Null or an empty text) means every record. No record: `Null`, and `0` for `DCount`. `DCount` counts the records where the expression has a value. `DSum` and `DAvg` give a Double (a Currency for a Currency), `DStDev`, `DStDevP`, `DVar`, `DVarP` a Double, `DCount` a Long, the others the type of the field; a Yes/No field answers the Integers `-1` and `0`. `DStDev` and `DVar` of a single record are Null, `DStDevP` and `DVarP` are 0. `DFirst` and `DLast` give the first and the last record's own value, Null included (a saved query with no record number to order by gives its last value that is not Null). The empty text of a Long Text field is Null. A sum, an average, a deviation or a variance of text, and the minimum or maximum of a Long Text, are errors; so is a Null expression or domain, an unknown table or field, and a criterion that does not read (`#Error`).
- **Speed and freshness.** `DMax`, `DMin`, `DSum` (whole numbers) and `DCount` of a stored field with no criterion use SQLite's own aggregate; the others read through the same engine as a query, with the criterion's literals as parameters. The answers of the data process are kept while nothing is written; they are never kept when the expression, the criterion or a saved query it reads (at any depth) calls `Now`, `Date`, `Time`, `Timer`, `Rnd` or another domain function, nor when they were read inside a transaction (a rollback leaves nothing behind). Another connection's commit is looked for at each call from a form, report, macro or Python, and at most every 5 ms inside a query that asks for every row. A form, a macro, a default value or a rule always asks the data process; only a report run keeps answers, until it ends. A query of 10,000 records with a lookup per record on a 100,000-row table takes under a second (Access: about 3 s). A saved query that reads itself ends with an error, not a loop.
- **Linked tables.** A table linked from a file (text, Excel, Access) or from a server (PostgreSQL, SQL Server, ODBC) is read as a query reads it; from inside a query a server's table is refused with a clear message, a form or a report reads it.
- **Where Access refuses them.** A table's validation rule, default value and calculated field refuse them (*Undefined function 'DCount' in validation expression or default value*).
- **On the web.** The domain must be a table or a saved query the account may read, otherwise the answer is the one of a name that does not exist; a browser's text may name no subquery nor another domain function. A published query runs with its designer's rights as any query.
- **Known differences.** Listed with their reason in `src/main/query/domain-access-gaps.json` (`Yes`/`No`, `Eval`, a date written with a month's name and Access's own system tables are refused with `#Error`; two answers differ only by their type).

### Totals (queries with grouping, report groups)

| Function | French name | Arguments |
|---|---|---|
| `Sum` | `Somme` | 1 |
| `Avg` | `Moyenne` | 1 |
| `Count` | `Compte` | 1 |
| `Min` | `Min` | 1 |
| `Max` | `Max` | 1 |
| `First` | `Premier` | 1 |
| `Last` | `Dernier` | 1 |
| `StDev` | `StDev` | 1 |
| `StDevP` | `StDevP` | 1 |
| `Var` | `Var` | 1 |
| `VarP` | `VarP` | 1 |

`FormatNumber`, `FormatCurrency`, `FormatPercent` and `FormatDateTime` use the same engine as `Format`. In a French BaseCraft the function names are the French ones and the list separator is `;`; a saved expression is always stored with the English names.

The functions that depend on the region (`Format`, `Val`, `CStr`, `Str`, `CDate`, `IsNumeric`, `IsDate`, `StrComp`) and the ones added to match Access are computed by BaseCraft only: a query on a PostgreSQL or SQL Server link refuses them (see [PostgreSQL](postgresql.md) and [SQL Server](sqlserver.md)).

## In Python

The `vba` module of [Python](python.md) gives every function of the library by name (`vba.Switch`, `vba.Format`, `vba.Partition`, `vba.Pmt`, `vba.DLookup`...), with the same results as an expression (one implementation: `vba.DLookup` asks the data engine as a control does), and `eval_expr` evaluates a whole expression.

## How exact is it

The answers were measured on the Access database engine (DAO) and the expression service (hidden Access): 10,114 expressions (counted in the files: 9,566 in `src/shared/expr/reference/access-reference.json`, 17 of them domain functions, plus 548 domain-function cases in `src/main/query/domain-access.json`) and compared with the evaluator and the query functions at every test run. The few differences left are listed, with their reason, in `known-gaps.json` and `domain-access-gaps.json` (a text compared with a number is converted instead of answering Null, the Windows word sort, the type name of a nested product).
