import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { cardDaConversa, cardsDaOrigem, criarCard, esperandoDeploy, evento, eventos, lerCard, listarCards, mudar, proximoNaFila, reposUsados, vencidosParaLimpar } from "./cards.mjs";

const novo = (banco, extra = {}) => criarCard(banco, { agente: "dev", pessoa: "gustavo", repo: "gustavocardoso/x", projeto: "x", titulo: "T", pedido: "P", conversa: randomUUID(), ...extra });
const DIA = 24 * 3600 * 1000;

test("create and read: born in grill, stage grill, round 0, retomar false", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const c = await novo(banco);
  assert.equal(c.estado, "grill");
  assert.equal(c.etapa, "grill");
  assert.equal(c.volta, 0);
  assert.equal(c.retomar, false);
  assert.equal(c.tela, null);
  assert.deepEqual(c.falhas, {});
  assert.deepEqual(await lerCard(banco, c.numero), c);
  assert.equal(await lerCard(banco, 99999), null);
  assert.equal((await listarCards(banco, { agente: "dev", estados: ["grill"] })).length, 1);
  assert.equal((await listarCards(banco, { agente: "dev", estados: ["feito"] })).length, 0);
});

test("origin: several cards in same origin conversation, each with own conversation; without origin, nothing changes", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true }), origem = randomUUID();
  const antigo = await novo(banco), a = await novo(banco, { origem, nivel: "rapida" }), b = await novo(banco, { origem }), alheio = await novo(banco, { origem, pessoa: "outra" });
  assert.deepEqual([antigo.origem, antigo.ordem, antigo.nivel, a.nivel], [null, null, null, "rapida"]);
  assert.deepEqual((await cardsDaOrigem(banco, origem, { pessoa: "gustavo" })).map((c) => c.numero), [a.numero, b.numero]);
  assert.equal((await cardsDaOrigem(banco, origem)).at(-1).numero, alheio.numero);
  assert.notEqual(a.conversa, b.conversa);
  assert.equal(await cardDaConversa(banco, origem), null, "a conversa do chat não é a de nenhum card");
});

test("queue: chosen place counts; without it, number", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const [a, b, c] = [await novo(banco), await novo(banco), await novo(banco)];
  for (const x of [a, b, c]) await mudar(banco, x.numero, { estado: "na-fila" });
  await mudar(banco, c.numero, { ordem: a.numero - 1 });
  assert.deepEqual((await listarCards(banco, { fila: true })).map((x) => x.numero), [c.numero, a.numero, b.numero]);
  assert.deepEqual((await listarCards(banco)).map((x) => x.numero), [a.numero, b.numero, c.numero], "a lista da tela segue pelo número");
  assert.equal((await proximoNaFila(banco, new Date())).numero, c.numero);
});

test("cardDaConversa finds card by conversation", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const conversa = randomUUID();
  const c = await novo(banco, { conversa });
  await novo(banco);
  assert.equal((await cardDaConversa(banco, conversa)).numero, c.numero);
  assert.equal(await cardDaConversa(banco, randomUUID()), null);
});

test("mudar with another round dispatch returns null and nothing changes", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const c = await novo(banco);
  await mudar(banco, c.numero, { despacho: "b" });
  assert.equal(await mudar(banco, c.numero, { estado: "fazendo" }, { despacho: "a" }), null);
  assert.equal((await lerCard(banco, c.numero)).estado, "grill");
  assert.equal((await mudar(banco, c.numero, { estado: "fazendo", semProgresso: 1 }, { despacho: "b" })).estado, "fazendo");
  assert.equal((await lerCard(banco, c.numero)).semProgresso, 1);
});

test("mudar with `de`: only writes if card in one of states", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const c = await novo(banco);
  assert.equal(await mudar(banco, c.numero, { estado: "fazendo" }, { de: ["na-fila"] }), null);
  assert.equal((await lerCard(banco, c.numero)).estado, "grill");
  assert.equal((await mudar(banco, c.numero, { estado: "na-fila" }, { de: ["grill", "fazendo"] })).estado, "na-fila");
});

