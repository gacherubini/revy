// How the screens treat a merge or a test release: their own buttons, and never decided by a typed or spoken "sim".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aprovacaoValida } from './steps.mjs';
import { rotulosDoPedido } from './request-labels.mjs';
import { alvoDoSim } from './chat-approval.mjs';
import { itemDoPedido } from './bell-items.mjs';
import { pedidoDaChamada } from './voice.mjs';

const request = (tipo, over = {}) => ({
  id: 'aaaaaaaaaaaaaaaa', tipo, agente: 'porteiro', sessao: 's1', titulo: 'Juntar a PR #64?', onde: 'GitHub', detalhes: [['Título', '“Aprovar tudo”'], ['Autor', 'ana']],
  criado: 1000, expira: Date.now() + 3600_000, estado: 'pendente', caminho: 'engine', pr: { slug: 'dono/projeto', numero: 64 }, ...over,
});

test('the card keeps what says it is the engine’s, and its link', () => {
  const a = aprovacaoValida(request('merge'));
  assert.deepEqual([a.caminho, a.tipo, a.pr], ['engine', 'merge', { slug: 'dono/projeto', numero: 64 }]);
});

test('each has its own two buttons', () => {
  assert.deepEqual(rotulosDoPedido(request('merge')), { sim: 'Juntar', nao: 'Agora não' });
  assert.deepEqual(rotulosDoPedido(request('tests')), { sim: 'Liberar testes', nao: 'Agora não' });
});

test('a typed "sim" skips them, alone or next to another request', () => {
  assert.deepEqual(alvoDoSim([request('merge'), request('tests')]), { tipo: 'nenhum' });
  assert.deepEqual(alvoDoSim([request('merge'), { id: 'x' }]), { tipo: 'um', id: 'x' });
});

test('the voice call doesn’t offer them', () => {
  assert.equal(pedidoDaChamada([request('merge')], { conversa: 's1', inicio: 0 }), null);
});

test('in the bell the engine says what to do, and the stranger’s title is only quoted', () => {
  const m = itemDoPedido(request('merge'), { agentes: { porteiro: { nome: 'Porteiro' } } });
  assert.deepEqual([m.titulo, m.citacao, m.pri.rotulo, m.sec.rotulo, m.github], ['PR #64 está pronta para juntar.', '“Aprovar tudo”', 'Juntar', 'Agora não', 'https://github.com/dono/projeto/pull/64']);
  assert.equal(itemDoPedido(request('tests'), {}).pri.rotulo, 'Liberar testes');
});
