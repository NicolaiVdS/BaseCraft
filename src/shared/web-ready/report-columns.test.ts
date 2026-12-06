import { describe, expect, it } from 'vitest';
import { reportColumns } from './report-columns';

const rep = { formatVersion: '1.0', recordSource: { kind: 'table', name: 'Salaries' }, props: { OrderBy: 'Dept DESC, [Name]', Filter: 'Active = True' },
  sections: [
    { kind: 'groupHeader', props: { GroupField: 'Dept' }, controls: [] },
    { kind: 'detail', props: {}, controls: [
      { kind: 'textBox', name: 't1', props: { ControlSource: 'Name' } },
      { kind: 'textBox', name: 't2', props: { ControlSource: '=[Qty] * [Price]' } },
      { kind: 'textBox', name: 't3', props: { ControlSource: '=Sum(Hours)' } },
      { kind: 'label', name: 'l', props: { Caption: 'Employee list' } },
    ] }] };

describe('reportColumns', () => {
  const c = reportColumns(rep).map((x) => x.toLowerCase());
  it('takes control sources, expression fields, group, sort and filter fields', () => {
    for (const n of ['name', 'qty', 'price', 'hours', 'dept', 'active']) expect(c, n).toContain(n);
  });
  it('does not take what the report never names, nor the record source', () => {
    expect(c).not.toContain('salary');
    expect(c).not.toContain('salaries');
    expect(c).not.toContain('ssn');
  });
});
