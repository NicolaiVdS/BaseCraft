// `help`, `--help`, `describe`: made from the same description as `commands` (commands.ts), with the properties and their values taken
// from the application's own catalogues (field properties, design properties, macro actions).
import { ACTIONS } from '../shared/macro/catalog';
import { CONTROL_KINDS, SECTION_KINDS } from '../shared/design/model';
import { PROPERTY_CATALOG, type PropertyDescriptor } from '../shared/design/properties';
import { COMMANDS, type CommandInfo } from './commands';
import { EXTRA_PROPS } from './design-keys';
import { FIELD_PROP_DOC, INDEX_DOC, LOOKUP_PROP_DOC, type ValueDoc } from './properties';

/** The commands of the program itself (the operations of a script are the COMMANDS). */
export const PROGRAM_COMMANDS: { name: string; usage: string; description: string }[] = [
  { name: 'new', usage: 'new FILE.basecraft', description: 'Creates an empty BaseCraft database. Refused when FILE exists.' },
  { name: 'script', usage: 'script SPEC.json|- FILE.basecraft', description: 'Applies the operations of a JSON script to a database, all or nothing: on the first refused operation the file is left as it was. SPEC "-" reads the script from standard input; UTF-8 (with or without a byte order mark) and UTF-16 files are read. The database is locked while the script runs.' },
  { name: 'repair', usage: 'repair FILE.basecraft [--out NEW.basecraft]', description: 'Saves what can be read of a damaged database into a NEW file (beside it, or --out) and tells exactly what was lost: rows saved and rows lost per table, objects lost. The damaged file is never changed. A report table, Recovery Errors, is in the new file when something is missing. Exit code 3: saved, but something is lost.' },
  { name: 'resources', usage: 'resources FILE.basecraft', description: 'Lists the shared images of the database as JSON.' },
  { name: 'charts', usage: 'charts FILE.basecraft', description: 'Lists the chart controls of the forms and reports as JSON.' },
  { name: 'attachments', usage: 'attachments FILE.basecraft TABLE FIELD [ROWID [--extract DIR]]', description: 'Lists the files of an Attachment field as JSON; --extract DIR writes them into DIR.' },
  { name: 'commands', usage: 'commands', description: 'Lists the operations a script may contain, with their parameters, as JSON.' },
  { name: 'describe', usage: 'describe OPERATION', description: 'Describes one operation as JSON: its parameters and, for table.create, form.create, report.create and macro.create, the properties and values they accept.' },
  { name: 'help', usage: 'help [COMMAND|OPERATION]', description: 'Prints this help, or the help of one command or operation (also: COMMAND --help).' },
];

export const OPTIONS: { option: string; description: string }[] = [
  { option: '--json', description: 'Print the result as JSON on standard output: { ok, code, message, ... } for a refusal.' },
  { option: '--lang CODE', description: 'The language of the messages: en (default), fr, de, es, it, pt, nl, pl, ja, zh, ko. Also set by the environment variable BASECRAFT_LANG.' },
  { option: '--wait SECONDS', description: 'script: wait up to SECONDS for a database that BaseCraft or another script holds open (default: do not wait).' },
  { option: '--out FILE', description: 'repair: the new database (default: beside the damaged one, named after it with .repaired and the time).' },
  { option: '--quiet, -q', description: 'script: no progress lines on standard error.' },
  { option: '--version', description: 'Print the version.' },
];

export const EXIT_CODES: { code: number; meaning: string }[] = [
  { code: 0, meaning: 'success' },
  { code: 1, meaning: 'the script or the file was refused (nothing was written)' },
  { code: 2, meaning: 'wrong command line or script file (usage)' },
  { code: 3, meaning: 'repair: the new database was written, but some data could not be read and is lost' },
];

const valueText = (d: ValueDoc): string => (d.kind === 'enum' ? d.values!.join('|') : d.kind === 'stringArray' ? 'string[]' : d.kind === 'numberArray' ? 'integer[]' : d.kind === 'any' ? 'auto|integer' : d.kind);
const targetsText = (d: PropertyDescriptor): string => {
  const kinds = d.appliesTo.filter((x) => (CONTROL_KINDS as readonly string[]).includes(x)), sections = d.appliesTo.filter((x) => (SECTION_KINDS as readonly string[]).includes(x));
  const rest = d.appliesTo.filter((x) => !kinds.includes(x) && !sections.includes(x));
  return [...rest, ...(sections.length === SECTION_KINDS.length ? ['every section'] : sections), ...(kinds.length >= CONTROL_KINDS.length - 1 ? ['every control'] : kinds)].join(', ');
};
const designValue = (d: PropertyDescriptor): string => (d.options ? d.options.join('|') : d.editor === 'bool' ? 'true|false' : d.editor === 'number' || d.editor === 'twips' ? `number${d.min !== undefined || d.max !== undefined ? ` ${d.min ?? ''}..${d.max ?? ''}` : ''}${d.editor === 'twips' ? ' (twips)' : ''}` : d.editor === 'event' ? 'macro name | Macro.Sub | { embedded: macro } | =PythonFunction(...)' : d.editor);

