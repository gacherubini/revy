import { test } from "node:test";
import assert from "node:assert/strict";
import { criarCapacidade } from "./capacity.mjs";
import { GB } from "./resources.mjs";

const PC = { livre: 25 * GB, total: 32 * GB, nucleos: 8, cpu: 0.1 };
const banco = { consultar: async () => ({ rows: [] }) };

test("slots and heavy turn come from the same measure; before it, the smallest computer's", async () => {
  let chegou; const medir = () => new Promise((ok) => { chegou = ok; });
  const c = criarCapacidade({ banco, env: {}, medir });
  assert.equal(c.vagas.livres(), 3);
  await c.vez.pedir(1);
  chegou(PC); await c.pronta;
  assert.equal(c.vagas.livres(), 12);
  const dois = c.vez.pedir(2);
  await new Promise(setImmediate); chegou(PC);
  await dois;
  assert.deepEqual([c.vez.situacao(1), c.vez.situacao(2)], [{ com: true }, { com: true }]);
});

test("CLAUDE_PROCESSOS_MAX wins over the measure", async () => {
  const c = criarCapacidade({ banco, env: { CLAUDE_PROCESSOS_MAX: "2" }, medir: async () => PC });
  await c.pronta;
  assert.equal(c.vagas.livres(), 2);
});

test("a measure that fails leaves the smallest limits and is tried again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const medidas = [new Error("x"), null, PC];
  const c = criarCapacidade({ banco, env: {}, medir: async () => { const m = medidas.shift(); if (m instanceof Error) throw m; return m; } });
  await c.pronta;
  assert.equal(c.vagas.livres(), 3);
  for (const livres of [3, 12]) { t.mock.timers.tick(60_000); await new Promise(setImmediate); assert.equal(c.vagas.livres(), livres); }
});
