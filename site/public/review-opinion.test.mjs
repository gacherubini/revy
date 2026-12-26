import test from 'node:test';
import assert from 'node:assert/strict';
import { partesDoParecer } from './review-opinion.mjs';

test('inline numbered opinion: label, items and final note', () => {
  const p = partesDoParecer("Falhas: 1) a descrição diverge. 2) o contato 'vem da lista dela'. 4) os casos não testam o formato. 6) cita 'ACIC'. Item 3 sem sobreposição indevida.");
  assert.equal(p.rotulo, 'Falhas');
  assert.deepEqual(p.itens, ['a descrição diverge.', "o contato 'vem da lista dela'.", 'os casos não testam o formato.', "cita 'ACIC'."]);
  assert.equal(p.resto, 'Item 3 sem sobreposição indevida.');
});

test('"- " items one per line; mid-sentence hyphen does not break', () => {
  const p = partesDoParecer('- falta caso de recusa\n- sobrepõe anotar - log com o fluxo');
  assert.deepEqual(p, { rotulo: '', itens: ['falta caso de recusa', 'sobrepõe anotar - log com o fluxo'], resto: '' });
});

test('unnumbered text stays', () => {
  assert.deepEqual(partesDoParecer('claro, casos cobrem tudo'), { rotulo: '', itens: [], resto: 'claro, casos cobrem tudo' });
  assert.deepEqual(partesDoParecer(''), { rotulo: '', itens: [], resto: '' });
  assert.equal(partesDoParecer('cobra R$ 2. ok').resto, 'cobra R$ 2. ok');
});
