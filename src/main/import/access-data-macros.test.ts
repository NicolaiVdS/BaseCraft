import { describe, expect, it } from 'vitest';
import type MDBReader from 'mdb-reader';
import { readDataMacros } from './access-data-macros';

// MSysObjects.LvExtra of a table holds its data macros: a binary header, then the UTF-16 text of each `<DataMacro>` (measured on files made with hidden Access 365).
const NS = 'xmlns="http://schemas.microsoft.com/office/accessservices/2009/11/application"';
const lvExtra = (...macros: string[]): Buffer => Buffer.concat([Buffer.from('4d5232002600000080000600', 'hex'), Buffer.alloc(80), ...macros.map((m) => Buffer.from(`<?xml version="1.0" encoding="UTF-16" standalone="no"?>\r\n${m}`, 'utf16le'))]);
const reader = (rows: { Name: string; Type: number; LvExtra: Buffer | null }[]): MDBReader => ({ getTable: () => ({ getData: () => rows }) }) as unknown as MDBReader;

describe('readDataMacros', () => {
  it('reads the events and named macros of each table that holds some, by lower-case name', () => {
    const m = readDataMacros(reader([
      { Name: 'Lines', Type: 1, LvExtra: lvExtra(`<DataMacro Event="AfterInsert" ${NS}><Statements><Action Name="LogEvent"><Argument Name="Description">hi</Argument></Action></Statements></DataMacro>`,
        `<DataMacro Name="Dbl" ${NS}><Parameters><Parameter Name="n" Description="a number"/></Parameters><Statements><Action Name="SetReturnVar"><Argument Name="Name">r</Argument><Argument Name="Value">[n]*2</Argument></Action></Statements></DataMacro>`) },
      { Name: 'Plain', Type: 1, LvExtra: null },
      { Name: 'MSysThing', Type: 1, LvExtra: lvExtra(`<DataMacro Event="AfterInsert" ${NS}><Statements/></DataMacro>`) },
      { Name: 'Q', Type: 5, LvExtra: lvExtra(`<DataMacro Event="AfterInsert" ${NS}><Statements/></DataMacro>`) },
    ]));
    expect([...m.keys()]).toEqual(['lines']);
    const lines = m.get('lines')!;
    expect(lines.macros.events!.afterInsert!.items).toEqual([{ k: 'action', action: 'LogEvent', args: { Description: 'hi' } }]);
    expect(lines.macros.named!.Dbl!.params).toEqual([{ name: 'n', description: 'a number' }]);
    expect(lines.left).toEqual([]);
  });
  it('an action BaseCraft has not (SendEmail) is left as a comment and named', () => {
    const m = readDataMacros(reader([{ Name: 'T', Type: 1, LvExtra: lvExtra(`<DataMacro Event="AfterInsert" ${NS}><Statements><Action Name="SendEmail"><Argument Name="To">a@b.c</Argument></Action></Statements></DataMacro>`) }]));
    expect(m.get('t')!.left).toEqual(['SendEmail']);
    expect(m.get('t')!.macros.events!.afterInsert!.items[0]).toMatchObject({ k: 'comment' });
  });
  it('a file without MSysObjects reads as none', () => {
    expect(readDataMacros({ getTable: () => { throw new Error('no table'); } } as unknown as MDBReader).size).toBe(0);
  });
});
