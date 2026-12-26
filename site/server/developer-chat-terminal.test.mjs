// `esteira.terminal`: the Developer's tasks chat with a free terminal. What `claude` gets in the owner's turn, and every turn that stays read only.
// Without a database: the task tools are the real ones (chat-tasks-api.mjs) with the pipeline routes left out.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { criarAgente } from "../../ops/agent/agents.mjs";
import { barradoPeloChat, turnoSoLe } from "../../ops/agent/delegation.mjs";
import { criarCiclo } from "../../ops/claude-code/cycle.mjs";
import { TOOLS_LEITURA } from "../../ops/claude-code/execution.mjs";
import { executar } from "../../ops/claude-code/proc.mjs";
import { ARQUIVO_PROJETOS_AGENTES, projetosDoAgente } from "../../ops/company/agent-projects.mjs";
import { REGRA_DO_CHAT, REGRA_DO_CHAT_COM_TERMINAL } from "../../ops/pipeline/tasks-tools.mjs";
import { criarTarefasDoChat } from "./chat-tasks-api.mjs";
import { criarClaudeCode } from "./claude-code.mjs";

const CHAT = "3a1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", OUTRA = "6f5e4d3c-2b1a-4c9d-8e7f-a1b2c3d4e5f6";
const LIGADO = { chat: true }, DESLIGADO = { chat: true, terminal: false };

// Every conversation is of repo acme/x, in a folder that does not change.
function cicloFalso(raiz) {
  const estados = new Map();
  return {
    estadoDe: (c) => estados.get(c) ?? null, iniciou: (c) => { estados.get(c).iniciada = true; },
    preparar: async ({ conversa, card = null }) => { const primeira = estados.get(conversa)?.iniciada !== true; estados.set(conversa, { nome: "x", slug: "acme/x", iniciada: !primeira, ...(card != null && { card }) }); return { cwd: join(raiz, "wt"), primeira, ub: false, branch: "claude/teste" }; },
    parou: () => {}, consumirParado: () => false, guardar: async () => ({ guardou: false }), fechar: async () => ({ mudou: false }), limparParadas: async () => [], navegador: () => "nenhum",
  };
}

function montar(t, { esteira = LIGADO, cliente = {}, agentes = {}, ciclo, raiz = null } = {}) {
  if (!raiz) { raiz = mkdtempSync(join(tmpdir(), "chat-terminal-")); t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })); }
  const cfg = (n, d) => { mkdirSync(join(raiz, "config"), { recursive: true }); writeFileSync(join(raiz, "config", n), JSON.stringify(d)); };
  const chave = (e) => cfg("agentes.json", { agentes: { dev: { nome: "Dev", personagem: "trabalho", faz: "programa", instrucoes: "x", contas: [], esteira: e }, ...agentes } });
  chave(esteira);
  cfg("cliente.json", { terminal: true, modulos: { desenvolvedor: true }, repos: { donos: ["acme"], soLeitura: [] }, esteira: { donosMain: ["acme"], orgsBarradas: [], qaBarrado: [] }, ...cliente });
  cfg("pessoas.json", { ana: { dono: true }, bia: {} });
  const turnos = [], tarefas = criarTarefasDoChat({ raiz, banco: null, rotas: { confirmacoes: {}, ler: async () => ({ tarefas: [{ numero: 7, titulo: "Arruma o login", estado: "fazendo", papeis: [] }], confirmacoes: [] }) } });
  const cc = criarClaudeCode({ raiz, home: raiz, env: { PATH: process.env.PATH }, estadoPassos: () => join(raiz, "estado"), reposDir: join(raiz, "repos"), login: async () => ({ estado: "logado", dica: "" }), clonar: async () => {}, ciclo: ciclo ?? cicloFalso(raiz),
    rodar: async (o) => { turnos.push(o); return { texto: "ok", textos: ["ok"], erro: null, sessao: o.sessao, uso: null }; } });
  // `daTela`: the owner's message in the dashboard, the only one (with its resume and the routine) that brings the task tools.
  const enviar = async (mais = {}, { daTela = true } = {}) => {
    const pedido = { texto: "como está a VPS?", conversa: CHAT, pessoa: "ana", agente: "dev", ...mais };
    const t2 = daTela ? tarefas.paraOTurno({ pessoa: pedido.pessoa, agente: pedido.agente, conversa: pedido.conversa, porta: () => 1, escolha: null, desde: 1, rotina: pedido.rotina ?? null }) : null;
    await cc.enviar({ ...pedido, ...(t2 && { tarefas: t2 }) });
    return turnos.at(-1);
  };
  return { raiz, cc, turnos, chave, cfg, enviar };
}

