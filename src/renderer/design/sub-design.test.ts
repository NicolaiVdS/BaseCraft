import { describe, expect, it } from 'vitest';
import type { DesignDoc } from '../../shared/design/model';
import { classify, SubUnreadable, type SubIo } from './sub-design';

const doc = { formatVersion: '1.0', sections: [], props: {} } as unknown as DesignDoc;
const io = (over: Partial<SubIo>): SubIo => ({ load: () => Promise.reject(new Error('bc:notFound')), data: () => Promise.resolve(null), ...over });

describe('what a subform control draws', () => {
  it('the saved design of a form that loads', async () => {
    expect(await classify('Orders', io({ load: () => Promise.resolve(doc) }))).toEqual({ state: 'ready', doc });
  });
  it('an object that cannot be read says so', async () => {
    expect(await classify('Orders', io({ load: () => Promise.reject(new SubUnreadable()) }))).toEqual({ state: 'unreadable' });
  });
  it('a table or a query is drawn as its datasheet, with its fields', async () => {
    expect(await classify('T', io({ data: () => Promise.resolve({ kind: 'table', fields: ['Id', 'Name'] }) }))).toEqual({ state: 'table', fields: ['Id', 'Name'] });
    expect(await classify('Q', io({ data: () => Promise.resolve({ kind: 'query', fields: ['A'] }) }))).toEqual({ state: 'query', fields: ['A'] });
  });
  it('an unknown object is missing, also when the catalogue cannot be read', async () => {
    expect(await classify('X', io({}))).toEqual({ state: 'missing' });
    expect(await classify('X', io({ data: () => Promise.reject(new Error('closed')) }))).toEqual({ state: 'missing' });
  });
});
