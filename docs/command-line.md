# The command line (basecraft-cli)

`basecraft-cli` creates and changes BaseCraft databases without opening the application: you describe what you want in a JSON script (tables, relations, queries, forms, reports, macros, Python modules, shared images, rows) and the program applies it. It is made for scripts, build pipelines and AI agents, so it is strict: a script is applied **all or nothing**, an operation it does not understand is **refused with a sentence and a stable code**, and a key it does not know is **never ignored**.

It does not open the Access-style interface, does not run macros or Python, and never enables the active content of a database: a base that holds macros or modules asks to enable them when BaseCraft opens it.

## Get it and run it

The program is part of the source tree (it is not in the installers). You need [Node.js](https://nodejs.org) 24 or later (the version BaseCraft is tested with; it uses the built-in `node:sqlite`).

```bash
git clone https://github.com/gdsolutions-dev/BaseCraft.git
cd BaseCraft
npm ci
npm run build:cli          # writes out/cli/basecraft-cli.mjs
node out/cli/basecraft-cli.mjs --version
```

Every example below writes `basecraft-cli` for `node out/cli/basecraft-cli.mjs`. You can make that a shell alias (`alias basecraft-cli='node /path/to/BaseCraft/out/cli/basecraft-cli.mjs'`) or a function in PowerShell that forwards what is piped to it (without `$input |` a script piped to `script -` never arrives, in Windows PowerShell 5.1 as in PowerShell 7):

```powershell
function basecraft-cli { $input | node C:\path\to\BaseCraft\out\cli\basecraft-cli.mjs @args }
```

## A complete small example

Save this as `shop.json`. It creates two tables (one with a calculated field, a validation rule and an index on two fields), relates them, adds rows, a query, an automatic form and report, a macro and a Python module.

<!-- example:start -->
```json
[
  { "op": "table.create", "name": "Customers", "validationRule": "[Name] <> \"\"", "validationText": "A customer needs a name.",
    "indexes": [{ "name": "NameCountry", "fields": ["Name", "Country"], "unique": false }],
    "fields": [
      { "name": "ID", "type": "autoNumber" },
      { "name": "Name", "type": "shortText", "size": 50, "required": true },
      { "name": "Email", "type": "shortText", "size": 100, "indexed": "yesNoDuplicates" },
      { "name": "Country", "type": "shortText", "size": 30, "defaultValue": "\"France\"" },
      { "name": "Since", "type": "dateTime", "format": "Short Date" }
    ] },
  { "op": "table.create", "name": "Orders", "fields": [
      { "name": "ID", "type": "autoNumber" },
      { "name": "CustomerID", "type": "number", "numberSize": "longInteger", "required": true },
      { "name": "OrderDate", "type": "dateTime" },
      { "name": "Quantity", "type": "number", "numberSize": "integer", "validationRule": ">0" },
      { "name": "Price", "type": "currency" },
      { "name": "Total", "type": "currency", "calculated": "[Quantity] * [Price]" }
    ] },
  { "op": "relation.create", "parentTable": "Customers", "parentFields": ["ID"], "childTable": "Orders", "childFields": ["CustomerID"], "cascadeDelete": true },
  { "op": "rows.insert", "table": "Customers", "rows": [
      { "Name": "Ada", "Email": "ada@example.com", "Since": "2026-01-31" },
      { "Name": "Bruno", "Country": "Belgium" } ] },
  { "op": "rows.insert", "table": "Orders", "rows": [
      { "CustomerID": 1, "OrderDate": "2026-02-03", "Quantity": 3, "Price": 40 },
      { "CustomerID": 2, "OrderDate": "2026-02-04 14:30", "Quantity": 1, "Price": 99.5 } ] },
  { "op": "query.create", "name": "BigOrders", "sql": "SELECT ID, CustomerID, Total FROM Orders WHERE Total > 100", "description": "Orders above 100" },
  { "op": "form.create", "name": "Customers", "layout": "auto", "recordSource": { "kind": "table", "name": "Customers" } },
  { "op": "report.create", "name": "BigOrders", "layout": "auto", "recordSource": { "kind": "query", "name": "BigOrders" }, "lang": "en" },
  { "op": "macro.create", "name": "Welcome", "items": [{ "k": "action", "action": "MessageBox", "args": { "Message": "Welcome", "Title": "Hello" } }] },
  { "op": "module.create", "name": "Helpers", "code": "def double(x):\n    return x * 2\n" }
]
```
<!-- example:end -->

```bash
basecraft-cli new shop.basecraft
basecraft-cli script shop.json shop.basecraft
echo $?        # 0: applied; 1: refused, nothing was written; 2: wrong command line
```

Open `shop.basecraft` in BaseCraft: the tables, relation, query, form and report are there; the macro and the module ask to be enabled (**Enable Content**) as for any database that holds code.

## Commands

| Command | What it does |
| --- | --- |
| `new FILE.basecraft` | Creates an empty database. Refused when the file exists. |
| `script SPEC.json\|- FILE.basecraft` | Applies a script to a database, all or nothing. `-` reads the script from standard input. |
| `repair FILE.basecraft [--out NEW.basecraft]` | Saves what can be read of a damaged database into a **new** file and tells what was lost (rows saved and lost per table, objects lost); the damaged file is never changed. |
| `resources FILE.basecraft` | Lists the shared images as JSON. |
| `charts FILE.basecraft` | Lists the chart controls of the forms and reports as JSON. |
| `attachments FILE.basecraft TABLE FIELD [ROWID [--extract DIR]]` | Lists the files of an Attachment field as JSON; `--extract DIR` writes them into `DIR`. |
| `commands` | Lists the operations of a script with their parameters, as JSON. |
| `describe OPERATION` | One operation as JSON: its parameters, and for `table.create`, `form.create`, `report.create` and `macro.create` the properties and values they accept, plus an example. |
| `help [COMMAND\|OPERATION]` | The help of the program, of a command or of an operation. `COMMAND --help` does the same. |
| `--version` | Prints the version. |

Options (they may stand anywhere on the line):

| Option | Meaning |
| --- | --- |
| `--json` | The result is one JSON object on standard output (see below). |
| `--lang CODE` | The language of the messages: `en` (the default), `fr`, `de`, `es`, `it`, `pt`, `nl`, `pl`, `ja`, `zh`, `ko`. The environment variable `BASECRAFT_LANG` sets it too; the option wins. The default is English whatever the machine's language, so that a script's output does not change from one PC to another. |
| `--wait SECONDS` | `script`: wait up to that long for a database that BaseCraft or another script holds open. |
| `--out FILE` | `repair`: the new database (default: beside the damaged one, named after it with `.repaired` and the time). |
| `--quiet`, `-q` | `script`: no progress lines on standard error. |
| `--help`, `-h` | Help. |

Exit codes: `0` success; `1` the script or the file was refused (nothing was written); `2` a wrong command line or script file; `3` `repair` wrote the new database but some data could not be read and is lost (the report says which).

## A script

A script is a JSON array. Each element is an object with an `"op"` and the parameters of that operation. The operations run in order on a temporary copy of the database; the copy replaces the file only when every operation succeeded. The first refused operation stops the run: its number (from 0), its name and the reason are reported, and the file is left exactly as it was.

The script file can be UTF-8 (with or without a byte order mark) or UTF-16 (as PowerShell 5 writes it with `>` or `Out-File`). With `-` instead of the file name the script is read from standard input.

An **unknown key is refused** everywhere: in an operation, a table, a field and its properties, a lookup, an index, a relation, a form or report document, a section, a control and its properties, a chart value or series, a macro item and the arguments of a macro action. The message names the key, where it stands and the nearest known one:

```text
op #0 table.create: unknown key "requird" in fields[0] "a": did you mean "required"?
```

The lists of known keys are not kept by hand: they are the types and catalogues the application itself uses (field properties, the property catalogue of forms and reports, the macro action catalogue), so a property added to the application is accepted by the command line at the same time. Values are checked too (a property of the wrong type, a value outside its list).

A value is converted to the type of its field as the application converts what is typed: a number given to a whole-number field is rounded (`1.5` becomes `2`, `2.5` becomes `2`: a half goes to the even number, as in Access), a number or a boolean given to a text field becomes its text (`12.5` becomes `"12.5"`, `true` becomes `"true"`), `"yes"`, `"true"` and `1` are Yes in a Yes/No field, and a date given as text is read as written above. A value that cannot be converted is refused with the row, the field and the value; a number outside the range of its size is refused too. Currency keeps the digits it is given.

Names are matched as in Access: case does not count, accents do. Values given as text are read in the **canonical locale**: numbers as `1234.5`, dates as `2026-01-31` or `2026-01-31 14:30`, expressions in their canonical form (English function names, `[Field]` for a field).

## Reference

<!-- reference:start -->
### table.create

Create a table. Creates a table with its fields. Refused when the name is invalid or already taken, or when a field definition is invalid.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | yes | The table name (1 to 64 characters, none of . ! [ ] or the grave accent, not starting with a space). |
| `description` | `string` | no | The description of the table. |
| `validationRule` | `string` | no | The table's validation rule, a canonical expression naming fields of the table. |
| `validationText` | `string` | no | The message shown when the table validation rule is broken (255 characters at most). |
| `indexes` | `[{ name: string, fields: (string | { name: string, desc?: boolean })[], unique?: boolean }]` | no | The indexes of the Indexes dialog: several fields, or a named one; a one-field index is more simply the Indexed property of the field. |
| `fields` | `[{ name: string, type: autoNumber|shortText|longText|number|currency|dateTime|yesNo|hyperlink|attachment, ...field properties }]` | yes | The fields, in order, with the properties listed under fieldProperties. |

Field properties (in each entry of `fields`):

| Property | Values | Description |
| --- | --- | --- |
| `type` | `autoNumber|shortText|longText|number|currency|dateTime|yesNo|hyperlink|attachment` | The data type (required). |
| `size` | `integer` | Short Text: the maximum number of characters, 1 to 255 (default 255). |
| `numberSize` | `byte|integer|longInteger|single|double|decimal` | Number: the field size (default longInteger). |
| `precision` | `integer` | Number, decimal size: the total number of digits, 1 to 28. |
| `scale` | `integer` | Number, decimal size: the digits after the decimal point, 0 to precision. |
| `decimalPlaces` | `auto|integer` | Number, Currency: "auto" or the number of decimals shown, 0 to 15. |
| `caption` | `string` | The column heading shown instead of the name. |
| `description` | `string` | The description of the field. |
| `required` | `boolean` | A value is required (default false). |
| `allowZeroLength` | `boolean` | Text: an empty text is allowed (default true for Short Text). The command line, Python and update queries store a text exactly as given: its spaces are kept, and "" (an empty string) is the empty text, refused when this is false. Typing in a datasheet or a form keeps the spaces before a text and cuts those after it; a cleared cell is Null, and "" typed is the empty text. |
| `textFormat` | `plain|rich` | Long Text: plain text or rich text. |
| `indexed` | `no|yesDuplicates|yesNoDuplicates` | The Indexed property: no index, an index that allows duplicates, an index that refuses them (unique). |
| `primaryKey` | `boolean` | The field is (part of) the primary key; an AutoNumber is one. |
| `defaultValue` | `string` | The default value, as a canonical expression (a text between double quotes, a number, a function call). |
| `validationRule` | `string` | The validation rule of the field, as a canonical expression naming only this field. |
| `validationText` | `string` | The message shown when the validation rule is broken (255 characters at most). |
| `calculated` | `string` | A calculated field: the canonical expression, naming the other stored fields of the table in square brackets; `type` is its result type; the field cannot be written. |
| `format` | `string` | The display format (as in Access: "Currency", "dd/mm/yyyy", "#,##0.00"). |
| `inputMask` | `string` | The input mask (as in Access: "000-0000"). |
| `lookup` | `object` | The Lookup tab: { kind: "values", values: [...] } or { kind: "table", table } or { kind: "fieldList", table }, with limitToList and the other keys listed under lookup keys. |
| `columnWidth` | `integer` | The datasheet column width in twips (0 hides it). |

Lookup properties (the value of the field property `lookup`):

| Property | Values | Description |
| --- | --- | --- |
| `kind` | `values|table|fieldList` | Row Source Type: a value list, a table or query (or SQL), the list of the fields of a table (required). |
| `limitToList` | `boolean` | Limit To List (required). |
| `displayControl` | `listBox|comboBox` | Display Control. |
| `boundColumn` | `integer` | Bound Column, 1 to 255. |
| `columnCount` | `integer` | Column Count, 1 to 255. |
| `columnHeads` | `boolean` | Column Heads. |
| `columnWidths` | `integer[]` | Column Widths in twips, one per column. |
| `listRows` | `integer` | List Rows, 1 to 255. |
| `listWidth` | `integer` | List Width in twips. |
| `allowValueListEdits` | `boolean` | Allow Value List Edits. |
| `values` | `string[]` | kind "values": the items of the list. |
| `table` | `string` | kind "table" or "fieldList": the table or query name (or SQL, for "table"). |
| `boundField` | `string` | kind "table", older form: the bound field. |
| `displayFields` | `string[]` | kind "table", older form: the displayed fields. |

Index properties (in each entry of `indexes`):

| Property | Description |
| --- | --- |
| `name` | The name of the index (1 to 64 characters, not the name of another index). |
| `fields` | The fields of the index, 1 to 10: field names, or { name, desc } (desc: descending). |
| `unique` | Duplicates are refused (default false). |

Example:

```json
{
  "op": "table.create",
  "name": "Customers",
  "validationRule": "[Name] <> \"\"",
  "validationText": "A customer needs a name.",
  "indexes": [
    {
      "name": "NameCountry",
      "fields": [
        "Name",
        "Country"
      ],
      "unique": false
    }
  ],
  "fields": [
    {
      "name": "ID",
      "type": "autoNumber"
    },
    {
      "name": "Name",
      "type": "shortText",
      "size": 50,
      "required": true
    },
    {
      "name": "Email",
      "type": "shortText",
      "size": 100,
      "indexed": "yesNoDuplicates"
    },
    {
      "name": "Country",
      "type": "shortText",
      "size": 30,
      "defaultValue": "\"France\""
    },
    {
      "name": "Since",
      "type": "dateTime",
      "format": "Short Date"
    }
  ]
}
```

### relation.create

Create a relation. Relates the parent fields (a unique key) to the child fields. Both tables must already exist. name defaults to ParentChild; enforce defaults to true, cascadeUpdate and cascadeDelete to false, joinType to 1. As in Access, the tables are not added to the Relationships window layout: open the window and click All Relationships to see them.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `parentTable` | `string` | yes | The table holding the unique key. |
| `parentFields` | `string[]` | yes | The key fields of the parent table (1 to 10). |
| `childTable` | `string` | yes | The table holding the foreign key. |
| `childFields` | `string[]` | yes | The foreign key fields, as many as parentFields. |
| `name` | `string` | no | The relation name (default ParentChild). |
| `enforce` | `boolean` | no | Enforce referential integrity (default true). |
| `cascadeUpdate` | `boolean` | no | Cascade Update Related Fields (default false). |
| `cascadeDelete` | `boolean` | no | Cascade Delete Related Records (default false). |
| `joinType` | `1|2|3` | no | The join type of Access (default 1). |

Example:

```json
{
  "op": "relation.create",
  "parentTable": "Customers",
  "parentFields": [
    "ID"
  ],
  "childTable": "Orders",
  "childFields": [
    "CustomerID"
  ],
  "cascadeDelete": true
}
```

### query.create

Create query. Creates a saved select or union query over local tables or other saved queries, validated as the application validates a save. Action (UPDATE, DELETE, INSERT, SELECT INTO) and crosstab (TRANSFORM) queries are refused, as are queries over missing tables or that refer to themselves.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | yes | The query name. |
| `sql` | `string` | yes | The SELECT or UNION statement. |
| `description` | `string` | no | The description of the query. |

Example:

```json
{
  "op": "query.create",
  "name": "BigOrders",
  "sql": "SELECT ID, CustomerID, Total FROM Orders WHERE Total > 100",
  "description": "Orders above 100"
}
```

### form.create

Create form. Creates a form: layout 'auto' (needs recordSource) is the application's instant form, a single column with a bound control and label per field; layout 'doc' takes a full design document in doc (its own recordSource, or null), validated as the application validates it, and every ControlSource must be a field of the record source or an expression (=...). Event properties (OnOpen, OnClick, ...) in a doc take a macro name, M.Sub or { embedded: macro } and are checked against the property sheet (the event must apply to that target); the macro must be created earlier in the same script. A Python handler =Name(...) (also =Name(1, 'x')) is accepted when exactly one module of the base, created earlier in the script (module.create) or already stored, defines the public top-level function Name; otherwise it is refused (not found, or defined by several modules). A built-in function name cannot be a handler. A chart control (kind 'chart', props ChartType, ChartSource, ChartAxis, ChartLegend, ChartValues: [{ field, agg }], ChartSeries: [{ field, name?, type?: column|line|area, secondary?, color? ... }], any ChartType) is refused when ChartType, an agg or a series type is unknown, a ChartSeries entry is malformed, a ChartValues entry has no field, or an axis, legend or value field is not in its source (ChartSource, else the document's record source); list them with basecraft-cli charts FILE.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | yes | The form name. |
| `layout` | `'auto'|'doc'` | yes | 'auto': the instant form of a record source; 'doc': the design document in doc. |
| `recordSource` | `{ kind: 'table'|'query', name: string } | { kind: 'sql', sql: string }` | no | Required with layout 'auto'; with 'doc' it goes inside doc. |
| `doc` | `design document` | no | layout 'doc': { formatVersion: '1.0', recordSource, props, sections: [{ kind, height, props, controls: [{ kind, name, left, top, width, height, props, children? }] }] }; the properties allowed in props are listed under designProperties. |
| `description` | `string` | no | The description of the form. |
| `readBack` | `boolean` | no | The document is a stored definition read back (a copy of an object of a base): the property keys this version does not know are kept with a warning instead of refused. Default false: a new script is checked strictly. |