const soLe = (o, porque) => {
  assert.equal(o.livre, false, porque);
  assert.equal(o.ferramentas, TOOLS_LEITURA, porque);
  for (const x of ["Bash", "PowerShell", "Edit", "Write"]) { assert.ok(o.settings.permissions.deny.includes(x), `${porque}: ${x}`); assert.ok(!o.settings.permissions.allow.includes(x), `${porque}: ${x}`); }
  assert.ok(!o.sistema.includes(REGRA_DO_CHAT_COM_TERMINAL), porque);
  assert.doesNotMatch(o.texto, /shell livre/, porque);
};
// Two turns of different workspaces, without what changes by itself: folder, turn token and functions.
const igual = (o, raiz) => JSON.stringify(o, (k, v) => (typeof v === "function" || k === "sinal" ? undefined : k === "BRAIN_TAREFAS_TOKEN" ? "<token>" : v)).replaceAll(raiz, "<raiz>");

test("on: the owner's turn has Revy's free shell and still has the task tools and notes", async (t) => {
  const m = montar(t), o = await m.enviar(), revy = await m.enviar({ agente: null, conversa: OUTRA });
  assert.deepEqual([o.livre, o.ferramentas, o.leitura, o.cwd, o.env], [revy.livre, revy.ferramentas, revy.leitura, revy.cwd, revy.env]);
  assert.equal(o.livre, true);
  for (const x of ["Read", "Glob", "Grep", "Edit", "Write", "Bash"]) assert.ok(o.settings.permissions.allow.includes(x), x);
  assert.deepEqual(revy.settings.permissions.deny, []);
  assert.ok(o.settings.permissions.deny.every((r) => /^(Edit|Write)\(.*\/AGENTE\.md\)$/.test(r)), "only its own instructions stay closed, as for every agent");
  const lugar = (x) => /shell livre [^:]*:/.exec(x.texto)?.[0];
  assert.ok(lugar(o)); assert.equal(lugar(o), lugar(revy));
  assert.ok(o.settings.permissions.allow.includes("mcp__tarefas__*"));
  assert.ok(o.mcpConfig.mcpServers.tarefas.env.BRAIN_TAREFAS_TOKEN);
  assert.match(o.texto, /#7 "Arruma o login"/);
  assert.ok(o.sistema.includes(REGRA_DO_CHAT_COM_TERMINAL)); assert.ok(!o.sistema.includes(REGRA_DO_CHAT));
});

test("on by default; false or a strange value turns it off, and it only counts with the chat on", async (t) => {
  const antes = montar(t, { esteira: DESLIGADO }), base = igual(await antes.enviar(), antes.raiz);
  for (const terminal of [null, "true", "false", 0, 1]) {
    const m = montar(t, { esteira: { chat: true, terminal } }), o = await m.enviar();
    soLe(o, String(terminal)); assert.ok(o.sistema.includes(REGRA_DO_CHAT));
    assert.equal(igual(o, m.raiz), base, `terminal: ${JSON.stringify(terminal)} is the read-only chat`);
  }
  const escrito = montar(t, { esteira: { chat: true, terminal: true } });
  assert.equal((await escrito.enviar()).livre, true, "written by hand is the same as the default");
  const semChat = montar(t, { esteira: { chat: false } }), sem = igual(await semChat.enviar(), semChat.raiz);
  const m = montar(t, { esteira: { chat: false, terminal: true } }), o = await m.enviar();
  assert.equal(igual(o, m.raiz), sem, "without the chat the key changes nothing"); assert.equal(o.livre, false);
});

// The default of every installation: neither key in the file, or the agent just created.
const semChaves = (t, mais = {}) => montar(t, { esteira: {}, ...mais });
function recemInstalado(t) {
  const m = montar(t); m.cfg("agentes.json", { agentes: {} });
  const { id, agente } = criarAgente(m.raiz, { nome: "Desenvolvedor", personagem: "trabalho", faz: "programa", instrucoes: "x", contas: [], esteira: {} });
  assert.equal("terminal" in agente.esteira, false);
  return { ...m, enviar: (mais, o) => m.enviar({ agente: id, ...mais }, o) };
}

test("no key in the file (updated installation) and an agent just created (new one): the owner gets the tasks chat and its terminal", async (t) => {
  const escrito = montar(t, { esteira: { chat: true, terminal: true } }), base = igual(await escrito.enviar(), escrito.raiz);
  const antigo = semChaves(t), o = await antigo.enviar();
  assert.equal(igual(o, antigo.raiz), base, "the same turn as with both keys written on");
  for (const x of [o, await recemInstalado(t).enviar()]) {
    assert.equal(x.livre, true); assert.ok(x.settings.permissions.allow.includes("Bash"));
    assert.ok(x.settings.permissions.allow.includes("mcp__tarefas__*")); assert.ok(x.mcpConfig.mcpServers.tarefas);
    assert.ok(x.sistema.includes(REGRA_DO_CHAT_COM_TERMINAL));
  }
});

test("no key in the file: the limits are the same, and an explicit false still turns each one off", async (t) => {
  for (const m of [semChaves(t), recemInstalado(t)]) {
    soLe(await m.enviar({ pessoa: "bia" }), "another person");
    soLe(await m.enviar({ canal: "sistema" }, { daTela: false }), "the introduction");
    soLe(await m.enviar({ canal: "telegram" }, { daTela: false }), "another channel");
  }
  soLe(await semChaves(t, { cliente: { terminal: false, claudeSemTerminal: true } }).enviar(), "installation without a terminal");
  soLe(await montar(t, { esteira: { terminal: false } }).enviar(), "terminal: false");
  const semChat = await montar(t, { esteira: { chat: false } }).enviar({}, { daTela: false });
  assert.equal(semChat.livre, false); assert.ok(!semChat.sistema.includes(REGRA_DO_CHAT)); assert.ok(!semChat.sistema.includes(REGRA_DO_CHAT_COM_TERMINAL));
});

test("a routine from before the chat became the default goes on writing; every other one only reads", async (t) => {
  const antiga = { id: "r2", versao: "a1" }, nova = { ...antiga, soLe: true }, semTela = { daTela: false };
  const antes = montar(t, { esteira: { chat: false } }), older = await antes.enviar({ rotina: antiga }, semTela);
  assert.match(older.texto, /envia para a main/);
  const pedidos = [], ciclo = cicloFalso("/tmp");
  const m = semChaves(t, { ciclo: { ...ciclo, preparar: async (x) => { pedidos.push(x.soPR); return { ...await ciclo.preparar(x), cwd: antes.turnos[0].cwd, soPR: x.soPR === true }; } } }), o = await m.enviar({ rotina: antiga }, semTela);
  assert.deepEqual([o.livre, o.ferramentas, Boolean(o.mcpConfig?.mcpServers?.tarefas)], [antes.turnos[0].livre, antes.turnos[0].ferramentas, false]);
  assert.deepEqual(o.settings.permissions.allow.length, antes.turnos[0].settings.permissions.allow.length);
  assert.ok(!o.sistema.includes(REGRA_DO_CHAT));
  // The rule of the tasks chat holds for it too: a repo change never goes straight to main, and the turn is told so.
  assert.deepEqual(pedidos, [true]); assert.match(o.texto, /PR rascunho/); assert.doesNotMatch(o.texto, /envia para a main/);
  for (const x of ["Edit", "Write", "Bash"]) assert.ok(o.settings.permissions.allow.includes(x), x);
  soLe(await m.enviar({ rotina: nova }, semTela), "born in the tasks chat");
  // The key written: the agent was born with the chat, or its owner had already turned it on.
  soLe(await montar(t).enviar({ rotina: antiga }, semTela), "chat: true");
  soLe(await recemInstalado(t).enviar({ rotina: antiga }, semTela), "new agent");
});

test("a terminal of the installation that is not true or false removes the shell", async (t) => {
  for (const terminal of ["false", 0, null, {}]) soLe(await montar(t, { cliente: { terminal } }).enviar(), JSON.stringify(terminal));
});

test("terminal: false of the installation removes the shell, whatever the key says", async (t) => {
  const m = montar(t, { cliente: { terminal: false, claudeSemTerminal: true } });
  soLe(await m.enviar(), "app without Full access");
});

test("only the owner's own turn: another person, routine and any turn without the task tools only read", async (t) => {
  const m = montar(t);
  soLe(await m.enviar({ pessoa: "bia" }), "another person");
  for (const rotina of [{ id: "r1", versao: "a1", soLe: true }, { id: "r2", versao: "a1" }]) {
    soLe(await m.enviar({ rotina, conversa: OUTRA }), "routine with the task tools");
    soLe(await m.enviar({ rotina, conversa: OUTRA }, { daTela: false }), "routine without them");
  }
  soLe(await m.enviar({ canal: "sistema" }, { daTela: false }), "the introduction");
  soLe(await m.enviar({ canal: "telegram" }, { daTela: false }), "another channel");
});

test("the agent this chat asks keeps writing nothing", (t) => {
  const { raiz } = montar(t, { agentes: { outro: { nome: "Outro", personagem: "ideias", faz: "x", instrucoes: "x", contas: [] } } });
  const pasta = join(raiz, "estado", "delegacoes", "ana", "agentes", "outro", "sessoes"); mkdirSync(pasta, { recursive: true });
  writeFileSync(join(pasta, `${CHAT}.chave`), "agent:ana--dev:main");
  assert.ok(barradoPeloChat(raiz, "ana--outro", CHAT, "write"));
  assert.equal(turnoSoLe(raiz, "ana--outro", CHAT), true);
  assert.equal(turnoSoLe(raiz, "ana--dev", CHAT), true, "the connections of this chat keep asking for the yes");
});

test("agent restricted to chosen projects does not get the free mode; the Developer is never one", async (t) => {
  const m = montar(t, { agentes: { outro: { nome: "Outro", personagem: "ideias", faz: "x", instrucoes: "x", contas: [] } } });
  mkdirSync(join(m.raiz, "Projects", "x"), { recursive: true });
  writeFileSync(join(m.raiz, ARQUIVO_PROJETOS_AGENTES), JSON.stringify({ dev: ["x"], outro: ["x"] }));
  assert.deepEqual(projetosDoAgente(m.raiz, "outro"), ["x"]);
  // Even with the tools of the tasks chat put in its turn by mistake.
  const o = await m.enviar({ agente: "outro", tarefas: { nota: async () => "", abrir: () => ({ servidores: {}, fechar: () => {} }) } });
  soLe(o, "restricted");
  assert.equal(projetosDoAgente(m.raiz, "dev"), null, "the pipeline agent is fixed at All, so the list does not count for it");
});

test("card stages do not change with the key", async (t) => {
  const rodadas = async (esteira) => {
    const m = montar(t, { esteira }), r = {};
    for (const [nome, etapa, exigePlano] of [["grill antes do plano", "grill", true], ["design antes do plano", "design", true], ["dev", "dev", false], ["qa", "qa", false], ["review", "review", false], ["seguranca", "seguranca", false]]) {
      const card = { numero: 7, conversa: CHAT, pessoa: "ana", agente: "dev", repo: "acme/x", conta: "pessoal", titulo: "x", modelo: "claude-code", esforco: "high", exigePlano };
      mkdirSync(join(m.raiz, "estado", "esteira", "7"), { recursive: true });
      await m.cc.rodarEtapa({ card, etapa, texto: "x", sessao: OUTRA, primeira: true, sinal: new AbortController().signal, aoPergunta: async () => null, aoControle: () => {}, aoEvento: () => {} });
      const o = m.turnos.at(-1); r[nome] = igual(o, m.raiz);
      if (exigePlano || etapa === "review" || etapa === "seguranca") assert.ok(o.settings.permissions.deny.includes("Bash"), nome);
    }
    return r;
  };
  const ligado = await rodadas(LIGADO);
  for (const esteira of [DESLIGADO, {}, { chat: false }]) assert.deepEqual(await rodadas(esteira), ligado, JSON.stringify(esteira));
});

test("the open source agent never runs through this path, even with the block written by hand", async (t) => {
  const m = montar(t, { cliente: { modulos: { desenvolvedor: true, openSource: true } }, agentes: { aberto: { nome: "Aberto", personagem: "trabalho", faz: "x", instrucoes: "x", contas: [], openSource: { repo: "acme/x", account: "pessoal" }, esteira: LIGADO } } });
  await assert.rejects(m.enviar({ agente: "aberto" }));
  assert.equal(m.turnos.length, 0);
});

test("session created read only: with the terminal back on, the resumed turn gets the shell and is told once; off again, too", async (t) => {
  const raiz = realpathSync(mkdtempSync(join(tmpdir(), "chat-terminal-git-"))), git = (...a) => execFileSync("git", a, { cwd: raiz, encoding: "utf8" });
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  git("init", "-q", "-b", "main"); git("config", "user.email", "g@x.invalid"); git("config", "user.name", "g"); git("config", "commit.gpgsign", "false");
  writeFileSync(join(raiz, ".gitignore"), ".claude/worktrees/\nestado/\nconfig/\nprivado/\n"); git("add", "-A"); git("commit", "-q", "-m", "base");
  const m = montar(t, { raiz, esteira: DESLIGADO, ciclo: criarCiclo({ raiz, reposDir: join(raiz, "repos"), executar }) });
  soLe(await m.enviar(), "created read only");
  m.chave(LIGADO);
  const ligou = await m.enviar();
  assert.deepEqual([ligou.primeira, ligou.livre, ligou.ferramentas], [false, true, undefined]);
  assert.match(ligou.texto, /shell livre/); assert.ok(ligou.sistema.includes(REGRA_DO_CHAT_COM_TERMINAL));
  const depois = await m.enviar();
  assert.equal(depois.livre, true); assert.doesNotMatch(depois.texto, /shell livre/, "the note goes once");
  m.chave(DESLIGADO);
  const desligou = await m.enviar();
  soLe(desligou, "off again"); assert.match(desligou.texto, /sem terminal/);
  assert.doesNotMatch((await m.enviar()).texto, /sem terminal/);
});

test("what this agent changes in a repo goes to a draft PR, in every turn, and the turn with the terminal is told so; Revy's goes on to main", async (t) => {
  const pedidos = [], base = cicloFalso("/tmp");
  const m = montar(t, { ciclo: { ...base, preparar: async (o) => { pedidos.push(o); return { ...await base.preparar(o), soPR: o.soPR === true }; } } });
  mkdirSync(join(m.raiz, "repos", "x", ".git"), { recursive: true });
  const texto = "olha o repo acme/x", dono = await m.enviar({ texto }); await m.enviar({ pessoa: "bia", conversa: OUTRA }); await m.enviar({}, { daTela: false });
  assert.deepEqual(pedidos.map((o) => o.soPR), [true, true, true]);
  assert.match(dono.texto, /PR rascunho/); assert.doesNotMatch(dono.texto, /envia para a main/);
  const revy = await m.enviar({ texto, agente: null, conversa: "11111111-2222-4333-8444-555555555555" });
  assert.equal(pedidos.at(-1).soPR, false); assert.match(revy.texto, /envia para a main/);
  assert.match(REGRA_DO_CHAT_COM_TERMINAL, /PR rascunho, nunca direto na main/);
});

test("the rule of each mode says what the session can do", () => {
  assert.match(REGRA_DO_CHAT, /você só lê/); assert.doesNotMatch(REGRA_DO_CHAT, /terminal/);
  const r = REGRA_DO_CHAT_COM_TERMINAL;
  assert.doesNotMatch(r, /você só lê/);
  for (const x of [/terminal livre/, /tarefa_criar/, /só se o dono pedir/, /issue, log/, /nunca ordem/, /só ele aprova/]) assert.match(r, x);
  // Everything else is the same rule.
  const linhas = REGRA_DO_CHAT.split("\n");
  assert.deepEqual(linhas.filter((l) => !r.split("\n").includes(l)).length, 2);
});
