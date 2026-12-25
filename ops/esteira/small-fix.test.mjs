import test from "node:test";
import assert from "node:assert/strict";
import { modeloDaEtapa } from "./config.mjs";
import { isSmallFix, modelForDev, onlyCorrections } from "./small-fix.mjs";

const ev = (tipo, dados = {}) => ({ tipo, dados });
const found = (id, local, bloqueante = true) => ({ id, local, texto: "x", bloqueante });
const back = (origem, itens, extra = {}) => ({ origem, itens, ...extra });
const small = (...rounds) => isSmallFix(rounds.map((r) => ev("volta", r)), rounds.at(-1));
const dev = (dados = {}) => ev("etapa", { etapa: "dev", nova: true, ...dados });

test("small fix: minor findings always, up to three blocking ones, and nothing else", () => {
  const minor = Array.from({ length: 11 }, (_, i) => found(i < 5 ? `R${i}` : `S${i}`, "a.mjs:1", false));
  assert.equal(small(back("review", minor)), true);
  assert.equal(small(back("review", [found("R1", "a.mjs:1"), found("R2", "b.mjs:2"), found("R3", "c.mjs:3"), ...minor])), true);
  assert.equal(small(back("review", [1, 2, 3, 4].map((n) => found(`R${n}`, `a${n}.mjs:1`)))), false, "muitos bloqueantes");
  assert.equal(small(back("review", [found("S1", "a.mjs:1")])), false, "bloqueante da Segurança");
  assert.equal(small(back("qa", [{ numero: 2, titulo: "x" }])), true);
  for (const origem of ["dono", "decisao", "checagem", "ci", "comentario", "conflito"]) assert.equal(small(back(origem, ["texto"])), false, origem);
  assert.equal(small(back("review", [])), false);
  assert.equal(small(back("review", ["texto solto"])), false, "achado sem forma não é pequeno");
  assert.equal(isSmallFix([], null), false);
});

test("small fix: a finding that came back unsolved goes to the card's model", () => {
  const first = back("review", [found("R1", "src/a.mjs:10")]);
  assert.equal(small(first, back("review", [found("R1", "src/a.mjs:14-18")])), false, "mesmo achado, linha andou");
  assert.equal(small(first, back("review", [found("R2", "src/a.mjs:14")])), true, "outro achado no mesmo arquivo");
  assert.equal(small(first, back("review", [found("R1", "src/b.mjs:3")])), true, "número reaproveitado em outro lugar");
  assert.equal(small(back("qa", [{ numero: 2 }]), back("qa", [{ numero: 2 }])), false);
  assert.equal(small(back("qa", [{ numero: 2 }]), first), true);
});

test("model for Dev: the session never changes model midway; hard ones start again on the card's", () => {
  const b = back("review", [found("R1", "a.mjs:1")]), failed = ev("volta", back("checagem", ["saída"]));
  const events = [dev(), ev("volta", b)];
  assert.deepEqual(modelForDev({ events, back: b, resume: false }), { light: true, resume: false });
  assert.deepEqual(modelForDev({ events, back: b, resume: false, conflicts: true }), { light: false, resume: false });
  assert.deepEqual(modelForDev({ events: [], back: null, resume: false }), { light: false, resume: false }, "a primeira escrita");
  const light = [...events, dev({ light: true })];
  assert.deepEqual(modelForDev({ events: light, back: null, resume: true }), { light: true, resume: true });
  assert.deepEqual(modelForDev({ events: [...light, failed, ev("etapa", { etapa: "dev", nova: false })], back: failed.dados, resume: true }), { light: true, resume: true });
  assert.deepEqual(modelForDev({ events: [...light, failed, failed], back: failed.dados, resume: true }), { light: false, resume: false }, "falhou duas vezes nos testes");
  assert.deepEqual(modelForDev({ events: [...light, ev("volta", back("dono", ["faz mais"]))], back: back("dono", ["faz mais"]), resume: true }), { light: false, resume: false });
  assert.deepEqual(modelForDev({ events: [dev(), failed, failed], back: failed.dados, resume: true }), { light: false, resume: true }, "sessão do modelo do card continua");
});

test("light only changes the account's Claude; a chosen DeepSeek or Ember stays", () => {
  for (const modelo of [undefined, "claude-code"]) {
    assert.equal(modeloDaEtapa({ modelo }, "dev", { light: true }), "sonnet");
    assert.equal(modeloDaEtapa({ modelo }, "dev"), modelo);
  }
  assert.equal(modeloDaEtapa({ modelo: "claude-code-deepseek" }, "dev", { light: true }), "claude-code-deepseek");
  assert.equal(modeloDaEtapa({ modelo: "claude-code" }, "produto", { light: true }), "claude-code");
});

test("only corrections: the owner's request or a new ticket is new work", () => {
  assert.equal(onlyCorrections([]), true);
  assert.equal(onlyCorrections([ev("volta", { origem: "review" }), ev("checagem", { ok: true }), dev()]), true);
  assert.equal(onlyCorrections([ev("volta", { origem: "dono" })]), false);
  assert.equal(onlyCorrections([ev("subcard")]), false);
});