/** What an operation accepts beyond its parameters, as data (for describe) and as lines (for help). */
export function propertiesOf(id: string): Record<string, unknown> {
  const design = () => PROPERTY_CATALOG.map((d) => ({ name: d.name, values: designValue(d), appliesTo: targetsText(d), tab: d.tab, ...(d.default !== undefined ? { default: d.default } : {}) }));
  if (id === 'table.create') return {
    fieldProperties: Object.entries(FIELD_PROP_DOC).map(([name, d]) => ({ name, values: valueText(d), doc: d.doc })),
    lookupProperties: Object.entries(LOOKUP_PROP_DOC).map(([name, d]) => ({ name, values: valueText(d), doc: d.doc })),
    indexProperties: Object.entries(INDEX_DOC).map(([name, doc]) => ({ name, doc })),
  };
  if (id === 'form.create' || id === 'report.create') return { designProperties: design(), sectionKinds: SECTION_KINDS.filter((k) => id === 'form.create' ? ['formHeader', 'detail', 'formFooter'].includes(k) : !k.startsWith('form')), controlKinds: CONTROL_KINDS };
  if (id === 'macro.create') return { actions: ACTIONS.map((a) => ({ name: a.name, args: a.args.map((x) => ({ name: x.name, type: x.type, ...(x.options ? { values: x.options } : {}), ...(x.default !== undefined ? { default: x.default } : {}), ...(x.required ? { required: true } : {}) })) })) };
  return {};
}

/** The entry of `describe`: the command as `commands` lists it, its properties, an example. */
export const describeCommand = (c: CommandInfo): Record<string, unknown> => ({ ...c, ...propertiesOf(c.id) });

const pad = (s: string, n: number): string => s + ' '.repeat(Math.max(1, n - s.length));

export function programHelp(): string {
  return [
    'basecraft-cli: creates and changes BaseCraft databases from a JSON script (no window, no Electron).',
    '',
    'Usage: basecraft-cli COMMAND [ARGUMENTS] [OPTIONS]',
    '',
    'Commands',
    ...PROGRAM_COMMANDS.map((c) => `  ${pad(c.usage, 44)}${c.description.split('. ')[0]!.replace(/\.$/, '')}`),
    '',
    'Operations of a script (basecraft-cli help OPERATION for the details)',
    ...COMMANDS.map((c) => `  ${pad(c.id, 18)}${c.label}`),
    '',
    'Options',
    ...OPTIONS.map((o) => `  ${pad(o.option, 18)}${o.description}`),
    '',
    'Exit codes',
    ...EXIT_CODES.map((e) => `  ${e.code}  ${e.meaning}`),
    '',
    'A script is a JSON array of operations: [{ "op": "table.create", "name": "T", "fields": [...] }, ...]. An unknown key is refused, with the nearest known one.',
    'Guide: docs/command-line.md',
    '',
  ].join('\n');
}

