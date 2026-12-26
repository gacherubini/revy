import test from "node:test";
import assert from "node:assert/strict";
import { GB } from "./resources.mjs";
import { arquivoEmComum, arquivosDoPlano, cabeOutroCard, cardDaEspera, motivoDaEspera, tetoDeCards } from "./place.mjs";

test("tetoDeCards: 1 on 8 GB VPS, up to cap on 32 GB PC; few cores or no measure, 1", () => {
  const maquina = (gb, nucleos) => ({ total: gb * GB, nucleos });
  assert.equal(tetoDeCards(maquina(7.6, 4), 3), 1);
  assert.equal(tetoDeCards(maquina(15.6, 8), 3), 2);
  assert.equal(tetoDeCards(maquina(31.7, 16), 3), 3);
  assert.equal(tetoDeCards(maquina(31.7, 16), 2), 2);
  assert.equal(tetoDeCards(maquina(31.7, 16), 1), 1);
  assert.equal(tetoDeCards(maquina(31.7, 2), 3), 1);
  assert.equal(tetoDeCards(maquina(2, 1), 3), 1);
  assert.equal(tetoDeCards(null, 3), 1);
  assert.equal(tetoDeCards({ total: 32 * GB }, 3), 1);
});

test("cabeOutroCard: asks free memory now, with reserve, and CPU slack; without measure, does not fit", () => {
  assert.equal(cabeOutroCard({ livre: 5 * GB, cpu: 0.3 }), true);
  assert.equal(cabeOutroCard({ livre: 4.9 * GB, cpu: 0.3 }), false);
  assert.equal(cabeOutroCard({ livre: 20 * GB, cpu: 0.95 }), false);
  assert.equal(cabeOutroCard({ livre: 20 * GB, cpu: null }), false);
  assert.equal(cabeOutroCard(null), false);
});

test("arquivosDoPlano: paths in text and loose names in backticks; web address, version and fraction do not enter", () => {
  const plano = "Mexe em `ops/pipeline/config.mjs` e ./site/public/conversation.js (ver src/app/[id]/page.tsx). Atualiza `package.json`.\nVer https://x.com/a/b.html, e/ou 1/2, versão 1.2.3, Node.js.";
  assert.deepEqual(arquivosDoPlano(plano).sort(), ["ops/pipeline/config.mjs", "package.json", "site/public/conversation.js", "src/app/[id]/page.tsx"]);
  assert.deepEqual(arquivosDoPlano("site\\public\\a.css"), ["site/public/a.css"]);
  assert.deepEqual(arquivosDoPlano(null), []);
});

test("arquivoEmComum: equal, or path end; loose name does not match folder one", () => {
  assert.equal(arquivoEmComum(["a/b.js", "ops/x/c.mjs"], ["x/c.mjs"]), "ops/x/c.mjs");
  assert.equal(arquivoEmComum(["package.json"], ["package.json"]), "package.json");
  assert.equal(arquivoEmComum(["index.js"], ["src/index.js"]), null);
  assert.equal(arquivoEmComum(["a/bc.js"], ["c.js", "a/b.js"]), null);
  assert.equal(arquivoEmComum([], ["a.js"]), null);
});

test("wait reason says which other card", () => {
  assert.equal(cardDaEspera(motivoDaEspera(12)), 12);
  for (const m of [null, "limite da conta pessoal", "Review: achado R1 bloqueante"]) assert.equal(cardDaEspera(m), null);
});
