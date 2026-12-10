// The XML Access keeps for a table's data macros (`<DataMacros>`, what SaveAsText / LoadFromText with acTableDataMacro read and write; samples made with
// hidden Access 365 in tests/fixtures/data-macros) and the designer's clipboard text. Pure module. What Access writes, and this module with it:
//   <DataMacros xmlns="http://schemas.microsoft.com/office/accessservices/2009/11/application"><DataMacro Event="AfterInsert"><Statements>
//     <LookUpRecord><Data Alias="It"><Reference>Items</Reference><WhereCondition>[ID]=[Lines].[ItemID]</WhereCondition></Data><Statements>
//       <EditRecord><Data Alias="It"/><Statements><Action Name="SetField"><Argument Name="Field">Stock</Argument><Argument Name="Value">…</Argument></Action></Statements></EditRecord>
//     </Statements></LookUpRecord>
//     <CreateRecord><Data><Reference>Hist</Reference></Data><Statements>…</Statements></CreateRecord><ForEachRecord>…</ForEachRecord>
//     <Action Name="RunDataMacro"><Argument Name="MacroName">Lines.Dbl</Argument><Parameters><Parameter Name="n" Value="[Lines].[Qty]"/></Parameters></Action>
//     <ConditionalBlock><If><Condition>…</Condition><Statements/></If><ElseIf>…</ElseIf><Else><Statements/></Else></ConditionalBlock><Comment>…</Comment>
//   </Statements></DataMacro><DataMacro Name="Dbl"><Parameters><Parameter Name="n" Description="…"/></Parameters><Statements>…</Statements></DataMacro></DataMacros>
// Measured: RaiseError's arguments are Number and Description, LogEvent's only Description, OnError's Goto is Next or Fail, a parameter's value is an attribute, a data macro has no Group.
import { serialize, parseCanonical } from '../expr/parser';
import { esc, parseXml, type Node } from './macro-xml';
import { DATA_PARSE, type DataEvent, type DataMacroDef, type DataMacros } from './data-macro';
import type { MacroItem } from './model';

const NS = 'http://schemas.microsoft.com/office/accessservices/2009/11/application';
const EVENT_XML: Record<DataEvent, string> = { beforeChange: 'BeforeChange', beforeDelete: 'BeforeDelete', afterInsert: 'AfterInsert', afterUpdate: 'AfterUpdate', afterDelete: 'AfterDelete' };
const BLOCKS = new Set(['CreateRecord', 'EditRecord', 'ForEachRecord', 'LookUpRecord']);
/** Our argument -> Access's, per action (the others keep their name). */
const XML_ARG: Record<string, Record<string, string>> = {
  SetField: { Name: 'Field' }, SetLocalVar: { Expression: 'Value' }, SetReturnVar: { Expression: 'Value' }, RaiseError: { ErrorNumber: 'Number', ErrorDescription: 'Description' }, OnError: { GoTo: 'Goto' },
};
const invert = (m: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(m).map(([a, b]) => [b.toLowerCase(), a]));
const own = <T,>(o: Record<string, T> | undefined, k: string): T | undefined => (o !== undefined && Object.hasOwn(o, k) ? o[k] : undefined);
/** An expression in the canonical form where it reads (data macros take qualified names); as typed when it does not. */
const canonData = (v: string): string => { try { return serialize(parseCanonical(v, DATA_PARSE)); } catch { return v; } };

const lines = (text: string): { name: string; value: string }[] => text.split(/\r?\n/).flatMap((l) => { const i = l.indexOf('='); return l.trim() === '' || i < 0 ? [] : [{ name: l.slice(0, i).trim(), value: l.slice(i + 1).trim() }]; });

