import test from 'node:test';
import assert from 'node:assert/strict';
import { diaPelaTecla } from './seletor-data.mjs';

test('the arrows move by a day or a week, across months and years', () => {
  assert.equal(diaPelaTecla('2026-03-01', 'ArrowLeft'), '2026-02-28');
  assert.equal(diaPelaTecla('2026-12-31', 'ArrowRight'), '2027-01-01');
  assert.equal(diaPelaTecla('2026-01-05', 'ArrowUp'), '2025-12-29');
  assert.equal(diaPelaTecla('2026-01-28', 'ArrowDown'), '2026-02-04');
});

test('Page Up and Page Down keep the day in the previous or next month', () => {
  assert.equal(diaPelaTecla('2026-05-15', 'PageUp'), '2026-04-15');
  assert.equal(diaPelaTecla('2026-05-15', 'PageDown'), '2026-06-15');
  assert.equal(diaPelaTecla('2026-01-10', 'PageUp'), '2025-12-10');
  assert.equal(diaPelaTecla('2026-12-31', 'PageDown'), '2027-01-31');
});

test('Page Up and Page Down stop at the last day of a shorter month', () => {
  assert.equal(diaPelaTecla('2026-01-31', 'PageDown'), '2026-02-28');
  assert.equal(diaPelaTecla('2028-01-31', 'PageDown'), '2028-02-29');
  assert.equal(diaPelaTecla('2026-07-31', 'PageUp'), '2026-06-30');
});

test('Home and End go to the Sunday and the Saturday of the week', () => {
  assert.equal(diaPelaTecla('2026-12-23', 'Home'), '2026-12-20');
  assert.equal(diaPelaTecla('2026-12-23', 'End'), '2026-12-26');
  assert.equal(diaPelaTecla('2026-12-20', 'Home'), '2026-12-20');
  assert.equal(diaPelaTecla('2026-12-26', 'End'), '2026-12-26');
  assert.equal(diaPelaTecla('2026-12-31', 'End'), '2027-01-02');
});

test('other keys do nothing', () => {
  assert.equal(diaPelaTecla('2026-12-23', 'Enter'), null);
  assert.equal(diaPelaTecla('2026-12-23', 'a'), null);
});
