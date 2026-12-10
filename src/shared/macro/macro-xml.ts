// The XML Access keeps for a macro (the `_AXL:` rows of SaveAsText, which Access wrote itself: samples in tests/fixtures/macros/access-xml, made with hidden Access
// 365 on 2026-12-08) and the designer's clipboard text. Pure module, no DOM. What Access writes, and this module with it:
//   <?xml version="1.0" encoding="UTF-16" standalone="no"?>\r\n<UserInterfaceMacro For="Button" xmlns="http://schemas.microsoft.com/office/accessservices/2009/11/application">
//   <Statements><Action Name="MessageBox"><Argument Name="Message">Hi</Argument>…</Action><Action Name="Beep"/><Comment>…</Comment>
//   <ConditionalBlock><If><Condition>…</Condition><Statements>…</Statements></If><ElseIf>…</ElseIf><Else><Statements>…</Statements></Else></ConditionalBlock></Statements>
//   <Sub Name="Sub1"><Statements>…</Statements></Sub></UserInterfaceMacro>
// The submacros follow the main Statements as `Sub` elements; an argument left empty or at its default is not written; enumerations are written as Access's English
// labels (« Read Only », « Print Preview », « Export Delimited »), read case-insensitively by label or by our own value; SaveRecord, DeleteRecord and UndoRecord are
// `RunMenuCommand` with that Command; the OrderBy of SetOrderBy is an escaped `<Ordering>` text. Group, ElseIf and Else are written as the designer's documentation names
// them (not seen in a sample: Access writes none from rows). What cannot be read (not XML, no statement) gives null: the paste does nothing.
import { canon } from '../access-macro';
import { actionDef, type ArgDef } from './catalog';
import { ACTION_ALIASES } from './action-aliases';
import { catalogs } from '../i18n/catalogs';
import type { MacroItem } from './model';

/** What refuses a text: more blocks than a macro may hold (`tooMany`), or a character reference that is no character (`badReference`). */
export class MacroXmlError extends Error { constructor(public code: 'tooMany' | 'badReference') { super(code); } }
export const MAX_PASTED_BLOCKS = 2000;
const own = <T,>(o: Record<string, T> | undefined, k: string): T | undefined => (o !== undefined && Object.hasOwn(o, k) ? o[k] : undefined);

const NS = 'http://schemas.microsoft.com/office/accessservices/2009/11/application';
const NS_ORDER = 'http://schemas.microsoft.com/office/accessservices/2010/12/application';
export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const labels = (): Record<string, Record<string, string>> => (catalogs.en as any).macro.argValue;
/** The words of Access's XML where they are not the label of the designer's list (measured). Key: action, argument. */
const XML_LABELS: Record<string, Record<string, string>> = {
  'OpenReport/View': { preview: 'Print Preview', print: 'Print', design: 'Design' },
  'ImportExportText/TransferType': { import: 'Import Delimited', export: 'Export Delimited' },
  'OnError/GoTo': { next: 'Next', macroName: 'Macro Name', fail: 'Fail' },
};
const XML_NAMES: Record<string, string> = { OpenModule: 'OpenVisualBasicModule', Quit: 'QuitAccess' };   // our action -> Access's
const XML_ARGS: Record<string, string> = { 'OnError/GoTo': 'Goto' };   // our argument -> Access's (`action/argument`)
/** Our actions that Access has only as RunMenuCommand with a Command. */
const AS_COMMAND: Record<string, string> = { SaveRecord: 'SaveRecord', DeleteRecord: 'DeleteRecord', UndoRecord: 'UndoRecord' };
/** RunMenuCommand's Command: our value <-> Access's (an acCmd name). */
const COMMANDS: Record<string, string> = {
  selectRecord: 'SelectRecord', copy: 'Copy', paste: 'Paste', print: 'Print', printSelection: 'PrintSelection', undo: 'UndoRecord', saveRecord: 'SaveRecord', deleteRecord: 'DeleteRecord',
  removeFilterSort: 'RemoveFilterSort', findNext: 'FindNext', goToFirst: 'RecordsGoToFirst', goToLast: 'RecordsGoToLast', goToNext: 'RecordsGoToNext', goToPrevious: 'RecordsGoToPrevious', goToNew: 'RecordsGoToNew',
};
/** Arguments whose default here is not Access's (Access's report opens to print, ours to the preview; an output format is never defaulted by Access): always written. */
const ALWAYS_WRITTEN = new Set(['OpenReport/View', 'ExportWithFormatting/OutputFormat', 'EMailDatabaseObject/OutputFormat', 'EMailDatabaseObject/ObjectType']);
const ENUM_ALIASES: Record<string, Record<string, string>> = { View: { normal: 'form', 'print preview': 'preview', report: 'preview' }, DataMode: { 'read only': 'readOnly' }, WindowMode: {} };

