import { test } from "node:test";
import assert from "node:assert/strict";
import { VALIDADE_TROCA_MS, criarTroca, troca } from "./reply-swap.mjs";

const SESSAO = "agent:gustavo:telegram:direct:5551900000099";

test("swap: same session final answer becomes question, once only", () => {
  const t = criarTroca();
  t.guardar(SESSAO, "+5551900000099", "*Você quer mandar um e-mail?*");
  assert.equal(t.tirar({ sessao: SESSAO, kind: "final" }), "*Você quer mandar um e-mail?*");
  assert.equal(t.tirar({ sessao: SESSAO, kind: "final" }), null);
});

test("swap: tool summary and partial block do not carry question", () => {
  const t = criarTroca();
  t.guardar(SESSAO, "+5551900000099", "pergunta");
  assert.equal(t.tirar({ sessao: SESSAO, kind: "tool" }), null);
  assert.equal(t.tirar({ sessao: SESSAO, kind: "block" }), null);
  assert.equal(t.tirar({ sessao: SESSAO, kind: "final" }), "pergunta");
});

test("swap: without session key, finds by chat, in pure id or with prefix", () => {
  const t = criarTroca();
  t.guardar(SESSAO, "+5551900000099", "pergunta");
  assert.equal(t.tirar({ numeros: ["+5551999999999"], kind: "final" }), null);
  assert.equal(t.tirar({ numeros: [undefined, "+5551900000099"], kind: "final" }), "pergunta");
  t.guardar(SESSAO, "+5551900000099", "outra");
  assert.equal(t.tirar({ numeros: ["+5551900000099"], kind: "final" }), "outra");
});

test("swap: another session does not take this one's question", () => {
  const t = criarTroca();
  t.guardar(SESSAO, "+5551900000099", "pergunta");
  assert.equal(t.tirar({ sessao: "agent:ana:telegram:direct:5551911112222", numeros: ["+5551911112222"], kind: "final" }), null);
  assert.equal(t.tirar({ sessao: SESSAO, kind: "final" }), "pergunta");
});

test("swap: question stored over 2 min does not swap next answer", () => {
  let agora = 1_000;
  const t = criarTroca({ agora: () => agora });
  t.guardar(SESSAO, "+5551900000099", "pergunta");
  agora += VALIDADE_TROCA_MS + 1;
  assert.equal(t.tirar({ sessao: SESSAO, kind: "final" }), null);
});

test("swap: new question of same session replaces previous", () => {
  const t = criarTroca();
  t.guardar(SESSAO, "+5551900000099", "teste 6");
  t.guardar(SESSAO, "+5551900000099", "teste 7");
  assert.equal(t.tirar({ sessao: SESSAO, kind: "final" }), "teste 7");
  assert.equal(t.tirar({ sessao: SESSAO, kind: "final" }), null);
});

test("swap: module instance is same in every process import", async () => {
  const outra = await import(`./reply-swap.mjs?segunda=${Date.now()}`);
  assert.notEqual(outra.troca, undefined);
  troca.guardar("agent:x:telegram:direct:5551900000000", "+5551900000000", "compartilhada");
  assert.equal(outra.troca.tirar({ sessao: "agent:x:telegram:direct:5551900000000", kind: "final" }), "compartilhada");
});

test("approval question and skill summary go together, question first, in any write order", () => {
  const t = criarTroca();
  t.guardar(SESSAO, "+5551900000099", "pergunta");
  t.guardar(SESSAO, "+5551900000099", "resumo", { resumo: true });
  assert.equal(t.tirar({ sessao: SESSAO, kind: "final" }), "pergunta\n\nresumo");
  t.guardar(SESSAO, "+5551900000099", "resumo", { resumo: true });
  t.guardar(SESSAO, "+5551900000099", "pergunta");
  assert.equal(t.tirar({ sessao: SESSAO, kind: "final" }), "pergunta\n\nresumo");
  t.guardar(SESSAO, "+5551900000099", "só resumo", { resumo: true });
  assert.equal(t.tirar({ sessao: SESSAO, kind: "final" }), "só resumo");
  assert.equal(t.tirar({ sessao: SESSAO, kind: "final" }), null);
});
