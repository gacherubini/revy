// The open source agent reads text written by strangers. These tests hold the doors shut: no tools in the gateway, no chat,
// no accounts, no memory, no calls to or from other agents, with the module on or off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { criarAgente, definirAprende, lerAgentes, salvarAgente, tipoDoAgente, validarAgente } from "../agente/agentes.mjs";
import { montarConfig } from "../agente/config.mjs";
import { alvoDaDelegacao } from "../agente/delegacao.mjs";
import { seletoresDosTipos } from "../agente/modelo.mjs";
import { validarAgenteDaRotina } from "../aprovacao/crons.mjs";
import { comAutonomia, emMemoria } from "../aprovacao/autonomia-banco.mjs";
import { entradaDoPainel } from "../canal/telegram-painel.mjs";
import { MODULOS, moduloLigado } from "../comum/cliente.mjs";
import { contextoDePreferencias, contextoParaClaudeCode } from "../empresa/preferencias.mjs";
import { motorDoAgente } from "../../site/servidor/conversa-agente.mjs";
import { estadoAgentes } from "../../site/servidor/agentes.mjs";
import { criarClaudeCode } from "../../site/servidor/claude-code.mjs";
import { criarTelegramNoPainel } from "../../site/servidor/telegram-painel.mjs";
import { NO_CHAT } from "./config.mjs";

const BLOCK = { repo: "dono/projeto", account: "conta1", state: "rehearsal", model: "sonnet", effort: "medium" };
const CARD = { nome: "Porteiro", personagem: "trabalho", faz: "cuida do repo", instrucoes: "", contas: [] };

function workspace(t, { agentes = {}, modulos = { openSource: true, contasClaude: true } } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), "open-source-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  mkdirSync(join(raiz, "config"), { recursive: true });
  const write = (name, data) => writeFileSync(join(raiz, "config", name), JSON.stringify(data));
  write("pessoas.json", { dona: { dono: true, telegram: { id: 111 } }, bia: { agentes: "todos" } });
  write("cliente.json", { modulos });
  write("contas-claude.json", { padrao: "pessoal", contas: [{ nome: "pessoal" }, { nome: "conta1" }] });
  write("agentes.json", { agentes });
  return raiz;
}
const saved = (raiz) => JSON.parse(readFileSync(join(raiz, "config", "agentes.json"), "utf8")).agentes;
const status400 = (e) => e.status === 400;

test("the module exists and is off by default", (t) => {
  assert.ok(MODULOS.includes("openSource"));
  assert.equal(moduloLigado("openSource", workspace(t, { modulos: {} })), false);
});

test("creating keeps the block, starts stopped and never has accounts, learning or an introduction", (t) => {
  const raiz = workspace(t);
  const { id, agente } = criarAgente(raiz, { ...CARD, contas: ["navegador", "gmail_a"], aprende: true, openSource: { repo: BLOCK.repo, account: BLOCK.account } });
  assert.deepEqual(agente.openSource, { ...BLOCK, state: "stopped" });
  assert.deepEqual(agente.contas, []);
  assert.equal("aprende" in agente, false);
  assert.equal("faltaSeApresentar" in saved(raiz)[id], false);
  assert.equal(tipoDoAgente(lerAgentes(raiz)[id]), "open-source");
});

test("a block with a bad repo, account, state or unknown key is refused", () => {
  for (const bad of [{ repo: "projeto" }, { repo: "dono/../x" }, { repo: undefined }, { account: "../x" }, { account: undefined }, { model: "gpt" }, { model: "claude-code:opus" }, { effort: "off" }, { state: "on" }, { token: "x" }])
    assert.throws(() => validarAgente({ ...CARD, openSource: { ...BLOCK, ...bad } }), status400, JSON.stringify(bad));
  assert.throws(() => validarAgente({ ...CARD, openSource: null }), status400);
});

test("two types in one agent are refused, on create and on save", (t) => {
  const raiz = workspace(t, { agentes: { dev: { ...CARD, esteira: {} }, porteiro: { ...CARD, openSource: BLOCK }, comum: CARD } });
  for (const other of [{ esteira: {} }, { prospeccao: {} }]) {
    assert.throws(() => validarAgente({ ...CARD, openSource: BLOCK, ...other }), status400);
    assert.throws(() => salvarAgente(raiz, "porteiro", { ...CARD, ...other }), status400);
  }
  assert.throws(() => salvarAgente(raiz, "dev", { ...CARD, openSource: BLOCK }), status400);
  assert.throws(() => salvarAgente(raiz, "comum", { ...CARD, openSource: BLOCK }), status400, "a common agent has conversations and routines: it cannot turn into this type");
  assert.throws(() => salvarAgente(raiz, "revy", { ...CARD, openSource: BLOCK }), status400);
});