Example:

```json
{
  "op": "form.create",
  "name": "Customers",
  "layout": "auto",
  "recordSource": {
    "kind": "table",
    "name": "Customers"
  }
}
```

### report.create

Create report. Creates a report: layout 'auto' (needs recordSource) is the application's instant report, tabular with one column per field and its texts in lang (default en); layout 'doc' takes a full design document in doc, validated like form.create's. Event properties (OnOpen, OnClick, ...) in a doc take a macro name, M.Sub or { embedded: macro } and are checked against the property sheet (the event must apply to that target); the macro must be created earlier in the same script. A Python handler =Name(...) (also =Name(1, 'x')) is accepted when exactly one module of the base, created earlier in the script (module.create) or already stored, defines the public top-level function Name; otherwise it is refused (not found, or defined by several modules). A built-in function name cannot be a handler. A chart control (kind 'chart') is validated exactly as in form.create (same props; the link fields have no effect in a report); list them with basecraft-cli charts FILE.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | yes | The report name. |
| `layout` | `'auto'|'doc'` | yes | 'auto': the instant report of a record source; 'doc': the design document in doc. |
| `recordSource` | `{ kind: 'table'|'query', name: string } | { kind: 'sql', sql: string }` | no | Required with layout 'auto'; with 'doc' it goes inside doc. |
| `doc` | `design document` | no | layout 'doc': as for form.create, with report sections; the properties allowed in props are listed under designProperties. |
| `lang` | `'fr'|'en'` | no | layout 'auto': the language of the generated texts (default en). |
| `description` | `string` | no | The description of the report. |
| `readBack` | `boolean` | no | The document is a stored definition read back (a copy of an object of a base): the property keys this version does not know are kept with a warning instead of refused. Default false: a new script is checked strictly. |