/** An enumeration value as Access's XML writes it. */
function xmlEnum(action: string, a: ArgDef, v: string): string {
  const special = own(own(XML_LABELS, `${action}/${a.name}`), v);
  if (special !== undefined) return special;
  if (action === 'RunMenuCommand' && a.name === 'Command') return own(COMMANDS, v) ?? v;
  return own(own(labels(), a.name), v || 'empty') ?? v;
}
function enumValue(action: string, a: ArgDef, text: string): string {
  const t = text.trim().toLowerCase();
  if (a.options && a.options.includes(text.trim())) return text.trim();
  const special = Object.entries(own(XML_LABELS, `${action}/${a.name}`) ?? {}).find(([, l]) => l.toLowerCase() === t)?.[0];
  if (special !== undefined) return special;
  if (action === 'RunMenuCommand' && a.name === 'Command') return Object.entries(COMMANDS).find(([, l]) => l.toLowerCase() === t)?.[0] ?? text.trim();
  const byLabel = Object.entries(own(labels(), a.name) ?? {}).find(([, l]) => l.toLowerCase() === t)?.[0];
  return byLabel === 'empty' ? '' : byLabel ?? own(own(ENUM_ALIASES, a.name), t) ?? text.trim();
}
/** `[A], [B] DESC` as Access's escaped `<Ordering>` argument, and back. */
function orderingXml(text: string): string {
  const terms = text.split(/,(?![^[]*\])/).map((x) => x.trim()).filter(Boolean).map((x) => /^(.*?)\s+(asc|desc)$/i.exec(x) ?? [x, x, 'asc']);
  return `<Ordering xmlns="${NS_ORDER}">${terms.map((t) => `<Order Name="${esc(t[1]!.trim())}" Direction="${/^desc$/i.test(t[2]!) ? 'Descending' : 'Ascending'}"/>`).join('')}</Ordering>`;
}
function orderingText(xml: string): string | null {
  if (!/<Ordering[\s>]/i.test(xml)) return null;
  const parts = [...xml.matchAll(/<Order\s+Name="([^"]*)"\s+Direction="(Ascending|Descending)"\s*\/>/gi)].map((m) => `${unesc(m[1]!)}${/^desc/i.test(m[2]!) ? ' DESC' : ''}`);
  return parts.length ? parts.join(', ') : null;
}

