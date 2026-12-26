import { test } from "node:test";
import assert from "node:assert/strict";
import { DUAS_TAREFAS_COM_8_GB, cabeOutraPesada, limitesDaMaquina } from "./machine-limits.mjs";
import { GB } from "./resources.mjs";

const de = (gb, nucleos, opcoes) => limitesDaMaquina({ total: gb * GB, livre: gb * GB, nucleos, cpu: 0 }, opcoes);
const entre = (n, [a, b], nome) => assert.ok(n >= a && n <= b, `${nome}: ${n} fora de ${a} a ${b}`);

test("targets are reached and never passed, with what each size really reports", () => {
  for (const gb of [15.2, 15.6, 16]) { const l = de(gb, 8); entre(l.tarefas, [4, 5], `tarefas ${gb}`); entre(l.pesadas, [1, 2], `pesadas ${gb}`); }
  for (const gb of [31, 31.3, 32]) { const l = de(gb, 8); entre(l.tarefas, [8, 10], `tarefas ${gb}`); entre(l.pesadas, [3, 4], `pesadas ${gb}`); }
  for (const gb of [48, 64, 128, 512]) assert.equal(de(gb, 64).tarefas, 10);
});

test("8 GB gives 1 task while the switch is off, and 2 with 1 heavy when it is on", () => {
  assert.equal(DUAS_TAREFAS_COM_8_GB, false, "só liga depois da medição de verdade");
  for (const gb of [7.5, 7.6, 7.8, 8]) {
    assert.deepEqual(de(gb, 4), { tarefas: 1, pesadas: 1, processos: 3 });
    assert.deepEqual(de(gb, 4, { duasCom8: true }), { tarefas: 2, pesadas: 1, processos: 4 });
  }
  assert.equal(de(6, 4, { duasCom8: true }).tarefas, 1, "menos de 8 GB nunca ganha a segunda");
  assert.deepEqual(de(15.6, 8, { duasCom8: true }), de(15.6, 8), "o interruptor não mexe nos outros tamanhos");
});

test("few cores cut heavy turns, never light tasks", () => {
  for (const gb of [16, 24, 32, 64]) for (const n of [1, 2, 4, 8]) {
    assert.equal(de(gb, n).tarefas, de(gb, 64).tarefas, `${gb} GB com ${n}`);
    assert.ok(de(gb, n).pesadas <= Math.max(1, Math.floor(n / 2)), `${gb} GB com ${n}`);
  }
});

test("a bigger computer never gets less", () => {
  for (let gb = 1; gb < 80; gb += 0.5) {
    const a = de(gb, 16), b = de(gb + 0.5, 16);
    assert.ok(b.tarefas >= a.tarefas && b.pesadas >= a.pesadas, `${gb} GB`);
  }
});

test("handwritten cap lowers tasks and slots, never raises them; a bad one is ignored", () => {
  assert.deepEqual(de(32, 8, { teto: 2 }), { tarefas: 2, pesadas: 4, processos: 4 });
  assert.equal(de(16, 8, { teto: 10 }).tarefas, de(16, 8).tarefas);
  for (const teto of [undefined, null, 0, -1, NaN, "x"]) assert.equal(de(32, 8, { teto }).tarefas, 10, String(teto));
});

test("without a reading of memory or cores: 1 task and 1 heavy turn", () => {
  const um = { tarefas: 1, pesadas: 1, processos: 3 };
  for (const m of [null, undefined, {}, { total: 64 * GB }, { nucleos: 16 }, { total: NaN, nucleos: 16 }, { total: 64 * GB, nucleos: null }, { total: 0, nucleos: 0 }]) {
    assert.deepEqual(limitesDaMaquina(m), um);
    assert.deepEqual(limitesDaMaquina(m, { duasCom8: true }), um);
  }
});

test("room for one more heavy turn: free memory, those that just left, and CPU", () => {
  const m = (livre, cpu = 0.1) => ({ livre: livre * GB, cpu });
  assert.equal(cabeOutraPesada(m(4)), true);
  assert.equal(cabeOutraPesada(m(3.9)), false);
  assert.equal(cabeOutraPesada(m(6), { recentes: 1 }), false);
  assert.equal(cabeOutraPesada(m(6.5), { recentes: 1 }), true);
  assert.equal(cabeOutraPesada(m(20, 0.95)), false);
  for (const ruim of [null, {}, { livre: 20 * GB }, { livre: 20 * GB, cpu: null }, { cpu: 0 }]) assert.equal(cabeOutraPesada(ruim), false);
});