Example:

```json
{
  "op": "report.create",
  "name": "Orders",
  "layout": "auto",
  "recordSource": {
    "kind": "query",
    "name": "BigOrders"
  },
  "lang": "en"
}
```

### rows.insert

Insert rows. Inserts rows into a local table through the application's write layer: conversions, default values, Required, validation rules, unique indexes and enforced relations apply as when a record is saved (input masks and Limit To List do not, as for any programmatic write). Text values are read in the canonical locale: numbers as 1234.5, dates as 2026-01-31 or 2026-01-31 14:30. An absent AutoNumber is numbered; a missing field takes its default. Refused, with the row and field, on the first row the application would refuse; linked tables are refused, and a validation rule or default value that calls a Python function fails as expressionError (the CLI has no Python engine).

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `table` | `string` | yes | The local table to write into. |
| `rows` | `[{ field: value }]` | yes | The rows; a value is a string, a number, a boolean or null. A calculated field and an AutoNumber with a value are refused. |

Example:

```json
{
  "op": "rows.insert",
  "table": "Customers",
  "rows": [
    {
      "Name": "Ada",
      "Email": "ada@example.com",
      "Since": "2026-01-31"
    },
    {
      "Name": "Bruno",
      "Country": "Belgium"
    }
  ]
}
```

### macro.create

Create macro. Creates a macro from its items, the stored MacroDef.items: { k: 'action', action, args } (a name of the closed action catalogue, arguments as strings), { k: 'comment', text }, { k: 'group', name, items }, { k: 'if', branches: [{ cond, items }], else? } and { k: 'submacro', name, items }. Validated as the application validates a macro; unknown actions are refused. The base then holds active content (any macro does): BaseCraft asks to enable it when the file is opened, and the CLI never enables it.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | yes | The macro name. |
| `items` | `macro items` | yes | The stored items: { k: "action", action, args }, { k: "comment", text }, { k: "group", name, items }, { k: "if", branches, else? }, { k: "submacro", name, items }. |
| `description` | `string` | no | The description of the macro. |

Actions of the closed catalogue and their arguments (`args` of an `action` item; every value is a string):