// ---- write ---------------------------------------------------------------------------------------------------------------------
function itemXml(it: MacroItem): string {
  const stmts = (xs: MacroItem[] | undefined): string => `<Statements>${(xs ?? []).map(itemXml).join('')}</Statements>`;
  switch (it.k) {
    case 'comment': return `<Comment>${esc(it.text)}</Comment>`;
    case 'if': return `<ConditionalBlock>${it.branches.map((b, i) => `<${i ? 'ElseIf' : 'If'}><Condition>${esc(b.cond)}</Condition>${stmts(b.items)}</${i ? 'ElseIf' : 'If'}>`).join('')}${it.else ? `<Else>${stmts(it.else)}</Else>` : ''}</ConditionalBlock>`;
    case 'group': return stmts(it.items).replace(/^<Statements>|<\/Statements>$/g, '');   // Access has no group: the statements stand where it was
    case 'submacro': return '';
    case 'action': {
      const a = it.args;
      if (BLOCKS.has(it.action)) {
        const alias = a.Alias ? ` Alias="${esc(a.Alias)}"` : '';
        const data = it.action === 'EditRecord' ? `<Data${alias}/>` : `<Data${alias}><Reference>${esc(a.TableName ?? '')}</Reference>${a.WhereCondition ? `<WhereCondition>${esc(a.WhereCondition)}</WhereCondition>` : ''}</Data>`;
        // the legacy `Values` lines of CreateRecord become SetField statements
        const legacy: MacroItem[] = it.action === 'CreateRecord' ? lines(a.Values ?? '').map((l) => ({ k: 'action', action: 'SetField', args: { Name: l.name.replace(/^\[(.*)\]$/, '$1'), Value: l.value } })) : [];
        return `<${it.action}>${data}${stmts([...legacy, ...(it.items ?? [])])}</${it.action}>`;
      }
      const map = XML_ARG[it.action] ?? {};
      const args = Object.entries(a).filter(([n, v]) => v !== '' && n !== 'Parameters').map(([n, v]) => `<Argument Name="${esc(map[n] ?? n)}">${esc(v)}</Argument>`).join('');
      const params = it.action === 'RunDataMacro' && a.Parameters ? `<Parameters>${lines(a.Parameters).map((p) => `<Parameter Name="${esc(p.name)}" Value="${esc(p.value)}"/>`).join('')}</Parameters>` : '';
      return args || params ? `<Action Name="${esc(it.action)}">${args}${params}</Action>` : `<Action Name="${esc(it.action)}"/>`;
    }
  }
}
const macroXml = (attrs: string, def: DataMacroDef): string => {
  const params = def.params?.length ? `<Parameters>${def.params.map((p) => `<Parameter Name="${esc(p.name)}"${p.description ? ` Description="${esc(p.description)}"` : ''}/>`).join('')}</Parameters>` : '';
  return `<DataMacro ${attrs}>${params}<Statements>${def.items.filter((i) => i.k !== 'submacro').map(itemXml).join('')}</Statements></DataMacro>`;
};
/** A table's data macros as Access's XML (the text of `LoadFromText acTableDataMacro`). */
export function dataMacrosToXml(dm: DataMacros): string {
  const ev = (['afterInsert', 'afterUpdate', 'afterDelete', 'beforeChange', 'beforeDelete'] as const).flatMap((e) => (dm.events?.[e] ? [macroXml(`Event="${EVENT_XML[e]}"`, dm.events[e]!)] : []));
  const named = Object.entries(dm.named ?? {}).map(([n, d]) => macroXml(`Name="${esc(n)}"`, d));
  return `<?xml version="1.0" encoding="UTF-16" standalone="no"?>\r\n<DataMacros xmlns="${NS}">${[...ev, ...named].join('')}</DataMacros>`;
}