/** The macro as Access stores it (`For`: the control that owns an embedded macro; none for the clipboard). */
export function itemsToXml(items: MacroItem[], forControl = ''): string {
  const list = (xs: MacroItem[]): string => `<Statements>${xs.map(one).join('')}</Statements>`;
  const one = (it: MacroItem): string => {
    switch (it.k) {
      case 'comment': return `<Comment>${esc(it.text)}</Comment>`;
      case 'group': return `<Group Name="${esc(it.name)}">${list(it.items)}</Group>`;
      case 'submacro': return `<Sub Name="${esc(it.name)}">${list(it.items)}</Sub>`;
      case 'if': return `<ConditionalBlock>${it.branches.map((b, i) => `<${i ? 'ElseIf' : 'If'}><Condition>${esc(b.cond)}</Condition>${list(b.items)}</${i ? 'ElseIf' : 'If'}>`).join('')}${it.else ? `<Else>${list(it.else)}</Else>` : ''}</ConditionalBlock>`;
      case 'action': {
        const command = own(AS_COMMAND, it.action);
        const name = command ? 'RunMenuCommand' : own(XML_NAMES, it.action) ?? it.action, def = actionDef(it.action);
        const written: [string, string][] = command ? [['Command', command]] : [];
        if (!command) for (const [n, v] of def ? def.args.map((a) => [a.name, it.args[a.name]] as const) : Object.entries(it.args)) {
          const a = def?.args.find((x) => x.name === n);
          if (v === undefined || v === '' || (a && v === a.default && !ALWAYS_WRITTEN.has(`${it.action}/${n}`))) continue;   // an argument left empty or at its default is not written
          const text = !a ? v : a.type === 'enum' || a.type === 'objectType' ? xmlEnum(it.action, a, v) : it.action === 'SetOrderBy' && n === 'OrderBy' ? orderingXml(v) : v;
          written.push([own(XML_ARGS, `${it.action}/${n}`) ?? n, text]);
        }
        return written.length ? `<Action Name="${esc(name)}">${written.map(([n, v]) => `<Argument Name="${esc(n)}">${esc(v)}</Argument>`).join('')}</Action>` : `<Action Name="${esc(name)}"/>`;
      }
    }
  };
  const main = items.filter((i) => i.k !== 'submacro'), subs = items.filter((i) => i.k === 'submacro');
  return `<?xml version="1.0" encoding="UTF-16" standalone="no"?>\r\n<UserInterfaceMacro${forControl ? ` For="${esc(forControl)}"` : ''} xmlns="${NS}">${list(main)}${subs.map(one).join('')}</UserInterfaceMacro>`;
}

// ---- a small XML reader: elements, attributes, text, entities, comments and the prolog skipped ----
export interface Node { name: string; attrs: Record<string, string>; kids: Node[]; text: string }
export const unesc = (s: string): string => s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
  const l = e.toLowerCase();
  if (l === 'lt') return '<'; if (l === 'gt') return '>'; if (l === 'quot') return '"'; if (l === 'apos') return "'"; if (l === 'amp') return '&';
  const n = l.startsWith('#x') ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10);
  // XML's Char: tab, line feeds, then everything but the controls, the surrogates and the two non-characters
  if (!Number.isFinite(n) || !(n === 9 || n === 10 || n === 13 || (n >= 0x20 && n <= 0xd7ff) || (n >= 0xe000 && n <= 0xfffd) || (n >= 0x10000 && n <= 0x10ffff))) throw new MacroXmlError('badReference');
  return String.fromCodePoint(n);
});
export function parseXml(src: string): Node | null {
  const root: Node = { name: '', attrs: {}, kids: [], text: '' }, stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null, nodes = 0;
  while ((m = re.exec(src))) {
    if (++nodes > 200_000) throw new MacroXmlError('tooMany');
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) top.text += m[1];
    else if (m[6] !== undefined) top.text += unesc(m[6]);
    else if (m[3] !== undefined) {
      const name = m[3].replace(/^.*:/, '').toLowerCase();   // element and attribute names are read without regard to case
      if (m[2]) { if (stack.length < 2 || top.name !== name) return null; stack.pop(); continue; }
      const attrs: Record<string, string> = Object.create(null);
      for (const a of m[4]!.matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]!.replace(/^.*:/, '').toLowerCase()] = unesc(a[2] ?? a[3] ?? '');
      const n: Node = { name, attrs, kids: [], text: '' };
      top.kids.push(n);
      if (!m[5]) { if (stack.length > 64) return null; stack.push(n); }
    } else if (!/^<[!?]/.test(m[0])) return null;
  }
  return stack.length === 1 ? root : null;
}
const child = (n: Node, name: string): Node | undefined => n.kids.find((k) => k.name === name);

