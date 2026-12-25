// Switching a task's Claude account: queued, stopped by limit, with stage running and with expired login.
import test from "node:test";
import assert from "node:assert/strict";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { lerCard } from "./cards.mjs";
import { contaParada } from "./pipeline.mjs";
import { prepararPasta } from "../claude-code/accounts.mjs";
import { montar, cardEm, rodada, tipos, ate } from "../tests/whole-pipeline.mjs";

const CONTAS = { padrao: "pessoal", contas: [{ nome: "pessoal" }, { nome: "trabalho" }] };
const DEV = { texto: "feito\nCommit: Add CSV export", textos: ["feito\nCommit: Add CSV export"], erro: null };
const limite = () => Object.assign(new Error("limite"), { limite: { tipo: "five_hour", voltaEm: Date.now() + 3_600_000 } });
const semLogin = () => ({ erro: "O login do Claude expirou.", fraseDoPainel: true, semLogin: true });
const parada = async (banco, numero) => contaParada(await lerCard(banco, numero), await (await import("./cards.mjs")).eventos(banco, numero));
const andamentos = async (banco, numero) => (await tipos(banco, numero, "andamento")).map((e) => e.dados.texto).filter((t) => t.startsWith("Conta"));
// How the dashboard leaves a new account: its folder with skills and personal history.
function montarCom(t, banco, mais = {}) {
  const m = montar(t, banco, { contas: CONTAS, ...mais });
  prepararPasta("trabalho", m.home);
  return m;
}
const trocar = (m, numero, conta = "trabalho") => m.esteira.trocarConta({ numero, conta, pessoa: "gustavo" });
const contasDas = (m) => m.chamadas.map((c) => c.card.conta);

test("queued by limit: switching account removes wait and card runs on other at once", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const agora = Date.now();
  const m = montarCom(t, banco, { uso: { pessoal: { janelas: { cincoHoras: { uso: 1, renovaEm: agora + 3_600_000 } }, lidoEm: agora } } });
  const card = await cardEm(m, banco, { conta: "pessoal" });
  await rodada(m);
  assert.equal(await parada(banco, card.numero), "limite");
  const c = await trocar(m, card.numero);
  assert.deepEqual([c.estado, c.conta, c.retomarEm, c.motivo], ["na-fila", "trabalho", null, null]);
  await rodada(m);
  assert.deepEqual(contasDas(m), ["trabalho"]);
  assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
  assert.deepEqual(await andamentos(banco, card.numero), ["Conta trocada para trabalho; sigo agora."]);
});

test("stage stopped by limit: other account resumes same session, with WIP stored", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montarCom(t, banco, { rodar: { dev: (o) => { if (o.card.conta === "pessoal") throw limite(); return DEV; } } });
  const card = await cardEm(m, banco, { conta: "pessoal" });
  await rodada(m);
  assert.equal(await parada(banco, card.numero), "limite");
  await trocar(m, card.numero);
  await rodada(m);
  assert.deepEqual(contasDas(m), ["pessoal", "trabalho"]);
  assert.equal(m.chamadas[1].primeira, false);
  assert.equal(m.chamadas[1].sessao, m.chamadas[0].sessao);
  assert.equal(m.wips.length, 1);
  assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
});

for (const [nome, fim] of [["o limite", () => { throw limite(); }], ["o login vencido", semLogin]]) {
  test(`switched with stage running,${nome} of old account does not hold card: it goes on new`, { skip: semBanco }, async (t) => {
    const banco = await bancoDeTeste(t, { migrado: true });
    let soltar;
    const solto = new Promise((ok) => { soltar = ok; });
    const m = montarCom(t, banco, { rodar: { dev: async (o) => { if (o.card.conta !== "pessoal") return DEV; await solto; return fim(); } } });
    const card = await cardEm(m, banco, { conta: "pessoal" });
    await m.esteira.tique();
    await ate(() => m.chamadas.length === 1);
    const c = await trocar(m, card.numero);
    assert.equal(c.estado, "fazendo", "a etapa que roda não é cortada");
    assert.deepEqual(await andamentos(banco, card.numero), ["Conta trocada para trabalho; vale a partir da próxima etapa."]);
    soltar();
    await m.esteira.ocioso();
    const depois = await lerCard(banco, card.numero);
    assert.deepEqual([depois.estado, depois.retomarEm, depois.motivo, depois.retomar], ["na-fila", null, null, true]);
    await rodada(m);
    assert.deepEqual(contasDas(m), ["pessoal", "trabalho"]);
    assert.equal(m.chamadas[1].sessao, m.chamadas[0].sessao);
    assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
  });
}

test("expired login: blocked card and queued one move on other account", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montarCom(t, banco, { rodar: { dev: (o) => (o.card.conta === "pessoal" ? semLogin() : DEV) } });
  const [a, b] = [await cardEm(m, banco, { conta: "pessoal" }), await cardEm(m, banco, { conta: "pessoal" })];
  await rodada(m);
  await rodada(m);
  assert.deepEqual([(await lerCard(banco, a.numero)).estado, (await lerCard(banco, b.numero)).estado], ["travou", "na-fila"]);
  assert.deepEqual([await parada(banco, a.numero), await parada(banco, b.numero)], ["login", "login"]);
  await trocar(m, a.numero);
  await trocar(m, b.numero);
  for (let i = 0; i < 3; i++) await rodada(m);
  assert.deepEqual([(await lerCard(banco, a.numero)).estado, (await lerCard(banco, b.numero)).estado], ["pr-pronta", "pr-pronta"]);
});

test("blocked by other reason: switching account does not resume alone", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montarCom(t, banco);
  const card = await cardEm(m, banco, { estado: "travou", motivo: "a mesma falha 3 vezes", conta: "pessoal" });
  const c = await trocar(m, card.numero);
  assert.deepEqual([c.estado, c.conta, c.motivo], ["travou", "trabalho", "a mesma falha 3 vezes"]);
  await rodada(m);
  assert.equal(m.chamadas.length, 0);
});

test("refusals: missing account, another person's card, closed card and DeepSeek card", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montarCom(t, banco);
  const card = await cardEm(m, banco, { conta: "pessoal" });
  for (const conta of ["fantasma", "", null, "../pessoal"]) {
    await assert.rejects(m.esteira.trocarConta({ numero: card.numero, conta, pessoa: "gustavo" }), (e) => e.status === 400 && e.message === "Essa conta não existe.", String(conta));
  }
  await assert.rejects(m.esteira.trocarConta({ numero: card.numero, conta: "trabalho", pessoa: "ana" }), (e) => e.status === 404);
  const feito = await cardEm(m, banco, { estado: "feito" });
  await assert.rejects(trocar(m, feito.numero), (e) => e.status === 409 && e.message === "Este card já terminou. A conta não muda mais.");
  const ds = await cardEm(m, banco, { modelo: "claude-code-deepseek" });
  await assert.rejects(trocar(m, ds.numero), (e) => e.status === 409 && e.message === "Esta tarefa não usa conta do Claude.");
  assert.equal((await lerCard(banco, card.numero)).conta, "pessoal");
});
