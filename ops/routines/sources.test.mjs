import test from "node:test";
import assert from "node:assert/strict";
import { lerFonte, repoDaBusca } from "./sources.mjs";

const falsoCom = (lista, falha) => ({ buscar: async () => { if (falha) throw new Error("GitHub: o gh saiu com erro (1)"); return lista; } });
const pr = { number: 7, title: "T", url: "https://github.com/a/b/pull/7", repository: { nameWithOwner: "a/b" }, author: { login: "ana" }, isDraft: false };

test("GitHub item has id slug#number", async () => {
  const itens = await lerFonte({ gatilho: { tipo: "github", alvo: "prs", consulta: "x" }, github: falsoCom([pr]) });
  assert.deepEqual(itens, [{ id: "a/b#7", titulo: "T", url: "https://github.com/a/b/pull/7", resumo: { autor: "ana" }, github: { slug: "a/b", numero: 7, autor: "ana" } }]);
});
test("issue item without isDraft and long title cut at 200", async () => {
  const { isDraft, ...issue } = pr;
  const itens = await lerFonte({ gatilho: { tipo: "github", alvo: "issues", consulta: "x" }, github: falsoCom([{ ...issue, title: "y".repeat(500) }]) });
  assert.equal(itens[0].titulo.length, 200);
  assert.equal(itens[0].id, "a/b#7");
});
test("GitHub item without repository or number skipped", async () => {
  const itens = await lerFonte({ gatilho: { tipo: "github", alvo: "prs", consulta: "x" }, github: falsoCom([{ title: "sem" }, pr]) });
  assert.equal(itens.length, 1);
});
test("gh exited with error: lerFonte throws", async () => {
  await assert.rejects(lerFonte({ gatilho: { tipo: "github", alvo: "prs", consulta: "x" }, github: falsoCom([], true) }), /GitHub/);
});

const resposta = (data) => ({ content: [{ type: "text", text: JSON.stringify({ data: { results: [{ response: { successful: true, data } }] } }) }] });
const gatilhoC = { tipo: "composio", toolkit: "GMAIL", tool: "GMAIL_FETCH_EMAILS", args: { max_results: 5 }, lista: "messages", campoId: "messageId", resumo: ["subject", "sender"], conta: "c1" };
const montar = (data, { contas = [{ id: "c1", apelido: "Caixa" }], chamarNulo = false, visto } = {}) => ({
  raiz: "/x", pessoa: "p", gatilho: gatilhoC,
  contasPermitidas: async (raiz, pessoa, toolkit, o) => { if (visto) visto.contas = [raiz, pessoa, toolkit, o]; return contas; },
  chamarComposio: () => chamarNulo ? null : async (nome, args) => { if (visto) visto.chamada = [nome, args]; return resposta(data); },
});

test("composio: reads list by path and id by campoId", async () => {
  const visto = {};
  const itens = await lerFonte(montar({ messages: [{ messageId: "m1", subject: "Oi", sender: "x@y" }] }, { visto }));
  assert.deepEqual(itens, [{ id: "m1", titulo: "Oi", url: null, resumo: { subject: "Oi", sender: "x@y" } }]);
  assert.equal(visto.contas[3]?.chamar, undefined); // reads registry on disk, without Composio
  assert.equal(visto.chamada[0], "COMPOSIO_MULTI_EXECUTE_TOOL");
  assert.equal(visto.chamada[1].tools[0].account, "c1");
  assert.equal(visto.chamada[1].tools[0].tool_slug, "GMAIL_FETCH_EMAILS");
});
test("composio: finds account by nickname, numeric id becomes text and long value cut", async () => {
  const m = montar({ messages: [{ messageId: 42, subject: "a\nb" + "z".repeat(400), sender: "x" }] }, { contas: [{ id: "c1", apelido: "Caixa" }] });
  m.gatilho = { ...gatilhoC, conta: "caixa" };
  const [item] = await lerFonte(m);
  assert.equal(item.id, "42");
  assert.ok(!item.resumo.subject.includes("\n"));
  assert.equal(item.resumo.subject.length, 300);
});
test("composio: list at root (empty path) and dotted path", async () => {
  const m = montar([{ k: { id: "i1" }, t: "x" }]);
  m.gatilho = { ...gatilhoC, lista: "", campoId: "k.id", resumo: ["t"] };
  const itens = await lerFonte(m);
  assert.deepEqual(itens.map((i) => i.id), ["i1"]);
});
test("composio: item without id skipped", async () => {
  const itens = await lerFonte(montar({ messages: [{ subject: "sem id" }, { messageId: "m2", subject: "ok" }] }));
  assert.deepEqual(itens.map((i) => i.id), ["m2"]);
});
test("composio: account not allowed to person throws", async () => {
  await assert.rejects(lerFonte(montar({ messages: [] }, { contas: [] })), /conta/);
  await assert.rejects(lerFonte(montar({ messages: [] }, { contas: [{ id: "outra", apelido: "Outra" }] })), /conta/);
});
test("composio: answer without list throws", async () => {
  await assert.rejects(lerFonte(montar({})), /lista/);
});
test("composio: without read mode throws", async () => {
  await assert.rejects(lerFonte(montar({}, { chamarNulo: true })), /modo leitura/);
});
test("composio: refused answer throws", async () => {
  const m = montar({});
  m.chamarComposio = () => async () => ({ isError: true, content: [] });
  await assert.rejects(lerFonte(m), /Composio/);
});

// GitHub source with filters and request moment.
const prX = (n, extra = {}) => ({ ...pr, number: n, ...extra });
const buscaPr = (consulta, extra = {}) => ({ tipo: "github", alvo: "prs", consulta, ...extra });