| Action | Arguments |
| --- | --- |
| `ApplyFilter` | `WhereCondition` (required) |
| `Beep` |  |
| `CancelEvent` |  |
| `ClearMacroError` |  |
| `CloseDatabase` |  |
| `CopyObject` | `DestinationDatabase`, `NewName` (required), `SourceObjectType` (``, `table`, `query`, `form`, `report`, `macro`), `SourceObjectName` |
| `CloseWindow` | `ObjectType` (``, `table`, `query`, `form`, `report`, `macro`), `ObjectName` |
| `CancelRecordChange` |  |
| `CreateRecord` | `TableName` (required), `Alias`, `Values` |
| `EditRecord` | `Alias` |
| `ExitForEachRecord` |  |
| `ForEachRecord` | `TableName` (required), `WhereCondition`, `Alias` |
| `LogEvent` | `Description` (required) |
| `LookUpRecord` | `TableName` (required), `WhereCondition`, `Alias` |
| `SetReturnVar` | `Name` (required), `Value` (required) |
| `DeleteObject` | `ObjectType` (``, `table`, `query`, `form`, `report`, `macro`), `ObjectName` |
| `DeleteRecord` |  |
| `DisplayHourglassPointer` | `HourglassOn` (`yes`, `no`) |
| `Echo` | `EchoOn` (`yes`, `no`), `StatusBarText` |
| `EMailDatabaseObject` | `ObjectType` (`report`), `ObjectName` (required), `OutputFormat` (`pdf`), `To`, `Cc`, `Bcc`, `Subject`, `MessageText` |
| `ExportWithFormatting` | `ObjectType` (`table`, `query`), `ObjectName` (required), `OutputFormat` (`excel`), `OutputFile` |
| `FindRecord` | `FindWhat` (required), `Match` (`anywhere`, `whole`, `start`), `MatchCase` (`yes`, `no`), `Search` (`up`, `down`, `all`), `OnlyCurrentField` (`yes`, `no`), `FindFirst` (`yes`, `no`) |
| `FindNextRecord` |  |
| `GoToControl` | `ControlName` (required) |
| `GoToPage` | `PageNumber` (required), `Right`, `Down` |
| `GoToRecord` | `ObjectType` (``, `form`), `ObjectName`, `Record` (`previous`, `next`, `first`, `last`, `goTo`, `new`), `Offset` |
| `ImportExportSpreadsheet` | `TransferType` (`import`, `export`), `SpreadsheetType` (`excel`), `TableName` (required), `FileName` (required), `HasFieldNames` (`yes`, `no`) |
| `ImportExportText` | `TransferType` (`import`, `export`), `SpecificationName`, `TableName` (required), `FileName` (required), `HasFieldNames` (`yes`, `no`) |
| `MaximizeWindow` |  |
| `MinimizeWindow` |  |
| `MoveAndSizeWindow` | `Right`, `Down`, `Width`, `Height` |
| `LockNavigationPane` | `Lock` (`yes`, `no`) |
| `SetDisplayedCategories` | `Show` (`yes`, `no`), `Category` |
| `NavigateTo` | `Category`, `Group` |
| `MessageBox` | `Message` (required), `Beep` (`yes`, `no`), `Type` (`none`, `critical`, `warning`, `question`, `information`), `Title` |
| `OnError` | `GoTo` (`next`, `macroName`, `fail`), `MacroName` |
| `OpenForm` | `FormName` (required), `View` (`form`, `datasheet`, `design`), `WhereCondition`, `DataMode` (``, `add`, `edit`, `readOnly`), `WindowMode` (`normal`, `dialog`) |
| `OpenModule` | `ModuleName` (required), `ProcedureName` |
| `OpenQuery` | `QueryName` (required), `View` (`datasheet`, `design`), `DataMode` (``, `edit`, `readOnly`) |
| `OpenReport` | `ReportName` (required), `View` (`preview`, `print`, `design`), `WhereCondition` |
| `OpenTable` | `TableName` (required), `View` (`datasheet`, `design`), `DataMode` (``, `edit`, `readOnly`) |
| `PrintObject` |  |
| `PrintOut` | `PrintRange` (`all`, `selection`, `pages`), `PageFrom`, `PageTo`, `PrintQuality` (`high`, `medium`, `low`, `draft`), `Copies`, `CollateCopies` (`yes`, `no`) |
| `PrintPreview` |  |
| `Quit` |  |
| `RaiseError` | `ErrorNumber`, `ErrorDescription` |
| `RefreshRecord` |  |
| `RemoveFilterSort` |  |
| `RenameObject` | `NewName` (required), `ObjectType` (``, `table`, `query`, `form`, `report`, `macro`), `OldName` |
| `RepaintObject` | `ObjectType` (``, `table`, `query`, `form`, `report`, `macro`), `ObjectName` |
| `RestoreWindow` |  |
| `RemoveAllTempVars` |  |
| `RemoveTempVar` | `Name` (required) |
| `Requery` | `ControlName` |
| `RunCode` | `FunctionName` (required) |
| `RunDataMacro` | `MacroName` (required), `Parameters` |
| `RunMacro` | `MacroName` (required), `RepeatCount`, `RepeatExpression` |
| `RunMenuCommand` | `Command` (required) (`selectRecord`, `copy`, `paste`, `print`, `printSelection`, `undo`, `saveRecord`, `deleteRecord`, `removeFilterSort`, `findNext`, `goToFirst`, `goToLast`, `goToNext`, `goToPrevious`, `goToNew`) |
| `RunSQL` | `SQLStatement` (required) |
| `RunSavedImportExport` | `SavedImportExportName` (required) |
| `SaveObject` | `ObjectType` (``, `table`, `query`, `form`, `report`, `macro`), `ObjectName` |
| `SaveRecord` |  |
| `SearchForRecord` | `ObjectType` (``, `form`), `ObjectName`, `Record` (`previous`, `next`, `first`, `last`), `WhereCondition` (required) |
| `SelectObject` | `ObjectType` (`table`, `query`, `form`, `report`, `macro`), `ObjectName`, `InDatabaseWindow` (`yes`, `no`) |
| `SetField` | `Name` (required), `Value` (required) |
| `SetFilter` | `WhereCondition`, `ControlName` |
| `SetLocalVar` | `Name` (required), `Expression` (required) |
| `SetOrderBy` | `OrderBy`, `ControlName` |
| `SetProperty` | `ControlName`, `Property` (`enabled`, `visible`, `locked`, `left`, `top`, `width`, `height`, `foreColor`, `backColor`, `caption`, `value`), `Value` |
| `SetTempVar` | `Name` (required), `Expression` (required) |
| `SetValue` | `Item` (required), `Expression` (required) |
| `SetWarnings` | `WarningsOn` (`yes`, `no`) |
| `ShowAllRecords` |  |
| `SingleStep` |  |
| `StopAllMacros` |  |
| `StopMacro` |  |
| `UndoRecord` |  |

Example:

```json
{
  "op": "macro.create",
  "name": "Welcome",
  "items": [
    {
      "k": "action",
      "action": "MessageBox",
      "args": {
        "Message": "Welcome",
        "Title": "Hello"
      }
    }
  ]
}
```

### module.create

Create Python module. Creates a Python module holding the source in code. The name must be a Python identifier that is not a Python keyword (letters, digits, underscore; no dot or space) and not already used by another module (case-insensitive). The source is stored as written and is NOT syntax-checked: basecraft-cli has no Python engine, and BaseCraft shows a syntax error when the module is opened. Its exported functions (public, top-level def or async def, names not starting with _) are listed from the source so that form and report events can call them as =Name(...). BaseCraft recomputes this list when the module is saved in the editor. The base then holds active content (any module does): BaseCraft asks to enable it when the file is opened, and the CLI never enables it.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | yes | The module name, a Python identifier. |
| `code` | `string` | yes | The Python source. |
| `description` | `string` | no | The description of the module. |

Example:

```json
{
  "op": "module.create",
  "name": "Helpers",
  "code": "def double(x):\n    return x * 2\n"
}
```

### resource.add

