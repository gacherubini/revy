import test from 'node:test';
import assert from 'node:assert/strict';
import { dataDoTexto, pendenciaDoTexto } from './fato-texto.mjs';

const hoje = new Date(2026, 9, 29);

test('dataDoTexto: dia futuro fica no ano; dia que já passou vai para o próximo', () => {
  assert.equal(dataDoTexto('laudo até 15/12', hoje), '2026-12-15');
  assert.equal(dataDoTexto('laudo até 29/10', hoje), '2026-10-29');
  assert.equal(dataDoTexto('laudo até 5/10', hoje), '2027-10-05');
  assert.equal(dataDoTexto('laudo até 28/10', hoje), '2027-10-28');
  assert.equal(dataDoTexto('laudo até 3/1', hoje), '2027-01-03');
});

test('dataDoTexto: sem data ou data impossível devolve vazio', () => {
  assert.equal(dataDoTexto('laudo', hoje), '');
  assert.equal(dataDoTexto('até 31/2', hoje), '');
  assert.equal(dataDoTexto('até 40/13', hoje), '');
});

test('pendenciaDoTexto: dia solto no fim, em inglês e em português', () => {
  // 2026-10-29 é uma quinta-feira
  assert.deepEqual(pendenciaDoTexto('Send the contract by Friday', hoje), { tipo: 'pendência', ate: '2026-10-30', texto: 'Send the contract' });
  assert.deepEqual(pendenciaDoTexto('Send the contract Monday', hoje), { tipo: 'pendência', ate: '2026-11-02', texto: 'Send the contract' });
  assert.equal(pendenciaDoTexto('Call the client by today', hoje).ate, '2026-10-29');
  assert.equal(pendenciaDoTexto('Call the client by Tomorrow', hoje).ate, '2026-10-30');
  assert.equal(pendenciaDoTexto('Send it by Thursday', hoje).ate, '2026-11-05');
  assert.deepEqual(pendenciaDoTexto('Enviar o contrato até sexta', hoje), { tipo: 'pendência', ate: '2026-10-30', texto: 'Enviar o contrato' });
  assert.equal(pendenciaDoTexto('Ligar amanhã', hoje).ate, '2026-10-30');
});

test('pendenciaDoTexto: prazo com data e texto sem dia', () => {
  assert.deepEqual(pendenciaDoTexto('laudo até 15/12', hoje), { tipo: 'prazo', ate: '2026-12-15', texto: 'laudo' });
  assert.deepEqual(pendenciaDoTexto('Send the contract', hoje), { tipo: 'pendência', texto: 'Send the contract' });
});
