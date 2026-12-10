import { expect, it } from 'vitest';
import { descriptorFor } from './properties';
import { RUNTIME_CONTROL_PROPS, RUNTIME_FORM_PROPS, runtimeName, runtimeValue } from './runtime-props';

it('every property of the table has a descriptor, and python / Access spellings find it', () => {
  for (const n of RUNTIME_FORM_PROPS) expect(descriptorFor(n, 'form'), n).toBeDefined();
  for (const n of RUNTIME_CONTROL_PROPS) expect(['comboBox', 'listBox', 'textBox', 'tabControl', 'checkBox', 'commandButton', 'label', 'image', 'toggleButton'].some((k) => descriptorFor(n, k as never)), n).toBe(true);
  expect(runtimeName('control', 'list_rows')).toBe('ListRows');
  expect(runtimeName('form', 'timer_interval')).toBe('TimerInterval');
  expect(runtimeName('form', 'Timer Interval')).toBe('TimerInterval');
  expect(runtimeName('form', 'list_rows')).toBeUndefined();
});

it('a value is taken as the property stores it', () => {
  const d = (n: string, t: never) => descriptorFor(n, t)!;
  expect(runtimeValue(d('ListRows', 'comboBox' as never), '25')).toBe(25);
  expect(() => runtimeValue(d('ListRows', 'comboBox' as never), 300)).toThrow('bc:badValue');
  expect(runtimeValue(d('AutoExpand', 'comboBox' as never), 'No')).toBe(false);
  expect(runtimeValue(d('Style', 'tabControl' as never), 2)).toBe('none');
  expect(runtimeValue(d('Style', 'tabControl' as never), 'Buttons')).toBe('buttons');
  expect(() => runtimeValue(d('Style', 'tabControl' as never), 'fancy')).toThrow('bc:badValue');
  expect(runtimeValue(d('RecordsetType', 'form' as never), 2)).toBe('snapshot');
  expect(runtimeValue(d('TimerInterval', 'form' as never), 1000.0)).toBe(1000);
});
