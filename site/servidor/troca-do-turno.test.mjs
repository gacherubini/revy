import test from 'node:test';
import assert from 'node:assert/strict';
import { comHora, trocaDoTurno } from './troca-do-turno.mjs';

const pergunta = { role: 'user', texto: 'roda os testes' }, fala = { role: 'assistant', texto: 'Pronto.', modelo: 'claude-code', uso: { contexto: 1 } };

test('no parts: question, middle ones and answer, as before', () => {
  const r = { noMeio: [{ id: 'm1', texto: 'e o lint?', quando: 5, anexos: ['a1-b.png'] }] };
  assert.deepEqual(trocaDoTurno(pergunta, r, fala), [pergunta, { role: 'user', texto: 'e o lint?', quando: 5, anexos: [{ nome: 'a1-b.png' }] }, fala]);
});

test('with parts: earlier block, message below, its answer and final answer last', () => {
  const r = { noMeio: [{ id: 'm1', texto: 'oq ta fazendo?', quando: 5 }], partes: [{ fala: '' }, { meio: 'm1' }, { fala: 'Rodando os testes, faltam 2.' }, { fala: 'Pronto.' }] };
  assert.deepEqual(trocaDoTurno(pergunta, r, fala), [
    pergunta,
    { role: 'assistant', texto: '', modelo: 'claude-code' },
    { role: 'user', texto: 'oq ta fazendo?', quando: 5 },
    { role: 'assistant', texto: 'Rodando os testes, faltam 2.', modelo: 'claude-code' },
    fala,
  ]);
});

test('with parts: uncited middle one stays after question; unknown id does not become message', () => {
  const r = { noMeio: [{ id: 'antes', texto: 'da retomada' }, { id: 'm1', texto: 'e agora?' }], partes: [{ fala: '' }, { meio: 'm1' }, { meio: 'x' }, { fala: 'Pronto.' }] };
  assert.deepEqual(trocaDoTurno(pergunta, r, fala).map((m) => [m.role, m.texto]), [['user', 'roda os testes'], ['user', 'da retomada'], ['assistant', ''], ['user', 'e agora?'], ['assistant', 'Pronto.']]);
});

test('trocaDoTurno: short turn answer to middle message comes right after final, marked', () => {
  const pergunta = { role: 'user', texto: 'leia os 7' }, fala = { role: 'assistant', texto: 'resumo', modelo: 'opus' };
  const r = { noMeio: [{ id: 'm1', texto: 'quantos já leu?', quando: 5 }], partes: [{ fala: '' }, { meio: 'm1' }, { fala: 'resumo' }], respostaAoMeio: { texto: 'Li 6 de 7.', ids: ['m1'] } };
  assert.deepEqual(trocaDoTurno(pergunta, r, fala).map((m) => [m.role, m.texto, m.respostaAoMeio ?? false]), [
    ['user', 'leia os 7', false], ['assistant', '', false], ['user', 'quantos já leu?', false], ['assistant', 'resumo', false], ['assistant', 'Li 6 de 7.', true],
  ]);
  // Without parts (turn without cut), also at end.
  assert.deepEqual(trocaDoTurno(pergunta, { noMeio: r.noMeio, respostaAoMeio: r.respostaAoMeio }, fala).map((m) => m.texto), ['leia os 7', 'quantos já leu?', 'resumo', 'Li 6 de 7.']);
});

test('comHora: question carries arrival time, last the end one, part before middle message its time', () => {
  const r = { noMeio: [{ id: 'm1', texto: 'e agora?', quando: 50 }], partes: [{ fala: 'Lendo.' }, { meio: 'm1' }, { fala: 'Pronto.' }] };
  assert.deepEqual(comHora(trocaDoTurno({ role: 'user', texto: 'oi' }, r, { role: 'assistant', texto: 'Pronto.' }), 10, 90).map((m) => [m.texto, m.quando]), [['oi', 10], ['Lendo.', 50], ['e agora?', 50], ['Pronto.', 90]]);
  assert.deepEqual(comHora([{ role: 'assistant', texto: 'Oi.' }], 10, 90).map((m) => m.quando), [90]);
});
