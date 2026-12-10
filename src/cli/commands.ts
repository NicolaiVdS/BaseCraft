export interface ArgSpec { name: string; type: string; required?: boolean; doc: string }
/** One operation of a script. `args` is the single description the key checks, `commands`, `describe` and `help` are made from. */
export interface CommandSpec { id: string; label: string; args: ArgSpec[]; description: string; example: Record<string, unknown> }
export interface CommandInfo extends CommandSpec { params: string }

/** `name: type; name?: type`, as `commands` has always shown the parameters. */
export const paramsText = (args: ArgSpec[]): string => args.map((a) => `${a.name}${a.required ? '' : '?'}: ${a.type}`).join('; ');

const SPECS: Omit<CommandSpec, 'example'>[] = [
  {
    id: 'table.create',
    label: 'Create a table',
    args: [
      { name: 'name', type: 'string', required: true, doc: 'The table name (1 to 64 characters, none of . ! [ ] or the grave accent, not starting with a space).' },
      { name: 'description', type: 'string', doc: 'The description of the table.' },
      { name: 'validationRule', type: 'string', doc: "The table's validation rule, a canonical expression naming fields of the table." },
      { name: 'validationText', type: 'string', doc: 'The message shown when the table validation rule is broken (255 characters at most).' },
      { name: 'indexes', type: '[{ name: string, fields: (string | { name: string, desc?: boolean })[], unique?: boolean }]', doc: 'The indexes of the Indexes dialog: several fields, or a named one; a one-field index is more simply the Indexed property of the field.' },
      { name: 'fields', type: '[{ name: string, type: autoNumber|shortText|longText|number|currency|dateTime|yesNo|hyperlink|attachment, ...field properties }]', required: true, doc: 'The fields, in order, with the properties listed under fieldProperties.' },
    ],
    description: 'Creates a table with its fields. Refused when the name is invalid or already taken, or when a field definition is invalid.',
  },
  {
    id: 'relation.create',
    label: 'Create a relation',
    args: [
      { name: 'parentTable', type: 'string', required: true, doc: 'The table holding the unique key.' },
      { name: 'parentFields', type: 'string[]', required: true, doc: 'The key fields of the parent table (1 to 10).' },
      { name: 'childTable', type: 'string', required: true, doc: 'The table holding the foreign key.' },
      { name: 'childFields', type: 'string[]', required: true, doc: 'The foreign key fields, as many as parentFields.' },
      { name: 'name', type: 'string', doc: 'The relation name (default ParentChild).' },
      { name: 'enforce', type: 'boolean', doc: 'Enforce referential integrity (default true).' },
      { name: 'cascadeUpdate', type: 'boolean', doc: 'Cascade Update Related Fields (default false).' },
      { name: 'cascadeDelete', type: 'boolean', doc: 'Cascade Delete Related Records (default false).' },
      { name: 'joinType', type: '1|2|3', doc: 'The join type of Access (default 1).' },
    ],
    description: 'Relates the parent fields (a unique key) to the child fields. Both tables must already exist. name defaults to ParentChild; enforce defaults to true, cascadeUpdate and cascadeDelete to false, joinType to 1. As in Access, the tables are not added to the Relationships window layout: open the window and click All Relationships to see them.',
  },
  {
    id: 'query.create',
    label: 'Create query',
    args: [
      { name: 'name', type: 'string', required: true, doc: 'The query name.' },
      { name: 'sql', type: 'string', required: true, doc: 'The SELECT or UNION statement.' },
      { name: 'description', type: 'string', doc: 'The description of the query.' },
    ],
    description: 'Creates a saved select or union query over local tables or other saved queries, validated as the application validates a save. Action (UPDATE, DELETE, INSERT, SELECT INTO) and crosstab (TRANSFORM) queries are refused, as are queries over missing tables or that refer to themselves.',
  },
  {
    id: 'form.create',
    label: 'Create form',
    args: [
      { name: 'name', type: 'string', required: true, doc: 'The form name.' },
      { name: 'layout', type: "'auto'|'doc'", required: true, doc: "'auto': the instant form of a record source; 'doc': the design document in doc." },
      { name: 'recordSource', type: "{ kind: 'table'|'query', name: string } | { kind: 'sql', sql: string }", doc: "Required with layout 'auto'; with 'doc' it goes inside doc." },
      { name: 'doc', type: 'design document', doc: "layout 'doc': { formatVersion: '1.0', recordSource, props, sections: [{ kind, height, props, controls: [{ kind, name, left, top, width, height, props, children? }] }] }; the properties allowed in props are listed under designProperties." },
      { name: 'description', type: 'string', doc: 'The description of the form.' },
      { name: 'readBack', type: 'boolean', doc: 'The document is a stored definition read back (a copy of an object of a base): the property keys this version does not know are kept with a warning instead of refused. Default false: a new script is checked strictly.' },
    ],
    description: "Creates a form: layout 'auto' (needs recordSource) is the application's instant form, a single column with a bound control and label per field; layout 'doc' takes a full design document in doc (its own recordSource, or null), validated as the application validates it, and every ControlSource must be a field of the record source or an expression (=...). Event properties (OnOpen, OnClick, ...) in a doc take a macro name, M.Sub or { embedded: macro } and are checked against the property sheet (the event must apply to that target); the macro must be created earlier in the same script. A Python handler =Name(...) (also =Name(1, 'x')) is accepted when exactly one module of the base, created earlier in the script (module.create) or already stored, defines the public top-level function Name; otherwise it is refused (not found, or defined by several modules). A built-in function name cannot be a handler. A chart control (kind 'chart', props ChartType, ChartSource, ChartAxis, ChartLegend, ChartValues: [{ field, agg }], ChartSeries: [{ field, name?, type?: column|line|area, secondary?, color? ... }], any ChartType) is refused when ChartType, an agg or a series type is unknown, a ChartSeries entry is malformed, a ChartValues entry has no field, or an axis, legend or value field is not in its source (ChartSource, else the document's record source); list them with basecraft-cli charts FILE.",
  },
  {
    id: 'report.create',
    label: 'Create report',
    args: [
      { name: 'name', type: 'string', required: true, doc: 'The report name.' },
      { name: 'layout', type: "'auto'|'doc'", required: true, doc: "'auto': the instant report of a record source; 'doc': the design document in doc." },
      { name: 'recordSource', type: "{ kind: 'table'|'query', name: string } | { kind: 'sql', sql: string }", doc: "Required with layout 'auto'; with 'doc' it goes inside doc." },
      { name: 'doc', type: 'design document', doc: "layout 'doc': as for form.create, with report sections; the properties allowed in props are listed under designProperties." },
      { name: 'lang', type: "'fr'|'en'", doc: "layout 'auto': the language of the generated texts (default en)." },
      { name: 'description', type: 'string', doc: 'The description of the report.' },
      { name: 'readBack', type: 'boolean', doc: 'The document is a stored definition read back (a copy of an object of a base): the property keys this version does not know are kept with a warning instead of refused. Default false: a new script is checked strictly.' },
    ],
    description: "Creates a report: layout 'auto' (needs recordSource) is the application's instant report, tabular with one column per field and its texts in lang (default en); layout 'doc' takes a full design document in doc, validated like form.create's. Event properties (OnOpen, OnClick, ...) in a doc take a macro name, M.Sub or { embedded: macro } and are checked against the property sheet (the event must apply to that target); the macro must be created earlier in the same script. A Python handler =Name(...) (also =Name(1, 'x')) is accepted when exactly one module of the base, created earlier in the script (module.create) or already stored, defines the public top-level function Name; otherwise it is refused (not found, or defined by several modules). A built-in function name cannot be a handler. A chart control (kind 'chart') is validated exactly as in form.create (same props; the link fields have no effect in a report); list them with basecraft-cli charts FILE.",
  },
  {
    id: 'rows.insert',
    label: 'Insert rows',
    args: [
      { name: 'table', type: 'string', required: true, doc: 'The local table to write into.' },
      { name: 'rows', type: '[{ field: value }]', required: true, doc: 'The rows; a value is a string, a number, a boolean or null. A calculated field and an AutoNumber with a value are refused.' },
    ],
    description: "Inserts rows into a local table through the application's write layer: conversions, default values, Required, validation rules, unique indexes and enforced relations apply as when a record is saved (input masks and Limit To List do not, as for any programmatic write). Text values are read in the canonical locale: numbers as 1234.5, dates as 2026-01-31 or 2026-01-31 14:30. An absent AutoNumber is numbered; a missing field takes its default. Refused, with the row and field, on the first row the application would refuse; linked tables are refused, and a validation rule or default value that calls a Python function fails as expressionError (the CLI has no Python engine).",
  },
  {
    id: 'macro.create',
    label: 'Create macro',
    args: [
      { name: 'name', type: 'string', required: true, doc: 'The macro name.' },
      { name: 'items', type: 'macro items', required: true, doc: 'The stored items: { k: "action", action, args }, { k: "comment", text }, { k: "group", name, items }, { k: "if", branches, else? }, { k: "submacro", name, items }.' },
      { name: 'description', type: 'string', doc: 'The description of the macro.' },
    ],
    description: "Creates a macro from its items, the stored MacroDef.items: { k: 'action', action, args } (a name of the closed action catalogue, arguments as strings), { k: 'comment', text }, { k: 'group', name, items }, { k: 'if', branches: [{ cond, items }], else? } and { k: 'submacro', name, items }. Validated as the application validates a macro; unknown actions are refused. The base then holds active content (any macro does): BaseCraft asks to enable it when the file is opened, and the CLI never enables it.",
  },
  {
    id: 'module.create',
    label: 'Create Python module',
    args: [
      { name: 'name', type: 'string', required: true, doc: 'The module name, a Python identifier.' },
      { name: 'code', type: 'string', required: true, doc: 'The Python source.' },
      { name: 'description', type: 'string', doc: 'The description of the module.' },
    ],
    description: "Creates a Python module holding the source in code. The name must be a Python identifier that is not a Python keyword (letters, digits, underscore; no dot or space) and not already used by another module (case-insensitive). The source is stored as written and is NOT syntax-checked: basecraft-cli has no Python engine, and BaseCraft shows a syntax error when the module is opened. Its exported functions (public, top-level def or async def, names not starting with _) are listed from the source so that form and report events can call them as =Name(...). BaseCraft recomputes this list when the module is saved in the editor. The base then holds active content (any module does): BaseCraft asks to enable it when the file is opened, and the CLI never enables it.",
  },
  {
    id: 'resource.add',
    label: 'Add a shared image',
    args: [
      { name: 'file', type: 'string', required: true, doc: 'The path of a PNG, JPEG, GIF or WebP image, 1 MB at most.' },
      { name: 'name', type: 'string', doc: "The name in the gallery (default: the file's base name)." },
    ],
    description: "Adds a PNG, JPEG, GIF or WebP image (at most 1 MB, checked by its signature, not its extension) from a path to the base's shared image gallery. name defaults to the file's base name without extension; a taken name becomes 'name (2)'. A form or report then draws it with { PictureType: 'shared', Picture: name }.",
  },
];

