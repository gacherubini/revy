import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Every $('id') of conversa.js must exist in conversa.html: an id gone from HTML becomes null
// and takes function down midway (22 Oct 2026: "Nova conversa" swapped id without clearing screen).
test('conversa.js só pede ids que existem no conversa.html', () => {
  const js = readFileSync(new URL('../publico/conversa.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../publico/conversa.html', import.meta.url), 'utf8');
  const noHtml = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
  const pedidos = new Set([...js.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1]));
  assert.deepEqual([...pedidos].filter(id => !noHtml.has(id)), []);
});
