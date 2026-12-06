// Export to .accdb: a Format property as Access reads it. BaseCraft keeps a named format by id (`mediumDate`); Access wants its English name
// (`Medium Date`); a custom format (`dd/mm/yyyy`, `0.00;(0.00)`) is the same text in both. Pure module.
import { namedFormatId, type NamedFormat } from '../expr/format';

const NAMES: Record<NamedFormat, string> = {
  generalNumber: 'General Number', currency: 'Currency', euro: 'Euro', fixed: 'Fixed', standard: 'Standard', percent: 'Percent', scientific: 'Scientific',
  generalDate: 'General Date', longDate: 'Long Date', mediumDate: 'Medium Date', shortDate: 'Short Date', longTime: 'Long Time', mediumTime: 'Medium Time', shortTime: 'Short Time',
  yesNo: 'Yes/No', trueFalse: 'True/False', onOff: 'On/Off',
};
export function accessFormat(f: string): string {
  const id = namedFormatId(f);
  return id ? NAMES[id] : f;
}
