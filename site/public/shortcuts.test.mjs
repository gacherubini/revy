import test from 'node:test';
import assert from 'node:assert/strict';
import { isMac, keyName, opensShortcuts, SHORTCUTS } from './shortcuts.mjs';
import english from './languages/en.mjs';

const press = (o = {}) => ({ key: '?', target: { closest: () => null }, ...o });

test('? opens the window, except in a field, with another key or over another window', () => {
  assert.equal(opensShortcuts(press()), true);
  assert.equal(opensShortcuts(press({ shiftKey: true })), true, 'on most keyboards ? needs Shift');
  assert.equal(opensShortcuts(press({ key: '/' })), false);
  for (const o of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }, { defaultPrevented: true }, { target: { closest: () => ({}) } }])
    assert.equal(opensShortcuts(press(o)), false, JSON.stringify(o));
  assert.equal(opensShortcuts(press(), true), false);
});

test("the keys are the ones of the person's system", () => {
  assert.equal(isMac({ platform: 'MacIntel' }), true);
  assert.equal(isMac({ platform: 'Win32' }), false);
  assert.equal(isMac({ userAgentData: { platform: 'macOS' }, platform: '' }), true);
  assert.equal(isMac({}), false);
  assert.deepEqual([keyName('Mod', true), keyName('Mod', false), keyName('K', true)], ['⌘', 'Ctrl', 'K']);
});

test('every text has its English version', () => {
  for (const { where, items } of SHORTCUTS) for (const text of [where, ...items.map((i) => i.what)]) assert.ok(Object.hasOwn(english, text), text);
});
