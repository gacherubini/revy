import test from 'node:test';
import assert from 'node:assert/strict';
import { separarConexoes } from './split-connections.mjs';

test('separarConexoes: browser and timesheet (conta: true) go to apps; fixed sources out', () => {
  const nav = { id: 'navegador', nome: 'Navegador', estado: 'configurado', conta: true };
  const ts = { id: 'timesheet', nome: 'Timesheet', estado: 'configurado', conta: true };
  const fixas = ['brain', 'telegram', 'modelo'].map((id) => ({ id, estado: 'configurado' }));
  const { itens, soApps } = separarConexoes([...fixas, nav, ts]);
  assert.deepEqual(soApps, [nav, ts]);
  assert.deepEqual(itens, []);
});

test('separarConexoes: browser without account (tokenless) not in', () => {
  assert.deepEqual(separarConexoes([{ id: 'navegador', estado: 'sem token' }]).soApps, []);
});