test("semRascunho removes draft; semBot removes dependabot and alike", async () => {
  const brutos = [prX(1, { isDraft: true }), prX(2, { author: { login: "dependabot", is_bot: true } }), prX(3, { author: { login: "renovate[bot]" } }), prX(4, { author: { login: "app/dependabot", type: "Bot" } }), prX(5)];
  const itens = await lerFonte({ gatilho: buscaPr("q", { semRascunho: true, semBot: true }), github: falsoCom(brutos) });
  assert.deepEqual(itens.map((i) => i.github.numero), [5]);
  const so = await lerFonte({ gatilho: buscaPr("q"), github: falsoCom(brutos) });
  assert.equal(so.length, 5);
});

const comPedidos = (lista, momentos, extra = {}) => ({ ...falsoCom(lista), eu: async () => "ana", momentoDoPedido: async (slug, n, login) => { (extra.chamadas ??= []).push([slug, n, login]); if (momentos[n] instanceof Error) throw momentos[n]; return momentos[n] ?? null; } });

test("query with review-requested: id carries request moment", async () => {
  const extra = {};
  const gh = () => comPedidos([prX(5)], { 5: "2026-12-15T10:00:00Z" }, extra);
  const [a] = await lerFonte({ gatilho: buscaPr("is:open review-requested:@me"), github: gh() });
  assert.equal(a.id, "a/b#5@2026-12-15T10:00:00Z");
  assert.equal(a.herdaDe, "a/b#5");
  assert.deepEqual(extra.chamadas[0], ["a/b", 5, "ana"]);
  const [b] = await lerFonte({ gatilho: buscaPr("is:open review-requested:@me"), github: comPedidos([prX(5)], { 5: "2026-12-16T09:00:00Z" }) });
  assert.equal(b.id, "a/b#5@2026-12-16T09:00:00Z");
  assert.notEqual(a.id, b.id);
  const [c] = await lerFonte({ gatilho: buscaPr("review-requested:bia"), github: comPedidos([prX(5)], { 5: "2026-12-15T10:00:00Z" }, extra) });
  assert.equal(extra.chamadas.at(-1)[2], "bia");
  assert.ok(c.id.endsWith("@2026-12-15T10:00:00Z"));
});

test("without moment (request to a team), id is slug#number", async () => {
  const [a] = await lerFonte({ gatilho: buscaPr("review-requested:@me"), github: comPedidos([prX(5)], {}) });
  assert.equal(a.id, "a/b#5");
  assert.equal(a.herdaDe, undefined);
  const [b] = await lerFonte({ gatilho: buscaPr("is:open"), github: { ...falsoCom([prX(5)]), momentoDoPedido: async () => { throw new Error("não devia chamar"); } } });
  assert.equal(b.id, "a/b#5");
});

test("failing timeline leaves only that item out; invalid login does not call timeline", async () => {
  const itens = await lerFonte({ gatilho: buscaPr("review-requested:@me"), github: comPedidos([prX(1), prX(2)], { 1: new Error("GitHub: caiu"), 2: "2026-12-15T10:00:00Z" }) });
  assert.deepEqual(itens.map((i) => i.github.numero), [2]);
  const extra = {};
  const lixo = await lerFonte({ gatilho: buscaPr("review-requested:a;b"), github: comPedidos([prX(1)], { 1: "2026-12-15T10:00:00Z" }, extra) });
  assert.equal(extra.chamadas, undefined);
  assert.equal(lixo[0].id, "a/b#1");
});

test("review-requested:@me without gh login: read throws and next, with login, goes normal", async () => {
  const lista = [prX(1), prX(2)];
  const semLogin = { ...comPedidos(lista, { 1: "2026-12-15T10:00:00Z", 2: "2026-12-15T10:00:00Z" }), eu: async () => null };
  await assert.rejects(lerFonte({ gatilho: buscaPr("review-requested:@me"), github: semLogin }), /login/);
  const itens = await lerFonte({ gatilho: buscaPr("review-requested:@me"), github: comPedidos(lista, { 1: "2026-12-15T10:00:00Z", 2: "2026-12-15T10:00:00Z" }) });
  assert.deepEqual(itens.map((i) => i.id), ["a/b#1@2026-12-15T10:00:00Z", "a/b#2@2026-12-15T10:00:00Z"]);
});

test("review routine: search goes with executor repo:; without review delivery, query as is", async () => {
  const consultas = [];
  const github = { buscar: async (alvo, c) => { consultas.push(c); return [pr]; } };
  const gatilho = { tipo: "github", alvo: "prs", consulta: "is:open review-requested:ana" };
  const cron = (extra) => ({ gatilho, executor: { tipo: "claude-code", conta: "p", repo: "acme/app" }, ...extra });
  assert.equal(repoDaBusca(cron({ entrega: "review" })), "acme/app");
  assert.equal(repoDaBusca(cron({})), null);
  assert.equal(repoDaBusca(cron({ entrega: "review", executor: { tipo: "agente" } })), null);
  assert.equal(repoDaBusca(cron({ entrega: "review", executor: { tipo: "claude-code", conta: "p", repo: "../x" } })), null);
  await lerFonte({ gatilho, github, soDoRepo: repoDaBusca(cron({ entrega: "review" })) });
  await lerFonte({ gatilho, github, soDoRepo: repoDaBusca(cron({})) });
  assert.deepEqual(consultas, ["is:open review-requested:ana repo:acme/app", "is:open review-requested:ana"]);
  assert.deepEqual(gatilho.consulta, "is:open review-requested:ana", "o gatilho gravado não muda");
  await assert.rejects(lerFonte({ gatilho, github, soDoRepo: "a b/c" }), /inválido/);
});
