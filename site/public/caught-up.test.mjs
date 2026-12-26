import test from 'node:test';
import assert from 'node:assert/strict';
import { partOfDay, msUntilNextPart } from './caught-up.mjs';

const at = (h, m = 0, s = 0) => new Date(2026, 11, 25, h, m, s);

test('partOfDay: morning from 5:00, afternoon from 12:00, night from 18:00', () => {
  for (const [date, part] of [
    [at(4, 59, 59), 'night'], [at(5), 'morning'], [at(11, 59, 59), 'morning'], [at(12), 'afternoon'],
    [at(17, 59, 59), 'afternoon'], [at(18), 'night'], [at(23, 59), 'night'], [at(0), 'night'],
  ]) assert.equal(partOfDay(date), part, date.toTimeString());
});

test('msUntilNextPart: the time left until the next border, across midnight too', () => {
  assert.equal(msUntilNextPart(at(4, 59, 59)), 1000);
  assert.equal(msUntilNextPart(at(5)), 7 * 3600000);
  assert.equal(msUntilNextPart(at(17, 30)), 30 * 60000);
  assert.equal(msUntilNextPart(at(18)), 11 * 3600000);
  assert.equal(msUntilNextPart(at(1)), 4 * 3600000);
});
