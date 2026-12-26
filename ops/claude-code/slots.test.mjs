import test from "node:test";
import assert from "node:assert/strict";
import { criarVagas, esperarVaga, maximoDeProcessos } from "./slots.mjs";

test("maximum 2: third does not enter; releasing twice frees one", () => {
  const v = criarVagas({ maximo: 2 }); const a = v.tentar(); v.tentar();
  assert.equal(v.tentar(), null); a(); a(); assert.equal(v.livres(), 1);
});
test("with priority waiting, common yields last slot", () => {
  const v = criarVagas({ maximo: 1 }); v.esperar(1);
  assert.equal(v.livres(), 0);
  assert.equal(v.tentar(), null); assert.ok(v.tentar({ prioritaria: true }));
});
test("esperar(n) sets reserve, does not add; esperar(0) returns slot to common", () => {
  const v = criarVagas({ maximo: 2 }); v.esperar(1); v.esperar(1);
  assert.equal(v.livres(), 1);
  v.esperar(0);
  assert.equal(v.livres(), 2);
});
test("without maximum (Infinity) never refuses", () => {
  const v = criarVagas({ maximo: Infinity });
  for (let i = 0; i < 50; i++) assert.ok(v.tentar());
  assert.ok(v.livres() >= 1);
});
test("maximoDeProcessos: what the computer takes, with one slot for the chat and one for the owner's stage; the hand-written number wins", () => {
  const maquina = (gb, nucleos = 8) => ({ total: gb * 1024 ** 3, nucleos });
  assert.deepEqual([null, maquina(8), maquina(16), maquina(32)].map((m) => maximoDeProcessos({}, m)), [3, 3, 6, 12]);
  for (const invalido of ["0", "13", "2.5", "abc", ""]) assert.equal(maximoDeProcessos({ CLAUDE_PROCESSOS_MAX: invalido }, maquina(8)), 3, invalido);
  for (const n of [1, 2, 5, 10, 12]) assert.equal(maximoDeProcessos({ CLAUDE_PROCESSOS_MAX: String(n) }, maquina(8)), n);
  assert.equal(maximoDeProcessos({ CLAUDE_PROCESSOS_MAX: "2" }, maquina(32)), 2);
});
test("a maximum that is only known later is read at each try", () => {
  let maximo = 1;
  const v = criarVagas({ maximo: () => maximo }); v.tentar();
  assert.equal(v.tentar(), null);
  maximo = 2;
  assert.equal(v.livres(), 1); assert.ok(v.tentar());
});
test("esperarVaga: takes at once when slot free", async () => {
  const v = criarVagas({ maximo: 1 });
  const soltar = await esperarVaga(v, new AbortController().signal, { passo: 5 });
  assert.equal(v.livres(), 0); soltar(); assert.equal(v.livres(), 1);
});
test("esperarVaga: waits for the slot to come back", async () => {
  const v = criarVagas({ maximo: 1 }); const dona = v.tentar();
  const p = esperarVaga(v, new AbortController().signal, { passo: 5 });
  setTimeout(dona, 20);
  const soltar = await p;
  assert.equal(v.livres(), 0); soltar(); assert.equal(v.livres(), 1);
});
test("esperarVaga: aborted signal rejects with cancelled and leaves no slot taken", async () => {
  const v = criarVagas({ maximo: 1 }); const dona = v.tentar();
  const parar = new AbortController();
  const p = esperarVaga(v, parar.signal, { passo: 5 });
  setTimeout(() => parar.abort(), 10);
  await assert.rejects(p, (e) => e.cancelado === true);
  dona(); assert.equal(v.livres(), 1);
  await assert.rejects(esperarVaga(v, parar.signal, { passo: 5 }), (e) => e.cancelado === true);
  assert.equal(v.livres(), 1);
});