test("the Claude account must exist", (t) => {
  assert.throws(() => criarAgente(workspace(t), { ...CARD, openSource: { ...BLOCK, account: "sumida" } }), status400);
});

test("saving without the block keeps it, and still drops accounts and learning", (t) => {
  const raiz = workspace(t, { agentes: { porteiro: { ...CARD, openSource: BLOCK } } });
  salvarAgente(raiz, "porteiro", { ...CARD, nome: "Outro", contas: ["navegador"], aprende: true });
  assert.deepEqual(saved(raiz).porteiro.openSource, BLOCK);
  assert.deepEqual(saved(raiz).porteiro.contas, []);
  assert.equal("aprende" in saved(raiz).porteiro, false);
  assert.throws(() => definirAprende(raiz, "porteiro", true), status400);
});

test("a hand-written block that is invalid stays closed: same type, stopped, no accounts", (t) => {
  t.mock.method(console, "warn", () => {});
  for (const bad of [null, "x", {}, { ...BLOCK, repo: "../x" }]) {
    const raiz = workspace(t, { agentes: { porteiro: { ...CARD, contas: ["navegador"], aprende: true, openSource: bad } } });
    const agent = lerAgentes(raiz).porteiro;
    assert.equal(tipoDoAgente(agent), "open-source");
    assert.deepEqual(agent.openSource, { repo: null, account: null, state: "stopped", model: "sonnet", effort: "medium" });
    assert.deepEqual(agent.contas, []);
    assert.equal(agent.aprende, undefined);
  }
});

test("a hand-written agent with two blocks is the closed type", () => {
  assert.equal(tipoDoAgente({ esteira: {}, prospeccao: {}, openSource: null }), "open-source");
});

test("the gateway entry has no tools", () => {
  const card = { ...CARD, openSource: BLOCK };
  const config = montarConfig({ dona: { dono: true, telegram: { id: 1 } } }, {}, undefined, {}, Date.now(), false, {}, [], {}, false, true, { revy: { nome: "Revy", contas: "todas" }, porteiro: card, __donas: {}, __migrado: true }, [], []);
  const { tools } = config.agents.entries["dona--porteiro"];
  assert.deepEqual(tools.allow, []);
  assert.ok(tools.deny.includes("*"));
});

test("no other agent can call it, and collaborators are told nothing more", (t) => {
  const raiz = workspace(t, { agentes: { porteiro: { ...CARD, openSource: BLOCK }, vendas: { ...CARD, nome: "Vendas" } } });
  for (const who of ["dona", "bia"]) for (const name of ["porteiro", "Porteiro"]) assert.equal(alvoDaDelegacao(raiz, who, name).ok, false);
  assert.equal(alvoDaDelegacao(raiz, "dona", "vendas").ok, true);
});

test("no routine runs on it", (t) => {
  const raiz = workspace(t, { agentes: { porteiro: { ...CARD, openSource: BLOCK } } });
  assert.throws(() => validarAgenteDaRotina(raiz, "porteiro", "dona"), status400);
});

test("the owner's memory never reaches its prompt", (t) => {
  const raiz = workspace(t, { agentes: { porteiro: { ...CARD, aprende: true, openSource: BLOCK }, vendas: { ...CARD, nome: "Vendas" } } });
  mkdirSync(join(raiz, "privado", "dona"), { recursive: true });
  writeFileSync(join(raiz, "privado", "dona", "MEMORY.md"), "# MEMORY.md\n\n- 2026-12-01: gosta de resposta curta\n");
  assert.match(contextoDePreferencias(raiz, "dona--vendas"), /resposta curta/, "the fixture has a memory other agents read");
  assert.equal(contextoDePreferencias(raiz, "dona--porteiro"), "");
  assert.equal(contextoParaClaudeCode(raiz, "dona", "porteiro"), "");
});

test("it has no terminal in the approvals screen", async (t) => {
  const raiz = workspace(t, { agentes: { porteiro: { ...CARD, openSource: BLOCK } } });
  const [seen] = await comAutonomia({ raiz, banco: emMemoria(), agentes: [{ id: "porteiro" }], frase: String, comLista: true });
  assert.equal(seen.terminal, false);
});

test("its chat never falls on the common agent's path, and the screen only shows it when on", (t) => {
  for (const modulos of [{ openSource: true }, {}]) {
    const raiz = workspace(t, { modulos, agentes: { porteiro: { ...CARD, openSource: BLOCK } } });
    if (modulos.openSource) assert.deepEqual(motorDoAgente(raiz, "dona", "porteiro"), { agente: "porteiro", entrada: "dona--porteiro", soClaudeCode: true, tipo: "open-source", conta: BLOCK.account, modelo: "claude-code:sonnet", esforco: "medium" });
    else assert.throws(() => motorDoAgente(raiz, "dona", "porteiro"), { status: 404 });
    assert.deepEqual(entradaDoPainel(raiz, "dona--porteiro"), { pessoa: "dona", agente: "porteiro", tipo: "open-source" });
    if (modulos.openSource) assert.equal(estadoAgentes(raiz, "dona", "porteiro").agentes[0].tipo, "open-source");
    else assert.throws(() => estadoAgentes(raiz, "dona", "porteiro"), { status: 404 }, "never as a common agent");
  }
});