test("mudar with `nivelDe`: only writes if level and minimum are read card's; level outside list refused", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const c = await novo(banco);
  assert.deepEqual([c.nivel, c.nivelMinimo], [null, null]);
  const n = await mudar(banco, c.numero, { nivel: "normal" }, { nivelDe: c });
  assert.equal(n.nivel, "normal");
  assert.equal(await mudar(banco, c.numero, { nivel: "rapida" }, { nivelDe: c }), null);
  await mudar(banco, c.numero, { nivelMinimo: "cuidadosa" });
  assert.equal(await mudar(banco, c.numero, { nivel: "rapida" }, { nivelDe: n }), null, "o mínimo subiu no meio");
  assert.equal((await lerCard(banco, c.numero)).nivel, "normal");
  await assert.rejects(mudar(banco, c.numero, { nivel: "urgente" }), /check/);
});

test("mudar to feito writes fim; tela and retomar write", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const c = await novo(banco);
  const m = await mudar(banco, c.numero, { tela: false, retomar: true });
  assert.equal(m.tela, false);
  assert.equal(m.retomar, true);
  assert.equal(m.fim, null);
  const f = await mudar(banco, c.numero, { estado: "feito" });
  assert.ok(f.fim instanceof Date);
});

test("state outside the 8 gives database error", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const c = await novo(banco);
  await assert.rejects(mudar(banco, c.numero, { estado: "inventado" }), /check/);
});

test("proximoNaFila skips future retomar_em and returns oldest", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const agora = new Date();
  const a = await novo(banco);
  const b = await novo(banco);
  const c = await novo(banco);
  await mudar(banco, a.numero, { estado: "na-fila", retomarEm: new Date(agora.getTime() + DIA) });
  await mudar(banco, b.numero, { estado: "na-fila" });
  await mudar(banco, c.numero, { estado: "na-fila" });
  assert.equal((await proximoNaFila(banco, agora)).numero, b.numero);
  assert.equal((await proximoNaFila(banco, new Date(agora.getTime() + 2 * DIA))).numero, a.numero);
});

test("vencidosParaLimpar returns only old feito and vanishes after limpoEm", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const agora = new Date();
  const velho = await novo(banco);
  const recente = await novo(banco);
  await mudar(banco, velho.numero, { estado: "feito", fim: new Date(agora.getTime() - 8 * DIA) });
  await mudar(banco, recente.numero, { estado: "cancelado", fim: new Date(agora.getTime() - DIA) });
  assert.deepEqual((await vencidosParaLimpar(banco, agora)).map((x) => x.numero), [velho.numero]);
  await mudar(banco, velho.numero, { limpoEm: agora });
  assert.deepEqual(await vencidosParaLimpar(banco, agora), []);
});

test("answer twice same id: only first writes; another card writes", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const a = await novo(banco);
  const b = await novo(banco);
  assert.equal(await evento(banco, a.numero, "resposta", { id: "p1", texto: "sim" }), true);
  assert.equal(await evento(banco, a.numero, "resposta", { id: "p1", texto: "não" }), false);
  assert.equal((await eventos(banco, a.numero)).filter((e) => e.tipo === "resposta").length, 1);
  assert.equal(await evento(banco, b.numero, "resposta", { id: "p1" }), true);
  assert.equal(await evento(banco, a.numero, "pergunta", { id: "p1" }), true);
  assert.equal(await evento(banco, a.numero, "pergunta", { id: "p1" }), true);
});

test("simultaneous answers to same question: exactly one counts", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const a = await novo(banco);
  const r = await Promise.all(Array.from({ length: 5 }, (_, i) => evento(banco, a.numero, "resposta", { id: "p9", texto: String(i) })));
  assert.equal(r.filter(Boolean).length, 1);
  assert.equal((await eventos(banco, a.numero)).length, 1);
});

test("eventos respects desde and order", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const a = await novo(banco);
  await evento(banco, a.numero, "x", { n: 1 });
  await evento(banco, a.numero, "x", { n: 2 });
  const todos = await eventos(banco, a.numero);
  assert.deepEqual(todos.map((e) => e.dados.n), [1, 2]);
  assert.deepEqual((await eventos(banco, a.numero, { desde: todos[0].id })).map((e) => e.dados.n), [2]);
});