export function helpOf(name: string): string | null {
  const program = PROGRAM_COMMANDS.find((c) => c.name === name);
  if (program) return `${`Usage: basecraft-cli ${program.usage}`}\n\n${program.description}\n`;
  const c = COMMANDS.find((x) => x.id === name);
  if (!c) return null;
  const lines = [`Operation ${c.id}: ${c.label}`, '', c.description, '', 'Parameters (a key not listed here is refused)'];
  for (const a of c.args) lines.push(`  ${pad(`${a.name}${a.required ? '' : '?'}`, 18)}${a.type}`, `  ${' '.repeat(18)}${a.doc}`);
  const p = propertiesOf(c.id);
  const section = (title: string, rows: { name: string; values?: string; doc?: string; appliesTo?: string }[]): void => {
    lines.push('', title);
    for (const r of rows) lines.push(`  ${pad(r.name, 24)}${r.values ?? ''}${r.appliesTo ? `   [${r.appliesTo}]` : ''}${r.doc ? `\n  ${' '.repeat(24)}${r.doc}` : ''}`);
  };
  if (p.fieldProperties) section('Field properties (in each entry of fields)', p.fieldProperties as never);
  if (p.lookupProperties) section('Lookup properties (the value of the field property lookup)', p.lookupProperties as never);
  if (p.indexProperties) section('Index properties (in each entry of indexes)', (p.indexProperties as { name: string; doc: string }[]).map((r) => ({ name: r.name, doc: r.doc })));
  if (p.designProperties) {
    lines.push('', `Section kinds: ${(p.sectionKinds as string[]).join(', ')}`, `Control kinds: ${(p.controlKinds as string[]).join(', ')}`);
    section('Properties (in props of the document, of a section, of a control; the value is stored as written here)', p.designProperties as never);
    lines.push('', `Also stored by the designers: in a document ${EXTRA_PROPS.doc.join(', ')}; in a section ${EXTRA_PROPS.section.join(', ')}; in a control ${EXTRA_PROPS.control.join(', ')}.`);
  }
  if (p.actions) {
    lines.push('', 'Actions and their arguments (in args of an action item)');
    for (const a of p.actions as { name: string; args: { name: string; type: string; values?: string[]; required?: boolean }[] }[]) lines.push(`  ${a.name}${a.args.length ? `: ${a.args.map((x) => `${x.name}${x.required ? '' : '?'}${x.values ? `=${x.values.join('|')}` : ''}`).join(', ')}` : ''}`);
  }
  lines.push('', 'Example', `  ${JSON.stringify(c.example)}`, '');
  return lines.join('\n');
}

const cell = (s: string): string => s.replace(/\|/g, '\|').replace(/\n/g, ' ');
const table = (head: string[], rows: string[][]): string[] => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`), ''];

/** The reference of docs/command-line.md: every operation with its parameters, properties and example, made from the same description as `help`
 *  (a test keeps the guide in step: when a description changes, paste this text again between the markers). */
export function referenceMarkdown(): string {
  const out: string[] = [];
  for (const c of COMMANDS) {
    const p = propertiesOf(c.id);
    out.push(`### ${c.id}`, '', `${c.label}. ${c.description}`, '', ...table(['Parameter', 'Type', 'Required', 'Description'], c.args.map((a) => [`\`${a.name}\``, `\`${a.type}\``, a.required ? 'yes' : 'no', a.doc])));
    if (p.fieldProperties) out.push('Field properties (in each entry of `fields`):', '', ...table(['Property', 'Values', 'Description'], (p.fieldProperties as { name: string; values: string; doc: string }[]).map((r) => [`\`${r.name}\``, `\`${r.values}\``, r.doc])));
    if (p.lookupProperties) out.push('Lookup properties (the value of the field property `lookup`):', '', ...table(['Property', 'Values', 'Description'], (p.lookupProperties as { name: string; values: string; doc: string }[]).map((r) => [`\`${r.name}\``, `\`${r.values}\``, r.doc])));
    if (p.indexProperties) out.push('Index properties (in each entry of `indexes`):', '', ...table(['Property', 'Description'], (p.indexProperties as { name: string; doc: string }[]).map((r) => [`\`${r.name}\``, r.doc])));
    if (p.actions) out.push('Actions of the closed catalogue and their arguments (`args` of an `action` item; every value is a string):', '', ...table(['Action', 'Arguments'], (p.actions as { name: string; args: { name: string; values?: string[]; required?: boolean }[] }[]).map((a) => [`\`${a.name}\``, a.args.map((x) => `\`${x.name}\`${x.required ? ' (required)' : ''}${x.values ? ` (${x.values.map((v) => `\`${v}\``).join(', ')})` : ''}`).join(', ')])));
    out.push('Example:', '', '```json', JSON.stringify(c.example, null, 2), '```', '');
  }
  const extraText = `in a document ${EXTRA_PROPS.doc.map((k) => `\`${k}\``).join(', ')}, in a section ${EXTRA_PROPS.section.map((k) => `\`${k}\``).join(', ')}, in a control ${EXTRA_PROPS.control.map((k) => `\`${k}\``).join(', ')}`;
  const design = propertiesOf('form.create').designProperties as { name: string; values: string; appliesTo: string }[];
  out.push('### Design properties', '', 'The keys allowed in `props` of a form or report document (`doc.props`), of a section and of a control, with the values stored as written. A key that is not listed is refused, and so is a listed one on an object it does not apply to. Event properties (`OnOpen`, `OnClick`...) take the name of a macro created earlier in the script, `Macro.Submacro`, `{ "embedded": macro }` or `=PythonFunction(...)`. The designers also store, outside this list: ' + extraText + '.', '',
    ...table(['Property', 'Values', 'Applies to'], design.map((d) => [`\`${d.name}\``, `\`${d.values}\``, d.appliesTo])));
  return out.join('\n');
}