// ---- read ----------------------------------------------------------------------------------------------------------------------
const child = (n: Node, name: string): Node | undefined => n.kids.find((k) => k.name === name);
const statements = (n: Node | undefined): MacroItem[] => (n ? (n.name === 'statements' ? n : child(n, 'statements'))?.kids.flatMap(readItem) ?? [] : []);
function readItem(n: Node): MacroItem[] {
  switch (n.name) {
    case 'comment': return [{ k: 'comment', text: n.text }];
    case 'conditionalblock': {
      const branches = n.kids.filter((k) => k.name === 'if' || k.name === 'elseif').map((k) => ({ cond: canonData(child(k, 'condition')?.text.trim() ?? ''), items: statements(k) }));
      if (!branches.length) return [];
      const other = child(n, 'else');
      return [{ k: 'if', branches, ...(other ? { else: statements(other) } : {}) }];
    }
    case 'lookuprecord': case 'foreachrecord': case 'createrecord': case 'editrecord': {
      const action = { lookuprecord: 'LookUpRecord', foreachrecord: 'ForEachRecord', createrecord: 'CreateRecord', editrecord: 'EditRecord' }[n.name]!;
      const data = child(n, 'data'), args: Record<string, string> = {};
      const ref = (data ?? n).kids.find((k) => k.name === 'reference')?.text.trim();
      if (ref && action !== 'EditRecord') args.TableName = ref;
      const where = data && child(data, 'wherecondition')?.text.trim();
      if (where) args.WhereCondition = canonData(where);
      if (data?.attrs.alias) args.Alias = data.attrs.alias;
      return [{ k: 'action', action, args, items: statements(n) }];
    }
    case 'action': {
      const name = n.attrs.name ?? '';
      const action = ['SetField', 'SetLocalVar', 'SetReturnVar', 'RaiseError', 'LogEvent', 'OnError', 'ClearMacroError', 'StopMacro', 'StopAllMacros', 'DeleteRecord', 'CancelRecordChange', 'ExitForEachRecord', 'RunDataMacro', 'SendEmail']
        .find((x) => x.toLowerCase() === name.toLowerCase()) ?? name;
      const back = invert(XML_ARG[action] ?? {}), args: Record<string, string> = {};
      for (const a of n.kids.filter((k) => k.name === 'argument')) {
        const an = a.attrs.name ?? '', key = own(back, an.toLowerCase()) ?? an, v = a.text;
        if (v.trim() === '' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(an)) continue;
        args[key] = ['Value', 'Expression', 'Number', 'ErrorNumber'].includes(key) || (action === 'RunDataMacro') ? (key === 'MacroName' ? v.trim() : canonData(v)) : action === 'OnError' ? v.trim().toLowerCase() : v;
      }
      const ps = child(n, 'parameters');
      if (ps) args.Parameters = ps.kids.filter((k) => k.name === 'parameter').map((p) => `${p.attrs.name ?? ''} = ${canonData(p.attrs.value ?? p.text.trim())}`).join('\n');
      return [{ k: 'action', action, args }];
    }
    default: return [];
  }
}
export interface ReadDataMacros { macros: DataMacros; unknown: string[] /* actions that exist in Access and not here (SendEmail): kept as comments */ }
/** The data macros of Access's XML; null when it is not one. SendEmail (not here: BaseCraft sends no mail from a write) becomes a comment that says so. */
export function dataMacrosFromXml(text: string): ReadDataMacros | null {
  if (!/^\s*(<\?xml[^>]*\?>\s*)?<(\w+:)?DataMacros/i.test(text) || text.length > 4_000_000) return null;
  const root = parseXml(text.replace(/^﻿/, ''));
  const top = root?.kids.find((k) => k.name === 'datamacros');
  if (!top) return null;
  const out: DataMacros = {}, unknown: string[] = [];
  const events = invert(Object.fromEntries(Object.entries(EVENT_XML)));
  const fix = (items: MacroItem[]): MacroItem[] => items.map((it): MacroItem => it.k === 'action' && it.action === 'SendEmail' ? (unknown.push('SendEmail'), { k: 'comment', text: `SendEmail ${Object.values(it.args).join(', ')} (not available: a write sends no mail)` })
    : it.k === 'action' && it.items ? { ...it, items: fix(it.items) } : it.k === 'if' ? { ...it, branches: it.branches.map((b) => ({ ...b, items: fix(b.items) })), ...(it.else ? { else: fix(it.else) } : {}) } : it);
  for (const m of top.kids.filter((k) => k.name === 'datamacro')) {
    const items = fix(statements(m));
    const def: DataMacroDef = { formatVersion: '1.0', items };
    const ev = m.attrs.event && own(events, m.attrs.event.toLowerCase());
    if (ev) (out.events ??= {})[ev as DataEvent] = def;
    else if (m.attrs.name) {
      const params = child(m, 'parameters')?.kids.filter((k) => k.name === 'parameter').map((p) => ({ name: p.attrs.name ?? '', ...(p.attrs.description ? { description: p.attrs.description } : {}) })) ?? [];
      (out.named ??= {})[m.attrs.name] = params.length ? { ...def, params } : def;
    }
  }
  return { macros: out, unknown };
}

/** Blocks as the text Access puts on the clipboard from a data macro's designer: a whole `DataMacros` document holding them. */
export const dataItemsToXml = (items: MacroItem[]): string => dataMacrosToXml({ events: { afterInsert: { formatVersion: '1.0', items } } });
/** The statements of such a text (any event's, or a named macro's); null when it is no data macro XML. */
export function dataItemsFromXml(text: string): MacroItem[] | null {
  // a fragment (the statements of a macro, one block or action) is read as the body of a macro
  const body = text.replace(/^\s*<\?xml[^>]*\?>/, '').trim();
  const whole = /^<(\w+:)?DataMacros[\s>]/i.test(body) ? text : /^<Statements[\s>]/i.test(body) ? `<DataMacros><DataMacro Event="AfterInsert">${body}</DataMacro></DataMacros>`
    : /^<(Action|Comment|ConditionalBlock|LookUpRecord|ForEachRecord|CreateRecord|EditRecord)[\s>/]/i.test(body) ? `<DataMacros><DataMacro Event="AfterInsert"><Statements>${body}</Statements></DataMacro></DataMacros>` : text;
  const r = dataMacrosFromXml(whole);
  const def = r && (Object.values(r.macros.events ?? {})[0] ?? Object.values(r.macros.named ?? {})[0]);
  return def && def.items.length ? def.items : null;
}
