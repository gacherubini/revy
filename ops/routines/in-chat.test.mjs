// Agent routine becomes dashboard conversation: timer side (opens conversation and enqueues) and dashboard side (runs on Claude
// Code, stores answer and delivers). Claude Code, delivery and conversations fake; one test with real database.
import { idiomaDeTeste } from "../tests/language-fixture.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { criarConversas } from "../company/conversations.mjs";
import { lerAvisos } from "../operations/notices.mjs";
import { PREAMBULO, rodarDevidos } from "../approval/crons.mjs";
import { CLAUDE_CODE } from "../agent/model.mjs";
import { motorDoAgente } from "../../site/server/agent-conversation.mjs";
import { arquivoCronsLog } from "../common/paths.mjs";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { filaEmMemoria, filaNoBanco } from "./queue.mjs";
import { chatDasRotinas, criarRotinasNoChat, falaDaRotina, rodaNoPainel, tituloDaRotina } from "./in-chat.mjs";

const T = Date.parse("2026-12-17T12:00:30Z"); // Thursday, 9h in SP
const ID = "22222222-2222-4222-8222-222222222222";
const DEV = "zq-programa-913";
const CRON = { id: "mxq7y5dt-99206a", pessoa: "gustavo", nome: "Prospecção da manhã", agente: "prospeccao", horario: "0 9 * * 1-5", pedido: "Enfileirar as aberturas do dia", enviaPara: [], aprovadoEm: "2026-12-16T14:21:59.792Z" };

