import test from 'node:test';
import assert from 'node:assert/strict';
import { avatarHtml } from './characters.mjs';

test('avatarHtml: face below 80px, portrait from 80px', () => {
  assert.ok(avatarHtml({ nome: 'Finanças', personagem: 'financas' }, 44).includes('/characters/financas-face.png'));
  assert.ok(avatarHtml({ nome: 'Finanças', personagem: 'financas' }, 160).includes('/characters/financas.png'));
});

test('avatarHtml: off-list character falls to revy', () => {
  assert.ok(avatarHtml({ nome: 'X', personagem: 'x' }, 44).includes('/characters/revy-face.png'));
});

test('avatarHtml: decorative hidden from reader; else aria-label with escaped name', () => {
  const deco = avatarHtml({ nome: 'Finanças', personagem: 'financas' }, 44, 'deco');
  assert.ok(deco.includes('aria-hidden="true"'));
  assert.ok(!deco.includes('aria-label'));
  const vivo = avatarHtml({ nome: 'A "B" <i>', personagem: 'financas' }, 44);
  assert.ok(vivo.includes('role="img"'));
  assert.ok(vivo.includes('aria-label="A &quot;B&quot; &lt;i&gt;"'));
});
