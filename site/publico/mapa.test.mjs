import test from 'node:test';
import assert from 'node:assert/strict';
import { ligacoes, rotuloDoAnel } from './mapa.mjs';
import { rotinasDoAgente } from './vista.mjs';

const revy = { id: 'revy', nome: 'Revy', revy: true, contas: ['gmail', 'drive'] };
const financas = { id: 'financas', nome: 'Finanças', contas: ['gmail'] };
const base = { pessoas: [], skills: [{ id: 's' }], conexoes: [{ id: 'gmail' }, { id: 'drive' }] };

test('agent account links to it; Revy-only one links to Revy only; deleted agent routine goes to Revy', () => {
  const pares = ligacoes({ ...base, agentes: [revy, financas], crons: [{ id: 'c', agente: 'apagado' }, { id: 'sem' }, { id: 'd', agente: 'financas' }] });
  assert.ok(pares.some(([a, b]) => a === 'pessoa:financas' && b === 'fonte:gmail'));
  assert.ok(pares.some(([a, b]) => a === 'pessoa:revy' && b === 'cron:c'));
  assert.ok(pares.some(([a, b]) => a === 'pessoa:revy' && b === 'cron:sem'));
  assert.ok(pares.some(([a, b]) => a === 'pessoa:financas' && b === 'cron:d'));
  assert.deepEqual(pares.filter(([a, b]) => b === 'fonte:drive'), [['pessoa:revy', 'fonte:drive']]);
  assert.deepEqual(pares.filter(([a]) => a === 'pessoa:financas').map(p => p[1]).sort(), ['cron:d', 'fonte:gmail']);
  assert.ok(pares.some(([a, b]) => a === 'agente:agente' && b === 'pessoa:financas'));
  assert.ok(pares.some(([a, b]) => a === 'agente:agente' && b === 'skill:s'));
});

test('without agents map links people as before', () => {
  const estado = { pessoas: [{ id: 'ana', telegram: true }, { id: 'bia' }], conexoes: [{ id: 'telegram' }, { id: 'gmail' }], skills: [{ id: 's' }], crons: [{ id: 'c', pessoa: 'ana' }, { id: 'x', pessoa: 'fora' }] };
  assert.deepEqual(ligacoes(estado), [
    ['agente:agente', 'pessoa:ana'], ['pessoa:ana', 'fonte:telegram'], ['agente:agente', 'pessoa:bia'],
    ['pessoa:ana', 'cron:c'], ['agente:agente', 'cron:x'], ['agente:agente', 'skill:s'],
    ['agente:agente', 'fonte:telegram'], ['agente:agente', 'fonte:gmail'],
  ]);
});

test('ring label is AGENTES with agents and PESSOAS without', () => {
  assert.equal(rotuloDoAnel({ agentes: [revy] }), 'AGENTES');
  assert.equal(rotuloDoAnel({ pessoas: [] }), 'PESSOAS');
});

test('selecting agent filters its routines; agentless or deleted agent one is Revy\'s', () => {
  const estado = { agentes: [revy, financas], crons: [{ id: 'a', agente: 'financas' }, { id: 'b', agente: 'apagado' }, { id: 'c' }, { id: 'd', agente: 'revy' }] };
  assert.deepEqual(rotinasDoAgente(estado, 'financas').map(c => c.id), ['a']);
  assert.deepEqual(rotinasDoAgente(estado, 'revy').map(c => c.id), ['b', 'c', 'd']);
});
