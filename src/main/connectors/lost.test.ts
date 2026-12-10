import { expect, it } from 'vitest';
import { lose, lostValues, noteLost, unreadableOf } from './lost';

it('counts the values a read lost, per source, from its first page; a second read does not add up', () => {
  let since = lostValues();
  lose(); lose();
  noteLost('s1', true, since);
  since = lostValues(); lose();
  noteLost('s1', false, since); // a later page of the same read
  expect(unreadableOf('s1')).toBe(3);
  since = lostValues(); lose();
  noteLost('s1', true, since); // the same pages read again
  expect(unreadableOf('s1')).toBe(1);
  expect(unreadableOf('other')).toBe(0);
});