function statements(n: Node | undefined): MacroItem[] {
  return (n?.name === 'statements' ? n : n && child(n, 'statements'))?.kids.flatMap(readItem) ?? [];
}
/** An argument text in the canonical form where it is an expression; as typed when it does not read (Save reports it). */
function argText(action: string, a: ArgDef, v: string): string {
  if (action === 'SetOrderBy' && a.name === 'OrderBy') return orderingText(v) ?? v;
  if (a.type === 'enum' || a.type === 'objectType') return enumValue(action, a, v);
  if (a.type === 'expression' || a.type === 'reference') return canon(v.replace(/^=/, ''), a.type === 'reference') ?? v;
  if (a.type === 'where') return canon(v, true) ?? v;
  if ((a.type === 'text' || a.type === 'number') && v.startsWith('=')) { const e = canon(v.slice(1)); return e === undefined ? v : `=${e}`; }
  return v;
}
function readItem(n: Node): MacroItem[] {
  switch (n.name) {
    case 'comment': return [{ k: 'comment', text: n.text }];
    case 'group': return [{ k: 'group', name: n.attrs.name ?? '', items: statements(n) }];
    case 'submacro': case 'sub': return [{ k: 'submacro', name: n.attrs.name ?? '', items: statements(n) }];
    case 'conditionalblock': {
      const branches = n.kids.filter((k) => k.name === 'if' || k.name === 'elseif').map((k) => ({ cond: canon(child(k, 'condition')?.text.trim() ?? '') ?? child(k, 'condition')?.text.trim() ?? '', items: statements(k) }));
      if (!branches.length) return [];
      const other = child(n, 'else');
      return [{ k: 'if', branches, ...(other ? { else: statements(other) } : {}) }];
    }
    case 'action': {
      const name = n.attrs.name ?? '';
      let action = own(ACTION_ALIASES, name) ?? name;
      if (name.toLowerCase() === 'openvisualbasicmodule') action = 'OpenModule';
      const args: Record<string, string> = {};
      // SaveRecord, DeleteRecord and UndoRecord are Access's RunMenuCommand with that Command
      if (action.toLowerCase() === 'runmenucommand') {
        const c = n.kids.find((k) => k.name === 'argument' && (k.attrs.name ?? '').toLowerCase() === 'command')?.text.trim() ?? '';
        const mapped = Object.entries(AS_COMMAND).find(([, v]) => v.toLowerCase() === c.toLowerCase())?.[0];
        if (mapped) return [{ k: 'action', action: mapped, args }];
      }
      const def = actionDef(action);
      if (action === 'OpenReport') Object.defineProperty(args, 'View', { value: 'print', enumerable: true, writable: true, configurable: true });   // no View written: Access's report opens to print
      for (const a of n.kids.filter((k) => k.name === 'argument')) {
        const an = a.attrs.name ?? '', v = a.text;
        if (v.trim() === '') continue;
        // an argument of a known action is one of its own; a name that is a property of every object (__proto__, constructor…) is never one
        const ad = def?.args.find((x) => x.name.toLowerCase() === an.toLowerCase());
        if (def && !ad) continue;
        const key = ad ? ad.name : an;
        if (!def && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(an)) continue;
        Object.defineProperty(args, key, { value: ad ? argText(action, ad, v) : v, enumerable: true, writable: true, configurable: true });
      }
      return [{ k: 'action', action, args }];
    }
    case 'statements': return n.kids.flatMap(readItem);
    default: return [];
  }
}

const count = (items: MacroItem[]): number => items.reduce((n, i) => n + 1 + (i.k === 'group' || i.k === 'submacro' ? count(i.items) : i.k === 'if' ? i.branches.reduce((m, b) => m + count(b.items), 0) + count(i.else ?? []) : 0), 0);

/** The blocks of the text Access (or itemsToXml) wrote: a Statements element, or a whole macro (its Statements); null when it is no macro XML. */
export function itemsFromXml(text: string): MacroItem[] | null {
  if (!/^\s*(<\?xml[^>]*\?>\s*)?</.test(text) || text.length > 4_000_000) return null;
  const root = parseXml(text.replace(/^﻿/, ''));
  if (!root || !root.kids.length) return null;
  const find = (n: Node): Node | undefined => (n.name === 'statements' ? n : n.kids.map(find).find(Boolean));
  const first = root.kids[0]!.name;
  const top = ['action', 'comment', 'conditionalblock', 'group', 'submacro', 'sub'].includes(first) ? root : find(root);
  if (!top) return null;
  const items = top.kids.flatMap(readItem);
  // a whole macro: its Sub elements follow the main Statements
  const macro = root.kids.find((k) => k.name === 'userinterfacemacro');
  if (macro) items.push(...macro.kids.filter((k) => k.name === 'sub' || k.name === 'submacro').flatMap(readItem));
  if (count(items) > MAX_PASTED_BLOCKS) throw new MacroXmlError('tooMany');
  return items.length ? items : null;
}
