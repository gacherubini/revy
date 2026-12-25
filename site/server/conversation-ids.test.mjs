import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Every $('id') of conversation.js must exist in conversation.html: an id gone from HTML becomes null
// and takes function down midway (22 Oct 2026: "Nova conversa" swapped id without clearing screen).
test('conversation.js only asks ids existing in conversation.html', () => {
  const js = readFileSync(new URL('../public/conversation.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../public/conversation.html', import.meta.url), 'utf8');
  const noHtml = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
  const pedidos = new Set([...js.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1]));
  assert.deepEqual([...pedidos].filter(id => !noHtml.has(id)), []);
});
