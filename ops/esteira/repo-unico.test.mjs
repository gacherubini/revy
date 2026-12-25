import { test } from "node:test";
import assert from "node:assert/strict";
import { repoUnico } from "./repo-unico.mjs";

const STORE = { nome: "store", repos: ["ana/shop-web"] };
const unico = (pedido, o = {}) => repoUnico({ pedido, recentes: ["ana/shop-web"], projetos: [STORE], ...o });

test("one repo everywhere: starts on it, with or without name in request", () => {
  for (const pedido of ["Button to remove an item from the cart", "In the store project, add a remove button", "Botão de tirar item no projeto store.", "Arruma o carrinho do shop-web", "The store repo needs a remove button"]) assert.equal(unico(pedido), "ana/shop-web", pedido);
  assert.equal(repoUnico({ pedido: "Fix the cart", recentes: ["Ana/Shop-Web"], usados: ["ana/shop-web"], projetos: [] }), "ana/shop-web");
});

test("more than one possible repo: asks", () => {
  assert.equal(unico("Fix the cart", { recentes: ["ana/shop-web", "ana/blog"] }), null);
  assert.equal(unico("Fix the cart", { usados: ["ana/blog"] }), null);
  assert.equal(unico("Fix the store", { projetos: [STORE, { nome: "blog", repos: ["ana/blog"] }] }), null);
  assert.equal(unico("Fix the cart", { projetos: [], recentes: [] }), null);
});

test("without GitHub list, only what request cites by name counts", () => {
  assert.equal(unico("Fix the cart", { recentes: [] }), null);
  assert.equal(unico("Fix the cart in the store project", { recentes: [] }), "ana/shop-web");
});

test("request speaks of other place or new thing: asks", () => {
  for (const pedido of ["Fix the login in bob/api", "Fix the login in the billing project", "Arruma o login no projeto cobranca", "Fix the blog header", "New project called bakery", "Um site novo para a padaria",
    "See https://github.com/bob/api and copy it", "Fix https://gitlab.com/ana/api", "Fix the billing repo"]) assert.equal(unico(pedido, { projetos: [STORE, { nome: "blog", repos: [] }], candidatos: /github\.com/.test(pedido) ? ["bob/api"] : [] }), null, pedido);
});

test("chat-built request (title, marks and quoted talk) also finds single repo", async () => {
  const { MARCA_DA_FALA, MARCA_DO_TITULO } = await import("../../site/servidor/tarefas-do-chat.mjs");
  for (const detalhe of ["", "Each line of the cart gets a button."]) assert.equal(unico(`Add a remove button in the store project\n\n${MARCA_DO_TITULO(detalhe)}\n${detalhe}\n\n${MARCA_DA_FALA(false)}\n> In the store project, add a button to remove an item from the cart`), "ana/shop-web");
});
