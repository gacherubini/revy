import test from 'node:test';
import assert from 'node:assert/strict';
import { chegaram, decidir } from './sounds.mjs';

const T = 1_000_000;
// Applies events in order, as `tocar` does, and returns which sounded.
function soaram(...eventos) {
  let memoria = {};
  return eventos.map(([depois, evento]) => { const d = decidir(memoria, evento, T + depois); memoria = d.memoria; return d.tocar; });
}
const resposta = (conversa, chave) => ({ tipo: 'resposta', conversa, chaves: [chave] });
const aviso = (chave, conversa) => ({ tipo: 'aviso', conversa, chaves: [chave] });

test('sending always plays, even in sequence', () => {
  assert.deepEqual(soaram([0, { tipo: 'enviar' }], [100, { tipo: 'enviar' }]), [true, true]);
});
test('same fact does not play again (other tab, other read)', () => {
  assert.deepEqual(soaram([0, resposta('a', 'r:a:1')], [3000, resposta('a', 'r:a:1')]), [true, false]);
  assert.deepEqual(soaram([0, aviso('aprov-9')], [3_600_000, aviso('aprov-9')]), [true, false]);
});
test('consecutive queue answers each play', () => {
  assert.deepEqual(soaram([0, resposta('a', 'r:a:1')], [5000, { tipo: 'enviar', conversa: 'a' }], [9000, resposta('a', 'r:a:2')]), [true, true, true]);
  assert.deepEqual(soaram([0, resposta('a', 'r:a:1')], [5000, resposta('a', 'r:a:2')]), [true, true]);
});
test('same fact as answer and notice plays one sound, both orders', () => {
  assert.deepEqual(soaram([0, resposta('a', 'r:a:1')], [20_000, aviso('card-a:pergunta', 'a')]), [true, false]);
  assert.deepEqual(soaram([0, aviso('aprov-1', 'a')], [20_000, resposta('a', 'r:a:1')]), [true, false]);
});
test('after sending, answer plays even if notice sounded before', () => {
  assert.deepEqual(soaram([0, aviso('aprov-1', 'a')], [5000, { tipo: 'enviar', conversa: 'a' }], [9000, resposta('a', 'r:a:1')]), [true, true, true]);
});
test('several at once, one sound', () => {
  assert.deepEqual(soaram([0, aviso('aviso-1')], [200, aviso('aprov-2')], [400, resposta('b', 'r:b:1')], [9000, aviso('aviso-3')]), [true, false, false, true]);
});
test('first read brings nothing new; next brings only what was not there', () => {
  assert.deepEqual(chegaram(undefined, ['a', 'b']), []);
  assert.deepEqual(chegaram(new Set(['a']), ['a', 'b']), ['b']);
});
