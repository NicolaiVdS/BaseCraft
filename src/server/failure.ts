// What a browser reads of an error (the HTTP and WebSocket layer, and the served calls that hand an error back as a value).
/** An allow-list: a browser reads only a `bc:` code it has a message for (dialog.error.<code>[_<sub>] in the page), with the parts after the code that are
 *  safe, by position: a `word` (a sub-code), a `num`, a `name` (a published object, field or parameter: one short line, no path), a `drop` (kept empty: the
 *  message reads without it), or one of a list. A part that does not fit its shape is emptied, the parts beyond the list are cut. Any other code (ODBC and
 *  driver text, file and user names, host names, paths, counts of a migration) reads as a plain server error, and the original goes to the server's log. */
type Part = 'word' | 'num' | 'name' | 'drop' | readonly string[];
const KIND = ['postgresql', 'sqlserver', 'other', 'files'] as const;
const ALLOWED: Record<string, readonly Part[]> = {
  webRefused: [['', 'later', 'sql', 'tooMany', 'tooLarge', 'noPdf', 'format', 'rights'], 'name'],
  notFound: [], invalidArgument: [], readOnly: [], busy: [], cancelled: [], tooLarge: [], hostCrashed: [], contentDisabled: [], diskFull: [], needsRecovery: [], noBase: [],
  noServer: [], badCredentials: [], printFailed: [], fontMissing: [], runtimeBase: [], unsupportedTable: [], invalidFilter: [], tooManyFilters: [], unknownFilterField: [],
  unsupportedValue: [], notUpdatable: [], notSelectQuery: [],
  tooManyRows: ['num'], timeout: ['num'], transactionWait: ['num'],
  missingParameter: [[''], 'name'], invalidParameter: ['word', 'name'],
  invalidQuery: ['word'], queryBind: ['word'],
  serverNotSupported: ['word', KIND], serverFunction: ['name', KIND],
  linkUnavailable: ['word', 'drop'] // the file, server or table named in the detail is the server's own
};
const SHAPE: Record<'word' | 'num' | 'name', RegExp> = { word: /^[A-Za-z][A-Za-z0-9]{0,31}$/, num: /^\d{1,9}$/, name: /^[^\x00-\x1f|\\/]{1,128}$/u };
const part = (p: Part, v: string): string => (p === 'drop' ? '' : typeof p === 'string' ? (SHAPE[p].test(v) ? v : '') : p.includes(v) ? v : '');
const SAFE_DETAIL = new Set(['rateLimited', 'busy', 'internal']);
export function failure(e: unknown): string {
  const m = e instanceof Error ? e.message : '';
  if (e instanceof Error && e.name === 'ReadOnlyError') return m;
  const [code = '', ...rest] = m.split('|');
  if (code === 'bc:serverError') { // driver messages carry hosts, tables and constraint names: the code goes to the browser, the rest stays in the log
    const [c = '', ...more] = rest;
    if (SAFE_DETAIL.has(c)) return m;
    if (/^[A-Za-z0-9_]{1,32}$/.test(c)) { console.error(m); return `bc:serverError|${c}|${more.length ? 'see the server log' : ''}`; } // a SQLSTATE or a code of ours
  } else if (code.startsWith('bc:') && Object.hasOwn(ALLOWED, code.slice(3))) {
    const spec = ALLOWED[code.slice(3)]!;
    const out = [code, ...rest.slice(0, spec.length).map((v, i) => part(spec[i]!, v))].join('|');
    if (out !== m) console.error(m);
    return out;
  }
  console.error(e);
  return 'bc:serverError|internal|Internal server error';
}