/** One working operation each, in an order that runs as one script (docs/command-line.md shows them; a test runs them). */
export const EXAMPLES: Record<string, Record<string, unknown>> = {
  'table.create': { op: 'table.create', name: 'Customers', validationRule: '[Name] <> ""', validationText: 'A customer needs a name.',
    indexes: [{ name: 'NameCountry', fields: ['Name', 'Country'], unique: false }],
    fields: [
      { name: 'ID', type: 'autoNumber' },
      { name: 'Name', type: 'shortText', size: 50, required: true },
      { name: 'Email', type: 'shortText', size: 100, indexed: 'yesNoDuplicates' },
      { name: 'Country', type: 'shortText', size: 30, defaultValue: '"France"' },
      { name: 'Since', type: 'dateTime', format: 'Short Date' },
    ] },
  'relation.create': { op: 'relation.create', parentTable: 'Customers', parentFields: ['ID'], childTable: 'Orders', childFields: ['CustomerID'], cascadeDelete: true },
  'query.create': { op: 'query.create', name: 'BigOrders', sql: 'SELECT ID, CustomerID, Total FROM Orders WHERE Total > 100', description: 'Orders above 100' },
  'form.create': { op: 'form.create', name: 'Customers', layout: 'auto', recordSource: { kind: 'table', name: 'Customers' } },
  'report.create': { op: 'report.create', name: 'Orders', layout: 'auto', recordSource: { kind: 'query', name: 'BigOrders' }, lang: 'en' },
  'rows.insert': { op: 'rows.insert', table: 'Customers', rows: [{ Name: 'Ada', Email: 'ada@example.com', Since: '2026-01-31' }, { Name: 'Bruno', Country: 'Belgium' }] },
  'macro.create': { op: 'macro.create', name: 'Welcome', items: [{ k: 'action', action: 'MessageBox', args: { Message: 'Welcome', Title: 'Hello' } }] },
  'module.create': { op: 'module.create', name: 'Helpers', code: 'def double(x):\n    return x * 2\n' },
  'resource.add': { op: 'resource.add', file: 'logo.png', name: 'Logo' },
};

export const COMMANDS: CommandInfo[] = SPECS.map((c) => ({ ...c, params: paramsText(c.args), example: EXAMPLES[c.id]! }));