Add a shared image. Adds a PNG, JPEG, GIF or WebP image (at most 1 MB, checked by its signature, not its extension) from a path to the base's shared image gallery. name defaults to the file's base name without extension; a taken name becomes 'name (2)'. A form or report then draws it with { PictureType: 'shared', Picture: name }.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string` | yes | The path of a PNG, JPEG, GIF or WebP image, 1 MB at most. |
| `name` | `string` | no | The name in the gallery (default: the file's base name). |

Example:

```json
{
  "op": "resource.add",
  "file": "logo.png",
  "name": "Logo"
}
```

### Design properties

The keys allowed in `props` of a form or report document (`doc.props`), of a section and of a control, with the values stored as written. A key that is not listed is refused, and so is a listed one on an object it does not apply to. Event properties (`OnOpen`, `OnClick`...) take the name of a macro created earlier in the script, `Macro.Submacro`, `{ "embedded": macro }` or `=PythonFunction(...)`. The designers also store, outside this list: in a document `Theme`, `Layouts`, `IgnoreErrors`, `grouping`, `pageSetup`, `columns`, in a section `IgnoreErrors`, in a control `FormatConditions`, `PageIndex`, `PageProps`, `LayoutID`, `IgnoreErrors`.

| Property | Values | Applies to |
| --- | --- | --- |
| `Caption` | `text` | form, report, page, label, commandButton, toggleButton, optionGroup, tabControl |
| `PageIndex` | `number 0..` | page |
| `DefaultView` | `single|continuous|datasheet` | form |
| `AllowFormView` | `true|false` | form |
| `AllowDatasheetView` | `true|false` | form |
| `AllowLayoutView` | `true|false` | form, report |
| `NavigationButtons` | `true|false` | form |
| `NavigationCaption` | `text` | form |
| `DividingLines` | `true|false` | form |
| `Width` | `number (twips)` | form, report, emptyCell, every control |
| `GridX` | `number 1..16` | form, report |
| `GridY` | `number 1..16` | form, report |
| `Visible` | `true|false` | page, every section, every control |
| `TripleState` | `true|false` | checkBox |
| `MultiRow` | `true|false` | tabControl |
| `TabFixedWidth` | `number (twips)` | tabControl |
| `TabFixedHeight` | `number (twips)` | tabControl |
| `Style` | `tabs|buttons|none` | tabControl |
| `Format` | `text` | textBox, comboBox |
| `ShowDatePicker` | `forDates|never` | textBox |
| `DecimalPlaces` | `auto|0|1|2|3|4|5|6|7|8|9|10|11|12|13|14|15` | textBox, comboBox |
| `ColumnCount` | `number 1..20` | comboBox, listBox |
| `ColumnWidths` | `text` | comboBox, listBox |
| `ColumnHeads` | `true|false` | comboBox, listBox |
| `ListRows` | `number 1..255` | comboBox |
| `ListWidth` | `number (twips)` | comboBox |
| `SeparatorCharacters` | `text` | comboBox |
| `ColumnWidth` | `number (twips)` | textBox, checkBox, optionGroup, comboBox, listBox |
| `ColumnOrder` | `number 1..` | textBox, checkBox, optionGroup, comboBox, listBox |
| `BackStyle` | `normal|transparent` | emptyCell, label, textBox, comboBox, listBox, optionGroup, commandButton, toggleButton, rectangle, image, subform, navigationControl |
| `BackColor` | `color` | emptyCell, every section, label, textBox, comboBox, listBox, optionGroup, commandButton, toggleButton, rectangle, image, subform, navigationControl, tabControl |
| `AlternateBackColor` | `color` | detail, groupHeader, groupFooter |
| `BorderStyle` | `transparent|solid|dashed|dotted` | label, textBox, checkBox, comboBox, listBox, optionGroup, rectangle, line, image, subform, attachment, commandButton |
| `SpecialEffect` | `flat|raised|sunken|etched|shadowed|chiseled` | label, textBox, comboBox, listBox, optionGroup, rectangle, image, subform, attachment, commandButton |
| `BorderWidth` | `number 0..6` | label, textBox, checkBox, comboBox, listBox, optionGroup, rectangle, line, image, subform, attachment, commandButton |
| `BorderColor` | `color` | label, textBox, checkBox, comboBox, listBox, optionGroup, rectangle, line, image, subform, attachment, commandButton |
| `Shape` | `rounded|rectangle` | commandButton |
| `HoverColor` | `color` | commandButton |
| `PressedColor` | `color` | commandButton |
| `HoverForeColor` | `color` | commandButton |
| `PressedForeColor` | `color` | commandButton |
| `GridlineStyleTop` | `transparent|solid|dashed|dotted` | emptyCell, label, textBox, checkBox, optionGroup, optionButton, comboBox, listBox, commandButton, subform, image, rectangle, tabControl, toggleButton, navigationControl, chart, attachment |
| `GridlineWidthTop` | `number 0..6` | emptyCell, label, textBox, checkBox, optionGroup, optionButton, comboBox, listBox, commandButton, subform, image, rectangle, tabControl, toggleButton, navigationControl, chart, attachment |
| `TopMargin` | `number (twips)` | label, textBox, comboBox, listBox |
| `TopPadding` | `number (twips)` | emptyCell, every control |
| `GridlineStyleBottom` | `transparent|solid|dashed|dotted` | emptyCell, label, textBox, checkBox, optionGroup, optionButton, comboBox, listBox, commandButton, subform, image, rectangle, tabControl, toggleButton, navigationControl, chart, attachment |
| `GridlineWidthBottom` | `number 0..6` | emptyCell, label, textBox, checkBox, optionGroup, optionButton, comboBox, listBox, commandButton, subform, image, rectangle, tabControl, toggleButton, navigationControl, chart, attachment |
| `BottomMargin` | `number (twips)` | label, textBox, comboBox, listBox |
| `BottomPadding` | `number (twips)` | emptyCell, every control |
| `GridlineStyleLeft` | `transparent|solid|dashed|dotted` | emptyCell, label, textBox, checkBox, optionGroup, optionButton, comboBox, listBox, commandButton, subform, image, rectangle, tabControl, toggleButton, navigationControl, chart, attachment |
| `GridlineWidthLeft` | `number 0..6` | emptyCell, label, textBox, checkBox, optionGroup, optionButton, comboBox, listBox, commandButton, subform, image, rectangle, tabControl, toggleButton, navigationControl, chart, attachment |
| `LeftMargin` | `number (twips)` | label, textBox, comboBox, listBox |
| `LeftPadding` | `number (twips)` | emptyCell, every control |
| `GridlineStyleRight` | `transparent|solid|dashed|dotted` | emptyCell, label, textBox, checkBox, optionGroup, optionButton, comboBox, listBox, commandButton, subform, image, rectangle, tabControl, toggleButton, navigationControl, chart, attachment |
| `GridlineWidthRight` | `number 0..6` | emptyCell, label, textBox, checkBox, optionGroup, optionButton, comboBox, listBox, commandButton, subform, image, rectangle, tabControl, toggleButton, navigationControl, chart, attachment |
| `RightMargin` | `number (twips)` | label, textBox, comboBox, listBox |
| `RightPadding` | `number (twips)` | emptyCell, every control |
| `GridlineColor` | `color` | emptyCell, label, textBox, checkBox, optionGroup, optionButton, comboBox, listBox, commandButton, subform, image, rectangle, tabControl, toggleButton, navigationControl, chart, attachment |
| `HorizontalAnchor` | `left|right|both` | every control |
| `VerticalAnchor` | `top|bottom|both` | every control |
| `ForeColor` | `color` | label, textBox, comboBox, listBox, commandButton, toggleButton, tabControl |
| `FontName` | `font` | label, textBox, comboBox, listBox, commandButton, toggleButton, tabControl |
| `FontSize` | `number 6..72` | label, textBox, comboBox, listBox, commandButton, toggleButton, tabControl |
| `FontWeight` | `normal|bold` | label, textBox, comboBox, listBox, commandButton, toggleButton, tabControl |
| `FontItalic` | `true|false` | label, textBox, comboBox, listBox, commandButton, toggleButton, tabControl |
| `FontUnderline` | `true|false` | label, textBox, comboBox, listBox, commandButton, toggleButton, tabControl |
| `TextAlign` | `general|left|center|right` | label, textBox, comboBox |
| `CanGrow` | `true|false` | formHeader, detail, formFooter, reportHeader, groupHeader, groupFooter, reportFooter, textBox, subform |
| `CanShrink` | `true|false` | formHeader, detail, formFooter, reportHeader, groupHeader, groupFooter, reportFooter, textBox, subform |
| `KeepTogether` | `true|false` | formHeader, detail, formFooter, reportHeader, groupHeader, groupFooter, reportFooter |
| `RepeatSection` | `true|false` | groupHeader |
| `ForceNewPage` | `none|before|after|beforeAndAfter` | formHeader, detail, formFooter, reportHeader, groupHeader, groupFooter, reportFooter |
| `PageHeader` | `allPages|notWithReportHeader|notWithReportFooter|notWithBoth` | report |
| `PageFooter` | `allPages|notWithReportHeader|notWithReportFooter|notWithBoth` | report |
| `NewRowOrCol` | `none|before|after|beforeAndAfter` | detail, groupHeader, groupFooter |
| `GrpKeepTogether` | `perColumn|perPage` | report |
| `RunningSum` | `no|overGroup|overAll` | textBox |
| `HideDuplicates` | `true|false` | textBox |
| `RecordSource` | `recordSource` | form, report |
| `RecordsetType` | `dynaset|dynasetInconsistent|snapshot` | form |
| `Filter` | `text` | form, report |
| `FilterOnLoad` | `true|false` | form, report |
| `OrderBy` | `text` | form, report |
| `OrderByOnLoad` | `true|false` | form, report |
| `DataEntry` | `true|false` | form |
| `AllowAdditions` | `true|false` | form |
| `AllowDeletions` | `true|false` | form |
| `AllowEdits` | `true|false` | form |
| `AllowFilters` | `true|false` | form |
| `ControlSource` | `controlSource` | textBox, checkBox, optionGroup, comboBox, listBox, toggleButton, attachment |
| `InputMask` | `text` | textBox |
| `TextFormat` | `auto|plain|rich` | textBox |
| `RowSourceType` | `tableQuery|valueList` | comboBox, listBox |
| `RowSource` | `rowSource` | comboBox, listBox |
| `InheritValueList` | `true|false` | comboBox, listBox |
| `BoundColumn` | `number 1..20` | comboBox, listBox |
| `LimitToList` | `true|false` | comboBox |
| `DefaultValue` | `expression` | textBox, checkBox, optionGroup, comboBox, listBox, toggleButton |
| `ValidationRule` | `criteria` | textBox, checkBox, optionGroup, comboBox, listBox, toggleButton |
| `ValidationText` | `text` | textBox, checkBox, optionGroup, comboBox, listBox, toggleButton |
| `Enabled` | `true|false` | page, textBox, checkBox, optionGroup, comboBox, listBox, toggleButton, optionButton, commandButton, subform, attachment, tabControl |
| `Locked` | `true|false` | textBox, checkBox, optionGroup, comboBox, listBox, toggleButton, subform, attachment |
| `AutoExpand` | `true|false` | comboBox |
| `OptionValue` | `number` | optionButton, checkBox, toggleButton |
| `HyperlinkAddress` | `text` | label, commandButton, image |
| `HyperlinkSubAddress` | `text` | label, commandButton, image |
| `NavigationTargets` | `textList` | navigationControl |
| `SourceObject` | `objectName` | subform |
| `LinkMasterFields` | `fieldList` | subform, chart |
| `LinkChildFields` | `fieldList` | subform, chart |
| `RecordSelectors` | `true|false` | form |
| `ScrollBars` | `neither|horizontal|vertical|both` | form |
| `AutoResize` | `true|false` | form |
| `FitToScreen` | `true|false` | form |
| `AutoCenter` | `true|false` | form |
| `BorderStyle` | `none|thin|sizable|dialog` | form |
| `ControlBox` | `true|false` | form |
| `MinMaxButtons` | `none|min|max|both` | form |
| `Moveable` | `true|false` | form |
| `CloseButton` | `true|false` | form |
| `PopUp` | `true|false` | form |
| `Modal` | `true|false` | form |
| `Cycle` | `allRecords|currentRecord|currentPage` | form |
| `Left` | `number (twips)` | emptyCell, every control |
| `Top` | `number (twips)` | emptyCell, every control |
| `Height` | `number (twips)` | emptyCell, every section, every control |
| `PictureType` | `embedded|shared|linked` | form, report, page, image, commandButton |
| `Picture` | `picture` | form, report, page, image, commandButton |
| `PictureTiling` | `true|false` | form, report, image |
| `SizeMode` | `clip|stretch|zoom` | image |
| `PictureAlignment` | `topLeft|topRight|center|bottomLeft|bottomRight|formCenter` | form, report, image |
| `PictureSizeMode` | `clip|stretch|zoom|stretchH|stretchV` | form, report |
| `LineSlant` | `true|false` | line |
| `Pages` | `textList` | tabControl |
| `Name` | `text` | page, emptyCell, every control |
| `LabelName` | `text` | textBox, comboBox, listBox, checkBox, toggleButton |
| `Tag` | `text` | form, report, emptyCell, every section, every control |
| `KeyPreview` | `true|false` | form |
| `TabStop` | `true|false` | textBox, checkBox, optionGroup, comboBox, listBox, toggleButton, commandButton, subform |
| `EnterKeyBehavior` | `default|newLine` | textBox |
| `Default` | `true|false` | commandButton |
| `Cancel` | `true|false` | commandButton |
| `TabIndex` | `number 0..` | textBox, checkBox, optionGroup, comboBox, listBox, toggleButton, commandButton, subform, tabControl |
| `ControlTipText` | `text` | page, every control |
| `MultiSelect` | `none|simple|extended` | listBox |
| `StatusBarText` | `text` | page, textBox, checkBox, optionGroup, comboBox, listBox, toggleButton, commandButton |
| `AutoTab` | `true|false` | textBox |
| `OnOpen` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, report |
| `OnLoad` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, report |
| `OnCurrent` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `OnClose` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, report |
| `BeforeInsert` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `AfterInsert` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `BeforeUpdate` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, textBox, checkBox, optionGroup, comboBox, listBox, toggleButton, optionButton |
| `AfterUpdate` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, textBox, checkBox, optionGroup, comboBox, listBox, toggleButton, optionButton |
| `OnDirty` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, textBox, comboBox |
| `OnUndo` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, textBox, comboBox |
| `OnDelete` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `BeforeDelConfirm` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `AfterDelConfirm` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `OnClick` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, label, textBox, comboBox, listBox, checkBox, optionGroup, optionButton, commandButton, toggleButton, image, tabControl, chart |
| `OnDblClick` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, label, textBox, comboBox, listBox, checkBox, optionGroup, optionButton, commandButton, toggleButton, image, tabControl, chart |
| `OnEnter` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | textBox, checkBox, optionGroup, comboBox, listBox, toggleButton, commandButton, optionButton, subform |
| `OnExit` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | textBox, checkBox, optionGroup, comboBox, listBox, toggleButton, commandButton, optionButton, subform |
| `OnGotFocus` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, textBox, checkBox, comboBox, listBox, commandButton, toggleButton, optionButton |
| `OnLostFocus` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, textBox, checkBox, comboBox, listBox, commandButton, toggleButton, optionButton |
| `OnChange` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | textBox, comboBox, tabControl |
| `OnNotInList` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | comboBox |
| `OnKeyDown` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, textBox, checkBox, comboBox, listBox, commandButton, toggleButton, optionButton, tabControl |
| `OnKeyUp` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, textBox, checkBox, comboBox, listBox, commandButton, toggleButton, optionButton, tabControl |
| `OnKeyPress` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, textBox, comboBox, listBox, checkBox, toggleButton, optionButton, commandButton |
| `OnMouseDown` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, label, textBox, comboBox, listBox, checkBox, optionGroup, optionButton, commandButton, toggleButton, image, tabControl, chart, rectangle |
| `OnMouseUp` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, label, textBox, comboBox, listBox, checkBox, optionGroup, optionButton, commandButton, toggleButton, image, tabControl, chart, rectangle |
| `OnMouseMove` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, label, textBox, comboBox, listBox, checkBox, optionGroup, optionButton, commandButton, toggleButton, image, tabControl, chart, rectangle |
| `OnMouseWheel` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `OnTimer` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `TimerInterval` | `number 0..2147483647` | form |
| `OnResize` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `OnUnload` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `OnActivate` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `OnDeactivate` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `OnApplyFilter` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `OnFilter` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form |
| `OnNoData` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | report |
| `OnPage` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | report |
| `OnError` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | form, report |
| `OnFormat` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | reportHeader, pageHeader, groupHeader, detail, groupFooter, pageFooter, reportFooter |
| `OnPrint` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | reportHeader, pageHeader, groupHeader, detail, groupFooter, pageFooter, reportFooter |
| `OnRetreat` | `macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)` | reportHeader, groupHeader, detail, groupFooter, reportFooter |
| `ChartType` | `columnClustered|columnStacked|columnStacked100|barClustered|barStacked|barStacked100|line|lineStacked|lineStacked100|area|areaStacked|areaStacked100|pie|radar|radarFilled|combo|doughnut|arc|scatter|bubble|boxWhisker|funnel|pareto|waterfall|wordCloud` | chart |
| `HasTitle` | `true|false` | chart |
| `ChartTitle` | `text` | chart |
| `HasLegend` | `true|false` | chart |
| `LegendPosition` | `top|bottom|left|right` | chart |
| `HasAxisTitles` | `true|false` | chart |
| `AxisTitleX` | `text` | chart |
| `AxisTitleY` | `text` | chart |
| `AxisSecTitle` | `text` | chart |
| `ChartBackStyle` | `normal|transparent` | chart |
| `ChartBackColor` | `color` | chart |
| `ChartBorderStyle` | `transparent|solid|dashed|dotted` | chart |
| `ChartBorderWidth` | `number 0..6` | chart |
| `ChartBorderColor` | `color` | chart |
| `LegendFontColor` | `color` | chart |
| `LegendFontName` | `font` | chart |
| `LegendFontSize` | `number 6..72` | chart |
| `TitleFontName` | `font` | chart |
| `TitleFontColor` | `color` | chart |
| `TitleFontSize` | `number 6..72` | chart |
| `HasSubtitle` | `true|false` | chart |
| `Subtitle` | `text` | chart |
| `SubtitleFontColor` | `color` | chart |
| `SubtitleFontSize` | `number 6..72` | chart |
| `ChartGridlines` | `true|false` | chart |
| `AxisXFontName` | `font` | chart |
| `AxisXFontColor` | `color` | chart |
| `AxisXFontSize` | `number 6..72` | chart |
| `AxisRange` | `auto|manual` | chart |
| `AxisMin` | `number` | chart |
| `AxisMax` | `number` | chart |
| `AxisFormat` | `text` | chart |
| `AxisUnits` | `none|hundreds|thousands|millions|billions` | chart |
| `AxisFontName` | `font` | chart |
| `AxisFontColor` | `color` | chart |
| `AxisFontSize` | `number 6..72` | chart |
| `AxisSecRange` | `auto|manual` | chart |
| `AxisSecMin` | `number` | chart |
| `AxisSecMax` | `number` | chart |
| `AxisSecFormat` | `text` | chart |
| `AxisSecUnits` | `none|hundreds|thousands|millions|billions` | chart |
| `AxisSecFontName` | `font` | chart |
| `AxisSecFontColor` | `color` | chart |
| `AxisSecFontSize` | `number 6..72` | chart |
| `DoughnutHoleSize` | `number 20..90` | chart |
| `BubbleMaxSize` | `number 10..100` | chart |
| `WaterfallIncreaseColor` | `color` | chart |
| `WaterfallDecreaseColor` | `color` | chart |
| `WaterfallTotalColor` | `color` | chart |
| `WaterfallShowTotal` | `true|false` | chart |
| `MultiValues` | `multiValues` | comboBox, listBox |
| `ChartSource` | `chart` | chart |
| `ChartAxis` | `chart` | chart |
| `ChartDateGroup` | `none|year|quarter|month|day` | chart |
| `ChartLegend` | `text` | chart |
| `ChartSort` | `none|valueDesc|valueAsc|nameAsc|nameDesc` | chart |
| `ChartTop` | `number 0..1000` | chart |
| `ChartValues` | `chart` | chart |
| `ChartSeries` | `chart` | chart |

<!-- reference:end -->

## Results and error codes

Without `--json`, a refusal is one sentence on standard error, preceded by the operation: `op #3 rows.insert: row #41, field "D", value "31/01/2026": This is not a valid date. Expected a date as YYYY-MM-DD or YYYY-MM-DD hh:mm.` Rows are counted from 0, as operations are.

