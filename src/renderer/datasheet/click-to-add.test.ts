import { describe, expect, it } from 'vitest';
import { localeInfo } from '../../shared/locale-format';
import { guessField } from './click-to-add';

const us = localeInfo('en-US'), fr = localeInfo('fr-FR');
describe('Click to Add type guess', () => {
  it('guesses as Access does', () => {
    expect(guessField('hello', us).type).toBe('shortText');
    expect(guessField('42', us)).toMatchObject({ type: 'number', numberSize: 'longInteger', value: 42 });
    expect(guessField('4.5', us)).toMatchObject({ type: 'number', numberSize: 'double', value: 4.5 });
    expect(guessField('4,5', fr)).toMatchObject({ type: 'number', numberSize: 'double', value: 4.5 });
    expect(guessField('$12.50', us)).toMatchObject({ type: 'currency', value: '12.5' });
    expect(guessField('12,50 €', fr)).toMatchObject({ type: 'currency', value: '12.5' });
    expect(guessField('15%', us)).toMatchObject({ type: 'number', format: 'percent', value: 0.15 });
    expect(guessField('https://example.com', us).type).toBe('hyperlink');
    expect(guessField('Yes', us)).toMatchObject({ type: 'yesNo', value: true });
    expect(guessField('21/10/2026', fr).type).toBe('dateTime');
    expect(guessField('007', us).type).toBe('shortText');
  });
});