test("card born without repo or project and keeps model", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const c = await criarCard(banco, { agente: "dev", pessoa: "gustavo", titulo: "T", pedido: "P", conversa: randomUUID() });
  assert.equal(c.repo, null);
  assert.equal(c.projeto, null);
  assert.equal(c.modelo, null);
  const m = await criarCard(banco, { agente: "dev", pessoa: "gustavo", titulo: "T", pedido: "P", conversa: randomUUID(), modelo: "sonnet" });
  assert.equal(m.modelo, "sonnet");
  assert.equal((await lerCard(banco, m.numero)).modelo, "sonnet");
});

test("card keeps effort chosen on New request; without it, null", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const c = await criarCard(banco, { agente: "dev", pessoa: "gustavo", titulo: "T", pedido: "P", conversa: randomUUID(), modelo: "claude-code-deepseek", esforco: "max" });
  assert.deepEqual([c.modelo, c.esforco], ["claude-code-deepseek", "max"]);
  assert.equal((await lerCard(banco, c.numero)).esforco, "max");
  assert.equal((await criarCard(banco, { agente: "dev", pessoa: "gustavo", titulo: "T", pedido: "P", conversa: randomUUID() })).esforco, null);
  assert.equal((await mudar(banco, c.numero, { esforco: "low" })).esforco, "low");
});

test("mudar writes repo, project and model", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const c = await novo(banco);
  const depois = await mudar(banco, c.numero, { repo: "acme/app", projeto: null, modelo: "opus" });
  assert.equal(depois.repo, "acme/app");
  assert.equal(depois.projeto, null);
  assert.equal(depois.modelo, "opus");
});

test("reposUsados: distinct of agent, newest card to oldest", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  await novo(banco, { repo: "acme/app" });
  await novo(banco, { repo: "gustavocardoso/x" });
  await novo(banco, { repo: "acme/app" });
  await novo(banco, { repo: null, projeto: null });
  await novo(banco, { agente: "outro", repo: "zzz/z" });
  assert.deepEqual(await reposUsados(banco, { agente: "dev" }), ["acme/app", "gustavocardoso/x"]);
  assert.deepEqual(await reposUsados(banco, { agente: "dev", limite: 1 }), ["acme/app"]);
});

test("esperandoDeploy: merged with commit of last 7 days, without no-ar after it", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const agora = new Date("2026-12-13T17:00:00Z");
  const a = await novo(banco), b = await novo(banco), c = await novo(banco), d = await novo(banco), e = await novo(banco);
  const dados = (commit) => ({ commit, repo: "gustavocardoso/x", por: "pr" });
  await evento(banco, a.numero, "entrou", dados("a".repeat(40)));
  await evento(banco, b.numero, "entrou", dados("b".repeat(40)));
  await evento(banco, b.numero, "no-ar", { commit: "b".repeat(40), quando: agora.toISOString() });
  await evento(banco, c.numero, "entrou", dados(null));
  await evento(banco, d.numero, "entrou", dados("d".repeat(40)));
  await banco.consultar("update esteira_eventos set quando = $1 where card = $2", [new Date(agora.getTime() - 8 * DIA), d.numero]);
  // Two PRs on the same card: the first's deployed does not cover the second.
  await evento(banco, e.numero, "entrou", dados("e".repeat(40)));
  await evento(banco, e.numero, "no-ar", { commit: "e".repeat(40), entrou: 0 });
  const lista = await esperandoDeploy(banco, agora);
  assert.deepEqual(lista.map((x) => x.card.numero).sort(), [a.numero, e.numero].sort());
  const dela = lista.find((x) => x.card.numero === a.numero);
  assert.equal(dela.card.titulo, "T");
  assert.deepEqual([dela.entrou.commit, dela.entrou.repo, dela.entrou.por], ["a".repeat(40), "gustavocardoso/x", "pr"]);
  assert.equal(typeof dela.entrou.id, "number");
});