function raiz(t, { modulo = true, crons = [CRON], bloco = { modelo: "claude-code-deepseek", esforco: "max" } } = {}) {
  const r = mkdtempSync(join(tmpdir(), "no-chat-"));
  t.after(() => rmSync(r, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  execFileSync("git", ["init", "-q", r]);
  mkdirSync(join(r, "config"));
  writeFileSync(join(r, "config", "cliente.json"), JSON.stringify({ modulos: { prospeccao: modulo } }));
  writeFileSync(join(r, "config", "pessoas.json"), JSON.stringify({ gustavo: { dono: true } }));
  writeFileSync(join(r, "config", "agentes.json"), JSON.stringify({ agentes: {
    prospeccao: { nome: "Prospecção", personagem: "prospeccao", faz: "", instrucoes: "", contas: [], prospeccao: bloco },
    financas: { nome: "Finanças", personagem: "financas", faz: "", instrucoes: "", contas: [] },
    // Pipeline agent with invented id: rule cannot depend on name "desenvolvedor".
    [DEV]: { nome: "Programa", personagem: "trabalho", faz: "", instrucoes: "", contas: [], esteira: {} },
  } }));
  writeFileSync(join(r, "config", "crons.json"), JSON.stringify(crons));
  return r;
}

// In-memory conversations with same registrar rule: creates with title, then only appends.
function conversasFalsas() {
  const todas = new Map();
  return {
    todas,
    async registrar(pessoa, entrada, { titulo } = {}) {
      const c = todas.get(entrada.id) ?? { pessoa, titulo: titulo ?? "?", agente: entrada.agente, modelo: entrada.modelo, esforco: entrada.esforco, contaClaude: entrada.contaClaude, mensagens: [] };
      c.mensagens.push(...entrada.mensagens);
      todas.set(entrada.id, c);
      return { id: entrada.id };
    },
  };
}

test("title and first message: routine name and SP day; request marked as routine's", () => {
  assert.equal(tituloDaRotina(CRON, T), "Rotina: Prospecção da manhã — 17/12");
  assert.equal(tituloDaRotina({ ...CRON, nome: undefined, pedido: "x".repeat(80) }, T), `Rotina: ${"x".repeat(49)}… — 17/12`);
  assert.deepEqual(falaDaRotina(CRON, T), { role: "user", texto: CRON.pedido, rotina: { id: CRON.id, nome: "Prospecção da manhã", titulo: "Rotina: Prospecção da manhã — 17/12" }, quando: T });
});

test("routine conversation title comes in routine person language, with day in its order", (t) => {
  idiomaDeTeste(t, { instalacao: "pt", dono: "ana", perfis: { ana: "en" } });
  assert.equal(tituloDaRotina({ ...CRON, pessoa: "ana" }, T), "Routine: Prospecção da manhã — 12/17");
  assert.equal(tituloDaRotina({ ...CRON, pessoa: "rui" }, T), "Rotina: Prospecção da manhã — 17/12");
});

test("rodaNoPainel: only Prospecting agent with module on", (t) => {
  const r = raiz(t);
  assert.equal(rodaNoPainel(r, CRON), true);
  assert.equal(rodaNoPainel(r, { ...CRON, agente: "financas" }), false);
  assert.equal(rodaNoPainel(r, { ...CRON, agente: undefined }), false);
  assert.equal(rodaNoPainel(raiz(t, { modulo: false }), CRON), false);
});

test("rodaNoPainel: every agent whose chat runs on Claude Code (pipeline, prospecting on), same rule as chat", (t) => {
  for (const modulo of [true, false]) {
    const r = raiz(t, { modulo });
    for (const agente of ["prospeccao", "financas", DEV]) {
      assert.equal(rodaNoPainel(r, { ...CRON, agente }), motorDoAgente(r, "gustavo", agente).soClaudeCode === true, `${agente} com o módulo ${modulo}`);
    }
    assert.equal(rodaNoPainel(r, { ...CRON, agente: DEV }), true, "o agente de esteira sempre roda no Claude Code");
    assert.equal(rodaNoPainel(r, { ...CRON, agente: "zq-sumiu-404" }), false, "agente que não existe não vai ao painel");
    assert.equal(rodaNoPainel(r, { ...CRON, agente: "revy" }), false, "a Revy segue no gateway");
  }
});

// Developer routine bug (19 Dec 2026): routine ran on gateway and dashboard continuation went to Claude Code,
// which opened another session without history. Routine must run on same engine as agent chat, same conversation.
test("pipeline agent routine: does not go through gateway; runs on Claude Code in conversation chat continues", async (t) => {
  const crons = [{ ...CRON, id: "zq-rotina-1", nome: "Revisar PRs", agente: DEV, pedido: "Revise as PRs abertas" }];
  const p = painel(t, { crons });
  const perguntas = [];
  await rodarDevidos({ raiz: p.r, cadastrada: () => true, agora: T - 60_000, perguntar: async () => "" });
  const res = await rodarDevidos({ raiz: p.r, cadastrada: () => true, agora: T, chat: p.chat, enviar: async () => {}, perguntar: async (...a) => { perguntas.push(a); return "feito no gateway"; } });
  assert.deepEqual(perguntas, [], "o gateway não roda a rotina de um agente que conversa no Claude Code");
  assert.equal(res.rodados[0].conversa, ID);
  const c = p.conversas.todas.get(ID);
  assert.deepEqual([c.agente, c.modelo, c.esforco, c.contaClaude], [DEV, CLAUDE_CODE.ref, "high", "pessoal"], "a conversa abre no Claude Code, como o chat do agente");
  assert.equal(await p.executor.tique(), "feito");
  assert.deepEqual(p.pedidos, [{ texto: PREAMBULO + "Revise as PRs abertas", conversa: ID, esforco: "high", pessoa: "gustavo", conta: "pessoal", modelo: CLAUDE_CODE.ref, agente: DEV, rotina: { id: "zq-rotina-1", versao: undefined } }],
    "a sessão do Claude Code é a da conversa: a mensagem seguinte do dono (mesmo id) continua dela");
  assert.deepEqual(c.mensagens.map((m) => m.role), ["user", "assistant"]);
});

test("dashboard: project routine carries project note, as on gateway; vanished project runs without", async (t) => {
  const p = painel(t, { crons: [{ ...CRON, agente: DEV, projeto: "obra" }] });
  mkdirSync(join(p.r, "Projects", "obra"), { recursive: true });
  writeFileSync(join(p.r, "Projects", "obra", "projeto.json"), JSON.stringify({ nome: "Obra" }));
  await p.chat.enfileirar({ ...CRON, agente: DEV, projeto: "obra" }, { agora: T });
  assert.equal(await p.executor.tique(), "feito");
  assert.match(p.pedidos[0].texto, /\[Rotina do projeto "Obra" \(Projects\/obra\/\)/);
  assert.ok(p.pedidos[0].texto.startsWith(PREAMBULO) && p.pedidos[0].texto.endsWith(CRON.pedido));
});

test("timer: opens conversation with request, block model and title, and queues item", async (t) => {
  const r = raiz(t), conversas = conversasFalsas(), fila = filaEmMemoria();
  const chat = chatDasRotinas({ raiz: r, conversas, fila, novoId: () => ID });
  assert.equal(await chat.enfileirar(CRON, { agora: T }), ID);
  const c = conversas.todas.get(ID);
  assert.deepEqual([c.titulo, c.agente, c.modelo, c.esforco, c.contaClaude], ["Rotina: Prospecção da manhã — 17/12", "prospeccao", "claude-code-deepseek", "max", null]);
  assert.deepEqual(c.mensagens, [falaDaRotina(CRON, T)]);
  const item = await fila.proximo([CRON.id], T);
  assert.deepEqual([item.item, item.dados.conversa], [`horario@${T}`, ID]);
});

test("registrar: Revy routine writes agentless conversation", async (t) => {
  const r = raiz(t);
  const chamadas = [];
  const conversas = { registrar: async (pessoa, entrada, opcoes) => { chamadas.push([pessoa, entrada, opcoes]); return { id: entrada.id }; } };
  const chat = chatDasRotinas({ raiz: r, conversas, fila: filaEmMemoria() });
  const revy = { ...CRON, agente: undefined };
  assert.equal(await chat.registrar(revy, { conversa: ID, texto: "feito", agora: T }), ID);
  const [pessoa, entrada, { titulo }] = chamadas[0];
  assert.equal(pessoa, "gustavo");
  assert.ok(entrada.agente === undefined || entrada.agente === null);
  assert.equal(titulo, "Rotina: Prospecção da manhã — 17/12");
  assert.deepEqual(entrada.mensagens, [falaDaRotina(revy, T), { role: "assistant", texto: "feito", quando: T }]);
});

test("timer: Claude (subscription) carries block account, or prospecting default", async (t) => {
  const conversas = conversasFalsas();
  await chatDasRotinas({ raiz: raiz(t, { bloco: { modelo: "claude-code" } }), conversas, fila: filaEmMemoria(), novoId: () => ID }).enfileirar(CRON, { agora: T });
  assert.equal(conversas.todas.get(ID).contaClaude, "pessoal1");
});

function painel(t, { enviarClaude, enviar = async () => {}, env = {}, estado, tarefas, ...opcoes } = {}) {
  const r = raiz(t, opcoes), registros = [], falsas = conversasFalsas(), conversas = { todas: falsas.todas, registrar: (p, e, o) => { registros.push(e); return falsas.registrar(p, e, o); } }, fila = filaEmMemoria(), pedidos = [], entregues = [];
  let relogio = T;
  const claudeCode = { enviar: async (p) => { pedidos.push(p); return enviarClaude ? enviarClaude(p) : { mensagem: "Enfileirei 12 aberturas." }; }, ...(estado && { estado }) };
  const executor = criarRotinasNoChat({ raiz: r, fila, conversas, claudeCode, enviar: async (d, texto) => { entregues.push([d, texto]); await enviar(d, texto); }, agora: () => relogio, env: { PAINEL_DOMINIO: "painel.exemplo.test", ...env }, ...(tarefas && { tarefas }) });
  const chat = chatDasRotinas({ raiz: r, conversas, fila, novoId: () => ID });
  return { r, conversas, registros, fila, pedidos, entregues, executor, chat, andar: (ms) => { relogio += ms; } };
}

test("dashboard: runs request on Claude Code in routine conversation, writes answer, delivers with link and marks done", async (t) => {
  const p = painel(t);
  assert.equal(await p.executor.tique(), "vazio");
  await p.chat.enfileirar(CRON, { agora: T });
  assert.equal(await p.executor.tique(), "feito");
  assert.deepEqual(p.pedidos, [{ texto: PREAMBULO + CRON.pedido, conversa: ID, esforco: "max", pessoa: "gustavo", conta: undefined, modelo: "claude-code-deepseek", agente: "prospeccao", rotina: { id: CRON.id, versao: undefined } }]);
  assert.deepEqual(p.conversas.todas.get(ID).mensagens.map((m) => [m.role, m.texto]), [["user", CRON.pedido], ["assistant", "Enfileirei 12 aberturas."]]);
  assert.deepEqual(p.entregues, [["gustavo", `Enfileirei 12 aberturas.\n\nAbrir a conversa no painel: https://painel.exemplo.test/conversa?abrir=${ID}`]]);
  const [aviso] = lerAvisos(p.r).avisos;
  assert.deepEqual([aviso.tipo, aviso.titulo, aviso.texto, aviso.link], ["rotina", "Prospecção da manhã", "Enfileirei 12 aberturas.", `/conversa?abrir=${ID}`]);
  assert.equal(await p.executor.tique(), "vazio", "um item roda uma vez");
  assert.ok(readFileSync(arquivoCronsLog(p.r), "utf8").includes(`"conversa":"${ID}"`));
});

test("dashboard: tasks chat routine carries its soLe and task tools dashboard gives", async (t) => {
  const pedidas = [], p = painel(t, { tarefas: (o) => { pedidas.push(o); return { tarefas: "as da rotina" }; }, crons: [{ ...CRON, soLe: true }] });
  await p.chat.enfileirar(CRON, { agora: T });
  assert.equal(await p.executor.tique(), "feito");
  assert.deepEqual([p.pedidos[0].rotina.soLe, p.pedidos[0].tarefas], [true, "as da rotina"]);
  assert.deepEqual([pedidas[0].pedido, pedidas[0].conversa, pedidas[0].agente], [CRON.pedido, ID, CRON.agente]);
});

test("dashboard: a routine from before the tasks chat was the default gets no task tools; one approved with the chat on does", async (t) => {
  for (const [chat, soLe, ganha] of [[undefined, undefined, false], [undefined, true, true], [true, undefined, true]]) {
    const cron = { ...CRON, agente: DEV, ...(soLe && { soLe }) }, p = painel(t, { tarefas: () => ({ tarefas: "as da rotina" }), crons: [cron] });
    writeFileSync(join(p.r, "config", "cliente.json"), JSON.stringify({ terminal: true, modulos: { desenvolvedor: true } }));
    const arq = join(p.r, "config", "agentes.json"), d = JSON.parse(readFileSync(arq, "utf8")); d.agentes[DEV].esteira = { ...(chat && { chat }) }; writeFileSync(arq, JSON.stringify(d));
    await p.chat.enfileirar(cron, { agora: T });
    assert.equal(await p.executor.tique(), "feito");
    assert.equal(p.pedidos[0].tarefas, ganha ? "as da rotina" : undefined, `chat ${chat}, soLe ${soLe}`);
  }
});

test("dashboard: busy agent (409) retries in 2 min without spending attempt; after 1 h gives up and says in conversation", async (t) => {
  const p = painel(t, { enviarClaude: () => { throw Object.assign(new Error("ocupado"), { status: 409 }); } });
  await p.chat.enfileirar(CRON, { agora: T });
  assert.equal(await p.executor.tique(), "adiada");
  assert.equal(await p.executor.tique(), "vazio", "espera os 2 min");
  p.andar(2 * 60_000);
  assert.equal(await p.executor.tique(), "adiada");
  p.andar(60 * 60_000);
  assert.equal(await p.executor.tique(), "falhou");
  const msgs = p.conversas.todas.get(ID).mensagens;
  assert.match(msgs.at(-1).texto, /^_A rotina não terminou: ocupado\./);
  const [aviso] = lerAvisos(p.r).avisos;
  assert.deepEqual([aviso.tipo, aviso.link], ["alerta", `/conversa?abrir=${ID}`]);
  assert.deepEqual(p.entregues, []);
});

test("dashboard: account limit fails at once, with sentence, and disabled routine does not run", async (t) => {
  const p = painel(t, { enviarClaude: () => { throw Object.assign(new Error("limite"), { status: 429 }); } });
  await p.chat.enfileirar(CRON, { agora: T });
  assert.equal(await p.executor.tique(), "falhou");
  assert.match(p.conversas.todas.get(ID).mensagens.at(-1).texto, /limite/);
  const q = painel(t, { crons: [{ ...CRON, ligada: false }] });
  await q.chat.enfileirar(CRON, { agora: T });
  assert.equal(await q.executor.tique(), "vazio");
});

// Pipeline agent with invented id: its routine brings no picked model, so what dashboard has counts.
const DO_DEV = { ...CRON, agente: DEV };
const comLogin = (estado, enviarClaude, env = { OPENCODE_API_KEY: "chave" }) => (t) => painel(t, { crons: [DO_DEV], env, estado: async () => ({ estado, dica: "" }), enviarClaude });

test("dashboard: without logged Claude and with DeepSeek key, routine runs on DeepSeek and conversation follows it", async (t) => {
  for (const estado of ["ausente", "expirou"]) {
    const p = comLogin(estado)(t);
    await p.chat.enfileirar(DO_DEV, { agora: T });
    assert.equal(await p.executor.tique(), "feito");
    assert.deepEqual([p.pedidos[0].modelo, p.pedidos[0].esforco, p.pedidos[0].conta, p.pedidos[0].agente], ["claude-code-deepseek", "high", undefined, DEV]);
    assert.equal(p.registros.at(-1).modelo, "claude-code-deepseek");
  }
});

test("dashboard: with Claude logged or without key, routine does not swap model", async (t) => {
  for (const p of [comLogin("logado")(t), comLogin("ausente", undefined, {})(t)]) {
    await p.chat.enfileirar(DO_DEV, { agora: T });
    await p.executor.tique();
    assert.equal(p.pedidos[0].modelo, "claude-code");
  }
});

test("dashboard: with Claude chosen in Prospecting record, routine does not swap model", async (t) => {
  const escolhido = painel(t, { bloco: { modelo: "claude-code" }, env: { OPENCODE_API_KEY: "chave" }, estado: async () => ({ estado: "ausente", dica: "" }) });
  await escolhido.chat.enfileirar(CRON, { agora: T });
  await escolhido.executor.tique();
  assert.equal(escolhido.pedidos[0].modelo, "claude-code");
});

test("dashboard: error not passing alone (Claude not installed, no login) fails at once; busy conversation waits", async (t) => {
  const falha = (extra) => () => { throw Object.assign(new Error("O binário claude não está instalado na VPS."), { status: 503, ...extra }); };
  const fixo = comLogin("ausente", falha({ fixo: true }), {})(t);
  await fixo.chat.enfileirar(DO_DEV, { agora: T });
  assert.equal(await fixo.executor.tique(), "falhou");
  assert.match(fixo.conversas.todas.get(ID).mensagens.at(-1).texto, /não está instalado/);
  const passa = comLogin("logado", falha({}))(t);
  await passa.chat.enfileirar(DO_DEV, { agora: T });
  assert.equal(await passa.executor.tique(), "adiada");
});

test("dashboard: agent left with routine queued: conversation gets answer that it did not run, calling nobody", async (t) => {
  const p = painel(t, { crons: [DO_DEV] });
  await p.chat.enfileirar(DO_DEV, { agora: T });
  // Deleting the agent moves routine to Revy, off: dashboard no longer takes item.
  writeFileSync(join(p.r, "config", "crons.json"), JSON.stringify([{ ...DO_DEV, agente: undefined, ligada: false }]));
  assert.equal(await p.executor.tique(), "falhou");
  assert.equal(p.pedidos.length, 0);
  assert.match(p.conversas.todas.get(ID).mensagens.at(-1).texto, /^_A rotina não terminou: o agente dela mudou/);
  assert.equal(await p.executor.tique(), "vazio");
});

test("dashboard restarted midway: item returns to queue and runs again; third time gives up", async (t) => {
  const p = painel(t);
  await p.chat.enfileirar(CRON, { agora: T });
  const prox = await p.fila.proximo([CRON.id], T);
  await p.fila.tomar(prox.rotina, prox.item, T);
  assert.equal(await p.executor.recuperar(), 1);
  await p.fila.tomar(prox.rotina, prox.item, T);
  await p.executor.recuperar();
  assert.equal(await p.executor.tique(), "falhou");
  assert.equal(p.pedidos.length, 0);
});

test("real database: routine conversation born with title, shows first in agent history and continues with owner", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const conversas = criarConversas(async () => banco), fila = filaNoBanco(async () => banco), r = raiz(t);
  await conversas.registrar("gustavo", { id: "33333333-3333-4333-8333-333333333333", agente: "prospeccao", mensagens: [{ role: "user", texto: "oi" }] });
  const chat = chatDasRotinas({ raiz: r, conversas, fila, novoId: () => ID });
  await chat.enfileirar(CRON, { agora: T });
  const executor = criarRotinasNoChat({ raiz: r, fila, conversas, claudeCode: { enviar: async () => ({ mensagem: "Pronto." }) }, enviar: undefined, agora: () => T });
  assert.equal(await executor.tique(), "feito");
  // Owner continues: their exchange goes at end and title stays the routine's.
  await conversas.registrar("gustavo", { id: ID, agente: "prospeccao", mensagens: [{ role: "user", texto: "e os lembretes?" }, { role: "assistant", texto: "Também." }] });
  const [primeira, segunda] = await conversas.listar("gustavo", { agente: "prospeccao" });
  assert.equal(primeira.id, ID);
  assert.equal(segunda.id, "33333333-3333-4333-8333-333333333333");
  assert.equal(primeira.titulo, "Rotina: Prospecção da manhã — 17/12");
  assert.deepEqual(primeira.mensagens.map((m) => [m.role, m.texto, m.rotina?.nome ?? null]), [
    ["user", CRON.pedido, "Prospecção da manhã"], ["assistant", "Pronto.", null], ["user", "e os lembretes?", null], ["assistant", "Também.", null]]);
  assert.equal((await fila.ultimas(CRON.id, 1))[0].estado, "feito");
});

test("dashboard: unfinished routine says so in conversation in its person language", async (t) => {
  idiomaDeTeste(t, { perfis: { [CRON.pessoa]: "en" } });
  const p = painel(t, { enviarClaude: () => { throw Object.assign(new Error("busy"), { status: 409 }); } });
  await p.chat.enfileirar(CRON, { agora: T });
  await p.executor.tique(); p.andar(2 * 60_000); await p.executor.tique(); p.andar(60 * 60_000); await p.executor.tique();
  assert.equal(p.conversas.todas.get(ID).mensagens.at(-1).texto, "_The routine didn't finish: busy. Write here to ask again._");
});
