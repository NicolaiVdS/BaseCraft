// Export to .accdb, P2: a BaseCraft macro as the text Access's LoadFromText reads (the reverse of src/shared/access-macro.ts). Pure module.
// Classic macro rows: Condition / Action / Arguments. An If with Else If / Else becomes rows whose conditions say it all; an action Access has no
// name for becomes a comment row (and a report line).
import { MACRO_MAP, type Col } from '../access-macro';
import { quoteAccessText } from '../access-text';
import type { MacroDef, MacroItem } from '../macro/model';
import { parsePythonCall } from '../python/call-text';
import type { ExportReportLine } from './model';

const CRLF = '\r\n';
/** The Access name of each BaseCraft action: the classic macro name where Access has two (a text macro refuses CloseWindow, MessageBox, ExportWithFormatting, EMailDatabaseObject). */
const ACCESS_NAME: Record<string, string> = { CloseWindow: 'Close', MessageBox: 'MsgBox', ExportWithFormatting: 'OutputTo', EMailDatabaseObject: 'SendObject' };
/** MessageBox Type: Access's list is None, Critical, Warning?, Warning!, Information. */
const MSGBOX_TYPE: Record<string, string> = { critical: '1', question: '2', warning: '3', information: '4' };
const COMMAND_OF: Record<string, string> = { selectRecord: '50', copy: '190', paste: '191', print: '340', printSelection: '590' };
const entryOf = (action: string): { name: string; cols: Col[] } | undefined => {
  const preferred = ACCESS_NAME[action];
  for (const [name, e] of MACRO_MAP) if (e.to === action && (preferred === undefined || preferred === name)) return { name, cols: e.cols };
  return undefined;
};

/** One argument's text in Access's form; undefined: the value has no equivalent. */
function argText(c: Col, v: string | undefined, vba: (py: string) => string | undefined): string | undefined {
  if (c.to === undefined) return '';
  if (v === undefined || v === '') {
    if (c.def === undefined) return '';
    v = c.def === 'yes' ? 'Yes' : c.def === 'no' ? 'No' : undefined;
    if (v === undefined) return c.def;
    return v;
  }
  if (c.to === 'Type' && Object.hasOwn(MSGBOX_TYPE, v)) return MSGBOX_TYPE[v];   // the icons: Access's MsgBox types 1..4 (the import reads only None, so they are written only)
  if (c.map) { const k = Object.keys(c.map).find((x) => c.map![x] === v); return k; }
  switch (c.t) {
    case 'bool': return v === 'yes' ? 'Yes' : v === 'no' ? 'No' : undefined;
    case 'excel': return 'Excel Workbook (*.xlsx)';
    case 'pdf': return 'PDF Format (*.pdf)';
    case 'call': {
      const call = parsePythonCall(v);
      const f = call ? vba(call.name) : undefined;
      return call && f ? f + v.slice(v.indexOf(call.name) + call.name.length) : undefined;
    }
    default: return v;
  }
}

interface Row { macro?: string; cond?: string; action?: string; args?: string[]; comment?: string }
const q = (s: string): string => quoteAccessText(s);

/** A short stable tag of a macro's name: its temporary variables are `bcIf_<tag>_<n>`, so a macro run from another does not remove the caller's. */
const tagOf = (s: string): string => { let h = 5381; for (const ch of s) h = (Math.imul(h, 33) + ch.codePointAt(0)!) >>> 0; return h.toString(36); };

export function macroRows(def: MacroDef, vba: (py: string) => string | undefined = () => undefined, name = ''): { rows: Row[]; lines: ExportReportLine[] } {
  const tag = tagOf(name);
  const rows: Row[] = [];
  const lines: ExportReportLine[] = [];
  let counter = 0;
  const and = (parts: string[]): string | undefined => (parts.length ? parts.map((p) => `(${p})`).join(' And ') : undefined);
  // Every row carries its whole condition (Access's "..." would continue the condition of the row above, which a nested block changes).
  // An If is evaluated once, into a temporary variable: its Else If and Else rows test that value, so a Then branch that changes
  // the data the condition reads cannot make two branches run.
  const walk = (items: MacroItem[], cond: string[]): void => {
    const made: string[] = [];
    const clean = (): void => { for (const tv of made.splice(0)) rows.push({ cond: and(cond), action: 'RemoveTempVar', args: [tv] }); };
    for (const it of items) {
      switch (it.k) {
        case 'comment': rows.push({ cond: and(cond), comment: it.text }); break;
        case 'group': rows.push({ cond: and(cond), comment: `Group: ${it.name}` }); walk(it.items, cond); break;
        case 'submacro': clean(); rows.push({ macro: it.name }); walk(it.items, []); break;
        case 'if': {
          const not: string[] = [];
          for (const b of it.branches) {
            const tv = `bcIf_${tag}_${++counter}`;
            made.push(tv);
            rows.push({ cond: and([...cond, ...not]), action: 'SetTempVar', args: [tv, `Nz((${b.cond}), False)`] });   // a Null condition is not true: the next branch, as the macro runner does (truthy(...) === true)
            walk(b.items, [...cond, ...not, `[TempVars]![${tv}]`]);
            not.push(`Not [TempVars]![${tv}]`);
          }
          if (it.else?.length) walk(it.else, [...cond, ...not]);
          break;
        }
        case 'action': {
          const cd = and(cond);
          if (it.action === 'RunMenuCommand' && COMMAND_OF[it.args.Command ?? '']) { rows.push({ cond: cd, action: 'RunCommand', args: [COMMAND_OF[it.args.Command!]!] }); break; }
          const e = entryOf(it.action);
          const args: string[] = [];
          let ok = e !== undefined;
          if (e) e.cols.forEach((col, i) => { const t = argText(col, col.to === undefined ? undefined : it.args[col.to], vba); if (t === undefined) ok = false; args[i] = t ?? ''; });
          if (!e || !ok) {
            rows.push({ cond: cd, comment: `${it.action}${Object.keys(it.args).length ? `: ${Object.entries(it.args).map(([k, v]) => `${k}=${v}`).join('; ')}` : ''}` });
            lines.push({ code: 'macroActionNotCarried', part: it.action });
          } else rows.push({ cond: cd, action: e.name, args });
        }
      }
    }
    clean();
  };
  walk(def.items, []);
  return { rows, lines };
}

/** The whole text of a macro (`Version` header and one `Begin … End` per row), CRLF; the embedded form of an event holds the same. */
export function macroRowsText(def: MacroDef, vba?: (py: string) => string | undefined, name?: string): { text: string; lines: ExportReportLine[] } {
  const { rows, lines } = macroRows(def, vba, name);
  const out = ['Version =196611', 'ColumnsShown =0'];
  for (const r of rows) {
    out.push('Begin');
    if (r.macro !== undefined) out.push(`    MacroName =${q(r.macro)}`);
    if (r.cond !== undefined) out.push(`    Condition =${q(r.cond)}`);
    if (r.action !== undefined) { out.push(`    Action =${q(r.action)}`); for (const a of r.args ?? []) out.push(`    Argument =${q(a)}`); }
    if (r.comment !== undefined) out.push(`    Comment =${q(r.comment)}`);
    out.push('End');
  }
  return { text: out.join(CRLF) + CRLF, lines };
}