With `--json` standard output holds one object, and standard error stays empty:

```json
{ "ok": false, "code": "row.invalidDate", "index": 3, "op": "rows.insert",
  "message": "row #41, field \"D\", value \"31/01/2026\": This is not a valid date. Expected a date as YYYY-MM-DD or YYYY-MM-DD hh:mm.",
  "details": { "row": 41, "field": "D", "value": "\"31/01/2026\"" } }
```

A script can also succeed with **warnings** (`"warnings": [...]` in the JSON, `warning: ...` lines on standard error): a property of the catalogue that does not apply to its control is stored and has no effect (a document an older version of BaseCraft or script wrote is read back, not refused; a key that is in no catalogue is still refused, unless the document is a stored definition read back and the operation says so with `"readBack": true`: its unknown property keys are then kept with a warning, as the application keeps them), and the leftovers of a script that was stopped (`NAME.cli-tmp` and its journal) were removed before the run.

`code` is stable and is what a program should test; `message` is one sentence in the language of the run; `details` holds the values the sentence is made of. A success is `{ "ok": true, "applied": 10, "activeContent": false }`; `activeContent` tells that the base now holds macros or modules. A usage error is `{ "ok": false, "code": "fileNotFound", "message": "..." }` with exit code 2. `index` is `-1` when the refusal is not about an operation (the base is in use, for instance).

