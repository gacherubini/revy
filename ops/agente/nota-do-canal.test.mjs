import { test } from "node:test";
import assert from "node:assert/strict";
import { notaDaProspeccao, notaDoDesenvolvedor } from "./nota-do-canal.mjs";

const dev = { nome: "Dev", esteira: { etapas: {} } };

test("with pipeline and domain, note has agent conversation link", () => {
  const n = notaDoDesenvolvedor({ agente: dev, id: "dev", dominio: " HTTPS://Painel.Exemplo.com/ " });
  assert.match(n, /https:\/\/painel\.exemplo\.com\/conversa\?agente=dev/);
  assert.match(n, /card, spec, PR/);
});

test("with pipeline and no domain, points to conversation by name", () => {
  const n = notaDoDesenvolvedor({ agente: dev, id: "dev", dominio: "" });
  assert.match(n, /no painel, na conversa de Dev/);
  assert.doesNotMatch(n, /https:/);
});

test("without pipeline, note is empty", () => {
  assert.equal(notaDoDesenvolvedor({ agente: { nome: "Finanças" }, id: "financas", dominio: "x.com" }), "");
  assert.equal(notaDoDesenvolvedor({ id: "ghost", dominio: "x.com" }), "");
});

test("prospecting: with domain note has conversation link; common agent stays empty", () => {
  const n = notaDaProspeccao({ agente: { nome: "Vendas", prospeccao: {} }, id: "vendas", dominio: "painel.exemplo.com" });
  assert.match(n, /https:\/\/painel\.exemplo\.com\/conversa\?agente=vendas/);
  assert.match(notaDaProspeccao({ agente: { nome: "Vendas", prospeccao: {} }, id: "vendas" }), /na conversa de Vendas/);
  assert.equal(notaDaProspeccao({ agente: { nome: "Finanças" }, id: "financas", dominio: "x.com" }), "");
});
