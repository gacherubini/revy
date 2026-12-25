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

test('pendenciaDoTexto: lê prazos em inglês com by, today, tomorrow e dias da semana', () => {
  // 2026-10-29 é quinta-feira (getDay() === 4).
  assert.deepEqual(pendenciaDoTexto('Send the contract by Friday', hoje), {
    tipo: 'pendência', ate: '2026-10-30', texto: 'Send the contract',
  });
  assert.deepEqual(pendenciaDoTexto('Call client today', hoje), {
    tipo: 'pendência', ate: '2026-10-29', texto: 'Call client',
  });
  assert.deepEqual(pendenciaDoTexto('Reply by tomorrow', hoje), {
    tipo: 'pendência', ate: '2026-10-30', texto: 'Reply',
  });
  assert.deepEqual(pendenciaDoTexto('Review draft by Monday', hoje), {
    tipo: 'pendência', ate: '2026-11-02', texto: 'Review draft',
  });
  assert.deepEqual(pendenciaDoTexto('Ship report by Thursday', hoje), {
    tipo: 'pendência', ate: '2026-11-05', texto: 'Ship report',
  });
  assert.deepEqual(pendenciaDoTexto('Plan sprint Sunday', hoje), {
    tipo: 'pendência', ate: '2026-11-01', texto: 'Plan sprint',
  });
  assert.deepEqual(pendenciaDoTexto('Send the contract', hoje), {
    tipo: 'pendência', texto: 'Send the contract',
  });
});

test('pendenciaDoTexto: mantém datas e dias da semana em português', () => {
  assert.deepEqual(pendenciaDoTexto('Mandar o contrato até sexta', hoje), {
    tipo: 'pendência', ate: '2026-10-30', texto: 'Mandar o contrato',
  });
  assert.deepEqual(pendenciaDoTexto('Revisar na segunda-feira', hoje), {
    tipo: 'pendência', ate: '2026-11-02', texto: 'Revisar',
  });
  assert.deepEqual(pendenciaDoTexto('Confirmar amanha', hoje), {
    tipo: 'pendência', ate: '2026-10-30', texto: 'Confirmar',
  });
  assert.deepEqual(pendenciaDoTexto('Pagar hoje', hoje), {
    tipo: 'pendência', ate: '2026-10-29', texto: 'Pagar',
  });
  assert.deepEqual(pendenciaDoTexto('Entregar laudo até 15/12', hoje), {
    tipo: 'prazo', ate: '2026-12-15', texto: 'Entregar laudo',
  });
});
