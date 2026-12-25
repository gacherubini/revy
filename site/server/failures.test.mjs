import test from 'node:test';
import assert from 'node:assert/strict';
import { criarFalhas } from './failures.mjs';

test('falhas: per owner, lowercase conversation, vanishes after validity and on clear', () => {
  let t = 0;
  const f = criarFalhas({ agora: () => t, validade: 1000 });
  f.anotar('ana', 'ABC', 'limite');
  f.anotar('bia', 'def', 'outro');
  assert.deepEqual(f.de('ana'), [{ conversa: 'abc', motivo: 'limite' }]);
  f.limpar('bia', 'DEF');
  assert.deepEqual(f.de('bia'), []);
  t = 1001;
  assert.deepEqual(f.de('ana'), []);
});
