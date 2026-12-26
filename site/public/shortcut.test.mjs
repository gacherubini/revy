import test from 'node:test';
import assert from 'node:assert/strict';
import { isMac, shortcut } from './shortcut.mjs';

test('shortcut: ⌘ on a Mac, Ctrl on Windows, Linux and a system without a name', () => {
  assert.deepEqual([shortcut('K', 'MacIntel'), shortcut('F', 'MacIntel')], ['⌘ K', '⌘ F']);
  for (const platform of ['Win32', 'Linux x86_64', 'Linux armv81', '']) assert.equal(shortcut('K', platform), 'Ctrl K', platform);
  assert.deepEqual(['MacIntel', 'Win32', 'Linux x86_64', ''].map((p) => isMac(p)), [true, false, false, false]);
});