test("the screen has a model selector for the type", () => {
  assert.ok(seletoresDosTipos({ env: {}, claudeCode: true })["open-source"].modelos.length > 0);
});

test("a routine, a summary, a channel or someone else never reaches it, and nothing is touched", async (t) => {
  const raiz = workspace(t, { agentes: { porteiro: { ...CARD, openSource: BLOCK } } });
  const touched = [];
  const touch = (name) => async () => { touched.push(name); throw new Error(name); };
  const claude = criarClaudeCode({ raiz, rodar: touch("run"), estadoPassos: () => raiz, login: touch("login"), ciclo: { estadoDe: () => { touched.push("cycle"); return null; } } });
  const order = { texto: "oi", conversa: "7d4c1f0e-8a52-4b7e-9d3a-1c2b3a4d5e6f", pessoa: "dona", agente: "porteiro" };
  for (const go of [() => claude.resumir(order), () => claude.enviar({ ...order, rotina: { id: "r" } }), () => claude.enviar({ ...order, canal: "telegram" }), () => claude.enviar({ ...order, resumo: "x" }), () => claude.enviar({ ...order, pessoa: "outra" })]) await assert.rejects(go(), (e) => e.status === 409 && e.message === NO_CHAT);
  assert.deepEqual(touched, []);
});

test("on Telegram the dashboard answers that it doesn't chat, without a model", async (t) => {
  const raiz = workspace(t, { agentes: { porteiro: { ...CARD, openSource: BLOCK } } });
  const telegram = criarTelegramNoPainel({ raiz, banco: null, env: {}, enviarPeloAgente: async () => assert.fail("nothing else goes out"), claudeCode: { enviar: async () => assert.fail("no model") } });
  assert.deepEqual(await telegram.receber({ entrada: "dona--porteiro", texto: "aprova a PR 3" }), { tratada: true, resposta: NO_CHAT });
});

test("the owner's message in the dashboard: the account and model of its card, the history as it was, and nothing else of the owner", async (t) => {
  const raiz = workspace(t, { agentes: { porteiro: { ...CARD, openSource: BLOCK } } }), id = "7d4c1f0e-8a52-4b7e-9d3a-1c2b3a4d5e6f", asked = [], logins = [];
  let answer = async () => ({ texto: "Chegaram duas. chave-secreta", erro: null, uso: null });
  const claude = criarClaudeCode({
    raiz, estadoPassos: () => raiz, home: raiz, segredos: () => ["chave-secreta"], login: async (o) => { logins.push(o); return { estado: "logado", dica: "" }; },
    rodar: async () => assert.fail("the common path"), openSource: () => ({ talk: async (o) => { asked.push(o); return answer(o); } }),
    historico: async () => [{ papel: "user", texto: "oi" }, { papel: "assistant", texto: "olá" }, { papel: "user", texto: "o que chegou?" }],
  });
  const order = { texto: "o que chegou?", conversa: id, pessoa: "dona", agente: "porteiro", conta: "pessoal", modelo: "claude-code:opus", esforco: "max", projeto: "segredo", skill: "x" };
  const r = await claude.enviar(order);
  assert.equal(r.conta, "conta1"); assert.match(r.modelo, /sonnet/); assert.ok(!r.mensagem.includes("chave-secreta")); assert.match(r.mensagem, /^Chegaram duas/);
  const { onEvent, signal, ...rest } = asked[0];
  assert.equal(typeof onEvent, "function"); assert.ok(signal instanceof AbortSignal);
  assert.deepEqual(rest, { agent: "porteiro", conversation: id, message: "o que chegou?", history: [{ from: "maintainer", text: "oi" }, { from: "you", text: "olá" }] });

  answer = (o) => new Promise((_, no) => { o.signal.addEventListener("abort", () => no(Object.assign(new Error("cut"), { cancelado: true }))); assert.equal(claude.emUso("conta1"), true); claude.cancelar({ conversa: id, pessoa: "dona" }); });
  assert.equal((await claude.enviar(order)).parado, true);
  answer = async () => { throw Object.assign(new Error("limit"), { limite: { voltaEm: Date.now() + 3600_000 } }); };
  await assert.rejects(claude.enviar(order), { status: 429 });
  answer = async () => { throw Object.assign(new Error("parado"), { status: 409 }); };
  await assert.rejects(claude.enviar(order), { status: 409 });
  assert.equal(claude.emUso("conta1"), false, "nothing is left holding the account");
});
