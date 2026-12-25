import test from 'node:test';
import assert from 'node:assert/strict';
import { validarHorario } from '../../ops/aprovacao/crons.mjs';
import { DIAS, horarioCron, slugDeSkill, tipoDeCriacao } from './criar.mjs';

test('horarioCron builds 5 fields from time and days', () => {
  assert.equal(horarioCron('08:00', 'uteis'), '0 8 * * 1-5');
  assert.equal(horarioCron('17:30', 'todos'), '30 17 * * *');
  assert.equal(horarioCron('09:05', '5'), '5 9 * * 5');
  assert.equal(horarioCron('00:00', '0'), '0 0 * * 0');
});

test('every time screen offers passes executor validator', () => {
  for (const [dias] of DIAS) assert.doesNotThrow(() => validarHorario(horarioCron('23:59', dias)), dias);
});

test('horarioCron returns null for nonexistent time or days', () => {
  for (const hora of ['', '8', '24:00', '08:60', 'aa:bb', undefined]) assert.equal(horarioCron(hora, 'uteis'), null, String(hora));
  for (const dias of ['', '7', 'sempre', undefined]) assert.equal(horarioCron('08:00', dias), null, String(dias));
});

test('slugDeSkill strips accent, space and punctuation', () => {
  assert.equal(slugDeSkill('Resumo de Reunião'), 'resumo-de-reuniao');
  assert.equal(slugDeSkill('  fechar o mês!  '), 'fechar-o-mes');
  assert.equal(slugDeSkill('3 passos'), 'passos');
  assert.equal(slugDeSkill('---'), '');
  assert.equal(slugDeSkill('a'.repeat(80)).length, 64);
});

test('tipoDeCriacao accepts only routine and skill', () => {
  assert.equal(tipoDeCriacao('?criar=rotina'), 'rotina');
  assert.equal(tipoDeCriacao('?criar=skill'), 'skill');
  assert.equal(tipoDeCriacao('?criar=outra'), null);
  assert.equal(tipoDeCriacao(''), null);
});