Codes of a refusal (exit code 1):

| Code | Meaning |
| --- | --- |
| `unknownKey`, `unknownKeyNear` | A key that is not known (the second code: with the nearest known key in `details.suggestion`). `details`: `key`, `where`. |
| `unknownOp`, `unknownOpNear` | An operation that does not exist. |
| `missingKey` | A required parameter is absent. |
| `wrongType` | A value of the wrong type; `details`: `key`, `expected`, `value`. |
| `notOneOf` | A value that is not in the list of the property; `details.list`. |
| `notObject` | An entry that should be an object. |
| `fieldInvalid` | A field property with a value that cannot be stored. |
| `design.nameEmpty`, `design.nameInvalid`, `design.fieldNameEmpty`, `design.fieldNameInvalid`, `design.reservedName`, `design.reservedFieldName`, `design.nameDuplicate`, `design.noFields`, `design.autoNumberMultiple`, `design.autoNumberNotPrimaryKey`, `design.shortTextSize`, `design.decimalPrecision`, `design.invalidExpression`, `design.invalidMask`, `design.validationTextSize`, `design.invalidIndex` | The design of a table is refused; `details`: `table`, `field`. The sentence is the application's own. |
| `objectExists`, `objectNameInvalid` | A name already used, or not valid, for a table, query, form, report, macro, module or image. |
| `tableNotFound`, `fieldNotFound`, `tableExternal`, `tableNotWritable` | A table or field that does not exist, a linked table (it cannot be changed from here), a table that rows cannot be written to. |
| `relationFieldCount`, `relation.fieldsMismatch`, `relation.typesMismatch`, `relation.parentNotUnique`, `relation.readOnly`, `relation.nameExists`, `relation.nameInvalid`, `relation.duplicate`, `relation.violations` | A relation that cannot be created. |
| `queryNotSupported`, `invalidQuery.<reason>`, `queryBind.<reason>`, `notSelectQuery` | A query that is refused: action and crosstab queries are not supported; the others are the application's own reasons (`invalidQuery.unexpectedEnd`, `queryBind.unknownSource`, `queryBind.circular`...). |
| `recordSourceRequired`, `recordSourceShape`, `recordSourceNotFound`, `recordSourceInDoc`, `docRequired`, `docOnlyWithDoc`, `designShape`, `sectionNotFor`, `pictureNotInGallery`, `propNotForTarget` | A form or report document that is refused. |
| `controlSourceUnknown`, `controlFieldUnknown`, `controlExpressionInvalid`, `controlIssue` | A control whose source or expression the designers would flag: a field that does not exist, an expression that does not read (the reason is the application's own: unknown function, unclosed bracket...). |
| `chartTooMany`, `chartNeedsField`, `chartSeriesField`, `chartEmptyName`, `chartFieldNotInSource`, `chartFormat` | A chart control that is refused; the message names the control. The other chart refusals are `wrongType` and `notOneOf`, with the control as their place. |
| `event`, `macro` | An event property or a macro that is refused: an unknown event, an event that does not apply, a macro or function that does not exist, an invalid macro (the sentences are the application's own); the message names the path. |
| `notAFile`, `imageTooLarge`, `cannotRead`, `notAnImage` | `resource.add`: the file. |
| `row.invalidNumber`, `row.outOfRange`, `row.invalidDate`, `row.tooLong`, `row.required`, `row.zeroLength`, `row.duplicate`, `row.readOnly`, `row.validation`, `row.expressionError`, `row.noParent`, `row.notInList`, `row.mask`, `row.related`, `row.calculated`, `row.failed`, `rowFieldNotFound`, `rowFieldNear`, `rowValueType` | A row of `rows.insert` that is refused, with the row, the field and the value as sent (`details`). The reason is the application's own, with the format that was expected. |
| `baseReadOnly` | The file is read-only: refused before anything runs. |
| `baseInUse`, `baseInUseScript`, `baseInUseStale`, `baseWaited`, `cannotLock` | The database is held by BaseCraft (`baseInUse`) or by another script (`baseInUseScript`), or the lock looks stale (see below). |
| `baseChangedDuringRun`, `baseReplaceFailed`, `integrityFailed` | Another program took the database while the script ran; the result could not replace it; the result failed SQLite's integrity check (after a long run, or when the leftovers of a stopped script were found) and was not used. |
| `file.<reason>`, `refused`, `internal` | The file is not a BaseCraft database of this version; any other refusal; an unexpected error (a bug: please report it). |

Codes of a usage error (exit code 2): `usage`, `fileNotFound`, `badExtension`, `cannotReadScript`, `invalidJson`, `scriptNotArray`, `opNeedsOp`, `scriptEncoding`, `unknownCommand`, `badLanguage`, `usageWait`.

## While BaseCraft has the database open

The script locks the database for its whole run, as BaseCraft does, and keeps the lock alive: BaseCraft opens the file read-only meanwhile and says who holds it.

* A database that BaseCraft (or another script) already holds is refused **at the start**, with the name of the holder and whether it is the application or another script (`baseInUse`, `baseInUseScript`). `--wait SECONDS` waits for it instead. A lock of this computer whose process no longer exists (a script that was killed) is taken over at once.
* A read-only file is refused at the start (`baseReadOnly`).
* A script killed in the middle leaves `NAME.cli-tmp` and its journal: the next run recovers the base first, removes them (and says so in a warning) and checks the result with SQLite's `quick_check` before it replaces the base when the run was long or leftovers were found.
* If another program takes the lock during the run, the script stops at once, writes nothing and says so (`baseChangedDuringRun`).
* If, at the very end, a program holds the file open and it cannot be replaced, the script tries for a few seconds, then keeps the finished result beside it as `NAME.script-result.basecraft` and tells you (`baseReplaceFailed`): close the other program and replace the file by that one. Nothing is lost.

## Speed and progress

The temporary copy is not synced at each operation (it is flushed once, before it replaces the base): `rows.insert` writes all its rows in one transaction, not one commit per row: 100,000 rows of a table of six fields take about ten seconds. Creating many tables is slower. Long work reports progress on **standard error**, one line every two seconds (`rows.insert Orders: 42451/100000 rows`, or `1200/5000 operations` for many small operations); standard output stays clean for `--json`. `--quiet` turns the lines off.

## Use it from PowerShell, bash and an AI agent

**PowerShell** (Windows PowerShell 5 writes UTF-16 with `>`, which `script` reads; PowerShell 7 writes UTF-8 without a mark):

```powershell
$ops = @(
  @{ op = 'table.create'; name = 'Notes'; fields = @(@{ name = 'ID'; type = 'autoNumber' }, @{ name = 'Text'; type = 'longText' }) },
  @{ op = 'rows.insert'; table = 'Notes'; rows = @(@{ Text = 'hello' }) }
)
$OutputEncoding = [System.Text.UTF8Encoding]::new()   # what PowerShell 5 pipes to a program (ASCII by default)
ConvertTo-Json -Depth 10 -InputObject $ops | basecraft-cli script - notes.basecraft --json
if ($LASTEXITCODE -ne 0) { throw "script refused" }
```

(`ConvertTo-Json` turns a single-element array into an object: keep the `-InputObject` form.)

**bash**:

```bash
basecraft-cli new notes.basecraft
echo '[{"op":"table.create","name":"Notes","fields":[{"name":"ID","type":"autoNumber"}]}]' | basecraft-cli script - notes.basecraft
BASECRAFT_LANG=fr basecraft-cli script spec.json notes.basecraft   # messages in French
```

**An AI agent** needs three things: what exists (`basecraft-cli commands`, `basecraft-cli describe table.create`: the same facts as `help`, as JSON, with every property and its values), a result it can parse (`--json`: `code`, `message`, `details`, `index`) and a safe failure (all or nothing, so it can correct the script and run it again from the start). A typical loop:

```bash
basecraft-cli describe form.create            # the contract, once
basecraft-cli new app.basecraft
basecraft-cli script spec.json app.basecraft --json
# on { "ok": false, "code": "unknownKeyNear", "details": { "key": "Visibel", "suggestion": "Visible" } } fix the key and run again
```

## Repairing a damaged database

`basecraft-cli repair FILE.basecraft [--out NEW.basecraft]` saves what can still be read of a damaged database into a **new** file (beside the damaged one, or `--out`) and tells
what was lost: for each table the rows saved and the rows lost, then the objects, pictures and attachments lost. The damaged file is never changed. With `--json` the answer
is `{ "ok": true, "complete": false, "target": "...", "report": { ... }, "problems": [ ... ] }`. The exit code is `0` when everything was read, `3` when the new database was written
but some data is lost. The same repair is offered by the application (File > Open on a file it cannot read, Database Tools > Compact and Repair); see
[repair-and-copy-objects.md](repair-and-copy-objects.md).

## Limits

* Action and crosstab queries cannot be created (`query.create` takes `SELECT` and `UNION`); pass-through queries need a connector.
* `rows.insert` writes into local tables only, through the write layer of the application (conversions, defaults, Required, validation rules, unique indexes, enforced relations); input masks and Limit To List do not apply, as for any programmatic write. A rule that calls a Python function fails, as the command line has no Python engine.
* A Python module is stored as written and is not checked for syntax; BaseCraft shows the error when the module is opened.
* The program changes a database at the format of this version only; it never migrates. Open an older file in BaseCraft first.
* There is no operation to change or delete an object, or to read rows: the program creates.
