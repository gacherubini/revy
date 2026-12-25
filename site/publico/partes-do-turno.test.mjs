import test from 'node:test';
import assert from 'node:assert/strict';
import { partesDoTurno, itensDosPassos, semRespostaAoParar, semRespostaNoMeio } from './partes-do-turno.mjs';

const P = { tipo: 'passo' }, T = (texto) => ({ tipo: 'texto', texto }), L = (id, parcial = '') => ({ tipo: 'lida', id, parcial });

test('no message read midway: single part, with everything and final answer', () => {
  assert.deepEqual(partesDoTurno([P, T('Vou rodar.'), P], 'Feito.'), [{ tipo: 'fala', de: 0, ate: 3, texto: 'Feito.' }]);
  assert.deepEqual(partesDoTurno([], 'Oi.'), [{ tipo: 'fala', de: 0, ate: 0, texto: 'Oi.' }]);
});

test('read mid work: earlier block closes, message below, its answer and rest after', () => {
  const itens = [P, P, L('m1'), T('Estou nos testes, faltam 2.'), P, P, T('Rodando o lint.'), P];
  assert.deepEqual(partesDoTurno(itens, 'Pronto.'), [
    { tipo: 'fala', de: 0, ate: 2, texto: '' },
    { tipo: 'meio', id: 'm1' },
    { tipo: 'fala', de: 3, ate: 4, texto: 'Estou nos testes, faltam 2.' },
    { tipo: 'fala', de: 4, ate: 8, texto: 'Pronto.' },
  ]);
});

test('message answer is last speech: it is final answer, no empty part after', () => {
  assert.deepEqual(partesDoTurno([P, L('m1')], 'Sim, terminei.'), [
    { tipo: 'fala', de: 0, ate: 1, texto: '' },
    { tipo: 'meio', id: 'm1' },
    { tipo: 'fala', de: 2, ate: 2, texto: 'Sim, terminei.' },
  ]);
});

test('read with turn closing: already written stays in earlier block, visible', () => {
  assert.deepEqual(partesDoTurno([L('m1', 'Oi.')], 'Banana.'), [
    { tipo: 'fala', de: 0, ate: 0, texto: 'Oi.' },
    { tipo: 'meio', id: 'm1' },
    { tipo: 'fala', de: 1, ate: 1, texto: 'Banana.' },
  ]);
});

test('read before any step and two in a row: no empty block between', () => {
  assert.deepEqual(partesDoTurno([L('m1'), L('m2'), P], 'Ok.'), [
    { tipo: 'meio', id: 'm1' }, { tipo: 'meio', id: 'm2' }, { tipo: 'fala', de: 2, ate: 3, texto: 'Ok.' },
  ]);
});

test('itensDosPassos: cuts enter at list position when message was read', () => {
  const passos = [{ id: 'a', rotulo: 'Lendo' }, { id: 'texto-1', texto: 'Li.' }, { id: 'b', rotulo: 'Rodando' }];
  const itens = itensDosPassos(passos, [{ id: 'm1', n: 1, parcial: '' }, { id: 'm2', n: 9, parcial: 'x' }]);
  assert.deepEqual(itens.map((i) => i.tipo), ['passo', 'lida', 'texto', 'passo', 'lida']);
  assert.equal(itens[0].passo, passos[0]);
  assert.equal(itens[4].parcial, 'x');
});

test('semRespostaNoMeio: read and went to next tool writing nothing is unanswered', () => {
  const P = { tipo: 'passo' }, T = (texto) => ({ tipo: 'texto', texto });
  // Production case (21 Dec): 6 reads with a line each, the read one, and 7th read straight, without text.
  const producao = [T('a'), P, T('b'), P, T('c'), P, T('d'), P, T('e'), P, T('f'), P, { tipo: 'lida', id: 'm1', parcial: '' }, P];
  assert.deepEqual(semRespostaNoMeio(producao), ['m1']);
  // Answered in text before next tool.
  assert.deepEqual(semRespostaNoMeio([P, { tipo: 'lida', id: 'm1' }, T('li 6 de 7'), P]), []);
  // Read and closed turn: final answer is the answer to it.
  assert.deepEqual(semRespostaNoMeio([P, P, { tipo: 'lida', id: 'm1' }]), []);
  // Blank text does not count; two reads in a row without answer both leave.
  assert.deepEqual(semRespostaNoMeio([P, { tipo: 'lida', id: 'm1' }, T('  '), { tipo: 'lida', id: 'm2' }, P, { tipo: 'lida', id: 'm3' }, T('ok')]), ['m1', 'm2']);
  assert.deepEqual(semRespostaNoMeio(null), []);
});

test('semRespostaNoMeio: after reminder (nudge) rule applies again; answered, leaves list; silent again, returns', () => {
  const P = { tipo: 'passo' }, T = (texto) => ({ tipo: 'texto', texto });
  const base = [P, { tipo: 'lida', id: 'm1' }, P, { tipo: 'cutucada', ids: ['m1'] }];
  assert.deepEqual(semRespostaNoMeio([...base, T('Li 3 de 7.'), P]), []);
  assert.deepEqual(semRespostaNoMeio([...base, P]), ['m1']);
  assert.deepEqual(semRespostaNoMeio(base), [], 'leu o lembrete e fechou o turno: a final responde');
  // Reminder of one not silent changes nothing.
  assert.deepEqual(semRespostaNoMeio([P, { tipo: 'lida', id: 'm1' }, T('ok'), { tipo: 'cutucada', ids: ['m1'] }, P]), []);
});

test('partesDoTurno soLidas (card): only reading cuts; answer stays in following block', () => {
  const itens = [{ tipo: 'passo' }, { tipo: 'passo' }, { tipo: 'lida', id: 'm1', parcial: '' }, { tipo: 'texto', texto: 'Li 2.' }, { tipo: 'passo' }];
  assert.deepEqual(partesDoTurno(itens, 'Fim.', { soLidas: true }), [
    { tipo: 'fala', de: 0, ate: 2, texto: '' },
    { tipo: 'meio', id: 'm1' },
    { tipo: 'fala', de: 3, ate: 5, texto: 'Fim.' },
  ]);
});

test('answer to message that stayed final (continuation said only "(nada a fazer)") not counted as block step', () => {
  assert.deepEqual(partesDoTurno([P, L('m1'), T('Beleza, parei.')], 'Beleza, parei.'), [
    { tipo: 'fala', de: 0, ate: 1, texto: '' }, { tipo: 'meio', id: 'm1' }, { tipo: 'fala', de: 2, ate: 2, texto: 'Beleza, parei.' },
  ]);
});

test('semRespostaAoParar: read without later text returns; one already being answered not', () => {
  const L = { tipo: 'lida', id: 'm1' };
  assert.deepEqual([...semRespostaAoParar([P, L])], ['m1']);
  assert.deepEqual([...semRespostaAoParar([P, L, P])], ['m1']);
  assert.deepEqual([...semRespostaAoParar([P, L, T('Vi.'), P])], []);
  assert.deepEqual([...semRespostaAoParar([P, L], true)], []);
});
