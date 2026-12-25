import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempoAte, restante, estadoDoRestante, linhaDaJanela, maisApertada, lidoHa, precisaLer } from './limites-formato.mjs';

const agora = Date.UTC(2026, 11, 17, 12, 0);
const min = 60_000, h = 60 * min, d = 24 * h;

test('tempoAte writes at most two units, largest first', () => {
  assert.equal(tempoAte(agora + 4 * h + 51 * min, agora), '4h 51m');
  assert.equal(tempoAte(agora + 5 * d + 14 * h + 20 * min, agora), '5d 14h');
  assert.equal(tempoAte(agora + 12 * min + 30_000, agora), '12m');
  assert.equal(tempoAte(agora + 3 * h, agora), '3h');
  assert.equal(tempoAte(agora + 2 * d, agora), '2d');
  assert.equal(tempoAte(agora + 30_000, agora), 'menos de 1m');
  assert.equal(tempoAte(agora - h, agora), 'menos de 1m');
  assert.equal(tempoAte(null, agora), '');
});

test('restante rounds and stays between 0 and 100', () => {
  assert.equal(restante(0.034), 97);
  assert.equal(restante(0.17), 83);
  assert.equal(restante(0), 100);
  assert.equal(restante(1), 0);
  assert.equal(restante(1.2), 0);
  assert.equal(restante(undefined), null);
});

test('estado follows Usage ruler: amber at 20% or less, pink when gone', () => {
  assert.equal(estadoDoRestante(97), 'ok');
  assert.equal(estadoDoRestante(21), 'ok');
  assert.equal(estadoDoRestante(20), 'atencao');
  assert.equal(estadoDoRestante(0), 'cheio');
  assert.equal(estadoDoRestante(null), 'sem');
});

test('linhaDaJanela builds name, used percent and renewal', () => {
  assert.deepEqual(linhaDaJanela({ id: 'sessao', uso: 0.03, renovaEm: agora + 4 * h + 51 * min }, agora),
    { nome: '5 horas', pct: 97, usado: 3, estado: 'ok', renova: 'Renova em 4h 51m', rotulo: '5 horas: 3% usado. Renova em 4h 51m.' });
  assert.equal(linhaDaJanela({ id: 'semana', uso: 0.17, renovaEm: agora + 5 * d + 14 * h }, agora).renova, 'Renova em 5d 14h');
  assert.equal(linhaDaJanela({ id: 'mes', uso: 0, renovaEm: null }, agora).renova, '');
  assert.equal(linhaDaJanela({ id: 'mes', uso: 0, renovaEm: null }, agora).rotulo, 'Mês: 0% usado.');
});

test('expired window does not become 100%: no number, asks read', () => {
  const l = linhaDaJanela({ id: 'sessao', uso: null, renovaEm: agora - h, vencida: true }, agora);
  assert.equal(l.pct, null);
  assert.equal(l.estado, 'sem');
  assert.equal(l.renova, 'Renovou depois da última leitura');
  assert.equal(maisApertada([{ id: 'sessao', uso: null, vencida: true }, { id: 'semana', uso: 0.5 }]).id, 'semana');
  assert.equal(maisApertada([{ id: 'sessao', uso: null, vencida: true }]), null);
});

test('precisaLer: over 30 min, no reading or renewed window', () => {
  const janelas = [{ id: 'sessao', uso: 0.1, renovaEm: agora + h }];
  assert.equal(precisaLer({ lidoEm: agora - 10 * min, janelas }, agora), false);
  assert.equal(precisaLer({ lidoEm: agora - 30 * min, janelas }, agora), false);
  assert.equal(precisaLer({ lidoEm: agora - 31 * min, janelas }, agora), true);
  assert.equal(precisaLer({ lidoEm: agora - 2 * d, janelas }, agora), true);
  assert.equal(precisaLer({ lidoEm: null, janelas }, agora), true);
  assert.equal(precisaLer({ lidoEm: agora, janelas: [] }, agora), true);
  assert.equal(precisaLer({ lidoEm: agora - min, janelas: [{ id: 'sessao', uso: null, vencida: true }] }, agora), true);
  assert.equal(precisaLer({ lidoEm: agora - min, janelas: [{ id: 'sessao', uso: 0.2, renovaEm: agora - 1 }] }, agora), true);
});

test('maisApertada picks window with least left', () => {
  const j = maisApertada([{ id: 'sessao', uso: 0.03 }, { id: 'semana', uso: 0.85 }, { id: 'mes', uso: 0.4 }]);
  assert.equal(j.id, 'semana');
  assert.equal(j.pct, 15);
  assert.equal(maisApertada([]), null);
});

test('lidoHa', () => {
  assert.equal(lidoHa(agora - 20_000, agora), 'Lido agora');
  assert.equal(lidoHa(agora - 3 * min, agora), 'Lido há 3 min');
  assert.equal(lidoHa(agora - 5 * h, agora), 'Lido há 5 h');
  assert.equal(lidoHa(agora - 3 * d, agora), 'Lido há 3 dias');
  assert.equal(lidoHa(undefined, agora), '');
});
