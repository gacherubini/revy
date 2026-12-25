import test from 'node:test';
import assert from 'node:assert/strict';
import { agentesDaBarra, conversasPorDia, esperandoPorAgente, trabalhandoPorAgente } from './barra-lista.mjs';

const agora = new Date(2026, 11, 13, 21, 0); // Sunday, 13 Dec 2026, local time
const ag = (id, grupo = '', extra = {}) => ({ id, nome: id, grupo, ...extra });

test('agentesDaBarra: same order as Team (Revy, loose, groups), without group titles', () => {
  const lista = [ag('dev', 'Trabalho'), ag('revy', '', { revy: true }), ag('solto'), ag('casa', 'Pessoal'), ag('zap', 'trabalho ')];
  assert.deepEqual(agentesDaBarra({ agentes: lista }).map((x) => x.agente.id), ['revy', 'solto', 'casa', 'dev', 'zap']);
});

test('agentesDaBarra: only open conversation agent stays open; outside conversation, none', () => {
  const lista = [ag('revy', '', { revy: true }), ag('dev')];
  assert.deepEqual(agentesDaBarra({ agentes: lista, aberto: 'dev' }).map((x) => x.aberto), [false, true]);
  assert.deepEqual(agentesDaBarra({ agentes: lista }).map((x) => x.aberto), [false, false]);
});

test('agentesDaBarra: waiting yes beats working, like Team badge', () => {
  const lista = [ag('revy', '', { revy: true }), ag('dev'), ag('zap')];
  const r = agentesDaBarra({ agentes: lista, esperando: { dev: 2, revy: 0 }, trabalhando: new Set(['dev', 'zap']) });
  assert.deepEqual(r.map((x) => x.sinal), [null, { tipo: 'espera', n: 2 }, { tipo: 'trabalhando' }]);
});

test('agentesDaBarra: collaborator gets only Revy, bar shows only it', () => {
  const r = agentesDaBarra({ agentes: [{ id: 'revy', nome: 'Revy', personagem: 'revy' }], aberto: 'revy' });
  assert.deepEqual(r.map((x) => [x.agente.id, x.aberto]), [['revy', true]]);
  assert.deepEqual(agentesDaBarra({ agentes: null }), []);
});

const conv = (id, quando) => ({ id, titulo: id, quando });

test('conversasPorDia: Today, Yesterday and Earlier, in list order, with each short time', () => {
  const r = conversasPorDia([
    conv('a', new Date(2026, 11, 13, 9, 47).toISOString()),
    conv('b', new Date(2026, 11, 13, 0, 5).toISOString()),
    conv('c', new Date(2026, 11, 12, 23, 59).toISOString()), // day change: yesterday
    conv('d', new Date(2026, 11, 10, 8, 0).toISOString()), // Thursday
    conv('e', new Date(2026, 11, 6, 8, 0).toISOString()), // 7 days: the date
  ], agora);
  assert.deepEqual(r.map((g) => [g.dia, g.itens.map((i) => [i.conversa.id, i.hora])]), [
    ['Hoje', [['a', '09:47'], ['b', '00:05']]],
    ['Ontem', [['c', '23:59']]],
    ['Antes', [['d', 'qui'], ['e', '06/12']]],
  ]);
});

test('conversasPorDia: unreadable date goes to Earlier without time; empty list has no group', () => {
  const r = conversasPorDia([conv('a', 'lixo'), conv('b', undefined)], agora);
  assert.deepEqual(r.map((g) => [g.dia, g.itens.map((i) => [i.conversa.id, i.hora])]), [['Antes', [['a', ''], ['b', '']]]]);
  assert.deepEqual(conversasPorDia([], agora), []);
});

test('esperandoPorAgente: live requests per agent (agentless is Revy), waiting cards count on pipeline agent', () => {
  const agentes = [ag('revy', '', { revy: true }), ag('dev', '', { esteira: {} }), ag('zap')];
  const pendentes = [{ agente: 'zap', expira: 2000 }, { expira: 2000 }, { agente: 'zap', expira: 2000 }, { agente: 'zap', expira: 500 }];
  const cards = [{ tipo: 'aprovar' }, { tipo: 'pergunta' }, { tipo: 'outra-coisa' }, { tipo: 'pr-pronta' }, null]; // PR ready without comment: only bell shows
  assert.deepEqual(esperandoPorAgente({ agentes, pendentes, cards, agora: 1000 }), { zap: 2, revy: 1, dev: 2 });
  assert.deepEqual(esperandoPorAgente({ agentes: [ag('revy')], pendentes: null, cards: [{ tipo: 'aprovar' }], agora: 1000 }), {});
  // A card taken out of the Team page is not counted.
  assert.deepEqual(esperandoPorAgente({ agentes, pendentes: [], cards: [{ tipo: 'travou', dismissed: true }, { tipo: 'conferir' }], agora: 1000 }), { dev: 1 });
});

test('trabalhandoPorAgente: running turns, by each agent (agentless is Revy)', () => {
  assert.deepEqual([...trabalhandoPorAgente([{ conversa: 'a' }, { conversa: 'b', agente: 'dev' }, null])].sort(), ['dev', 'revy']);
  assert.deepEqual([...trabalhandoPorAgente(undefined)], []);
});
