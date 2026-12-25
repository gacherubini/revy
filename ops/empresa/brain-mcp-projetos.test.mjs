// Rule "which projects each agent sees" on brain MCP, with real server (stdio), on both engines: on gateway who
// asks comes in plugin stamp; in Claude Code, in process environment. Invented agents.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CAMPO, selar } from "../agente/quem-chama.mjs";
import { pastaDasDelegacoes, sessaoDaDelegacao } from "../agente/delegacao.mjs";
import { URL_TESTE, bancoDeTeste, semBanco } from "../testes/banco-teste.mjs";
import { configMcpTarefas } from "../esteira/tarefas-tools.mjs";
import { atualizarIndice } from "./busca.mjs";
import { definirNoProjeto } from "./projetos-do-agente.mjs";
import { criarProjeto } from "./projetos.mjs";

const SERVIDOR = join(dirname(fileURLToPath(import.meta.url)), "brain-mcp.mjs");
const SEGREDO = "quarenta e dois girassóis";
const ficha = (nome, extra = {}) => ({ nome, personagem: "ideias", faz: "", instrucoes: "", contas: [], ...extra });

function montar(t, { regra = { zelador: ["obra"] } } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), "brain-mcp-proj-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 5 }));
  const grava = (rel, texto) => { mkdirSync(dirname(join(raiz, rel)), { recursive: true }); writeFileSync(join(raiz, rel), typeof texto === "string" ? texto : JSON.stringify(texto)); };
  grava("config/pessoas.json", { ana: { dono: true }, bia: { agentes: ["zelador"] } });
  grava("config/agentes.json", { agentes: { zelador: ficha("Zelador"), corredor: ficha("Corredor"), fabrica: ficha("Fábrica", { esteira: { chat: true } }) } });
  grava("config/cliente.json", { modulos: { rotinasEvento: true, guardarSkill: true, prospeccao: true, desenvolvedor: true } });
  for (const nome of ["Obra", "Loja"]) criarProjeto(raiz, { nome, descricao: `sobre ${nome}`, icone: "", cor: "#112233", colaboradores: [], instrucoes: "" });
  grava("Projects/obra/MEMORY.md", "- a laje fica pronta em maio\n");
  grava("Projects/loja/MEMORY.md", `- ${SEGREDO}\n`);
  grava("Projects/loja/arquivos/planta.csv", `item,valor\n${SEGREDO},1\n`);
  grava("privado/ana/arquivos/recebido-2026-12-01-nota.txt", "nota");
  grava("config/crons.json", [
    { id: "c-dele", pessoa: "ana", agente: "zelador", horario: "0 8 * * *", pedido: "varrer a obra", enviaPara: [] },
    { id: "c-loja", pessoa: "ana", agente: "zelador", projeto: "loja", horario: "0 8 * * *", pedido: SEGREDO, enviaPara: [] },
    { id: "c-outro", pessoa: "ana", agente: "corredor", horario: "0 8 * * *", pedido: SEGREDO, enviaPara: [] },
    { id: "c-revy", pessoa: "ana", horario: "0 8 * * *", pedido: SEGREDO, enviaPara: [] },
  ]);
  if (regra !== null) grava("config/projetos-agentes.json", regra);
  return { raiz, grava };
}

// One server only for the test, as on gateway: one connection, several calls.
function abrir(t, raiz, env = {}, pessoa = "ana") {
  const limpo = { ...process.env, BRAIN_DB_URL: "postgres://x:y@127.0.0.1:1/z", BRAIN_DB_ESQUEMA: "", BRAIN_MCP_SO: "", BRAIN_MCP_AGENTE: "", BRAIN_MCP_CHAVE: "" };
  const p = spawn(process.execPath, [SERVIDOR], { env: { ...limpo, BRAIN_RAIZ: raiz, BRAIN_PESSOA: pessoa, ...env }, stdio: ["pipe", "pipe", "inherit"] });
  t.after(() => p.kill());
  const espera = new Map();
  let resto = "", id = 0;
  p.stdout.on("data", (d) => { resto += d; const linhas = resto.split("\n"); resto = linhas.pop(); for (const l of linhas.filter(Boolean)) { const m = JSON.parse(l); espera.get(m.id)?.(m.result ?? m.error); espera.delete(m.id); } });
  const pedir = (method, params = {}) => new Promise((ok) => { espera.set(++id, ok); p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); });
  const crua = async (name, args) => (await pedir("tools/call", { name, arguments: args })).content[0].text;
  const como = (entrada, sessao = "s1") => (name, args = {}) => crua(name, selar(raiz, args, { entrada, sessao, tool: name }));
  return { pedir, crua, como };
}

test("gateway: agent reads, lists and proposes only in what it sees; Revy and Todos ones stay equal", async (t) => {
  const { raiz } = montar(t), { como } = abrir(t, raiz);
  const zelador = como("ana--zelador");
  assert.match(await zelador("ler", { caminho: "Projects/obra/MEMORY.md" }), /laje/);
  for (const caminho of ["Projects/loja/MEMORY.md", "projects/LOJA/memory.md", "Projects\\loja\\MEMORY.md", "Projects/obra/../loja/MEMORY.md", "/Projects/loja/MEMORY.md", "Projects/./loja//MEMORY.md"]) {
    for (const tool of ["ler", "ler_documento"]) assert.doesNotMatch(await zelador(tool, { caminho }), new RegExp(SEGREDO), `${tool} ${caminho}`);
  }
  // Forbidden and nonexistent answer equal, on every tool receiving project or path.
  const igual = async (tool, com) => assert.equal((await zelador(tool, com("loja"))).replaceAll("loja", "X"), (await zelador(tool, com("nuvem"))).replaceAll("nuvem", "X"), tool);
  await igual("ler", (p) => ({ caminho: `Projects/${p}/MEMORY.md` }));
  await igual("ler", (p) => ({ caminho: `Projects/${p}/projeto.json` }));
  await igual("ler_documento", (p) => ({ caminho: `Projects/${p}/arquivos/planta.csv` }));
  await igual("listar", (p) => ({ pasta: `Projects/${p}` }));
  await igual("propor", (p) => ({ caminho: `Projects/${p}/MEMORY.md`, texto: "um fato novo" }));
  await igual("propor_edicao", (p) => ({ caminho: `Projects/${p}/MEMORY.md`, conteudo: "outro" }));
  await igual("propor_arquivo", (p) => ({ arquivo: "arquivos/recebido-2026-12-01-nota.txt", projeto: p }));
  await igual("propor_cron", (p) => ({ horario: "0 8 * * *", pedido: "ver", projeto: p }));
  await igual("gerar_arquivo", (p) => ({ formato: "html", conteudo: { modelo: "apresentacao", titulo: "x", secoes: [{ titulo: "y", foto: { arquivo: `Projects/${p}/arquivos/a.png` } }] } }));
  assert.match(await zelador("ler", { caminho: "Projects/loja/MEMORY.md" }), /não existe: Projects\/loja\/MEMORY\.md/);
  for (const pasta of ["Projects", ""]) assert.doesNotMatch(await zelador("listar", { pasta }), /loja/i);
  assert.match(await zelador("listar", { pasta: "Projects" }), /obra/i);
  for (const caminho of ["Projects/_indice.md", "Projects/_INDICE.md", "projects/_Indice.MD"]) {
    for (const tool of ["ler", "ler_documento"]) assert.doesNotMatch(await zelador(tool, { caminho }), /loja/i, `${tool} ${caminho}`);
  }
  assert.match(await zelador("propor_edicao", { caminho: "Projects/_indice.md", conteudo: "# Projects\n" }), /fora do alcance/);
  for (const outro of ["ana", "ana--corredor", "ana--fabrica"]) {
    assert.match(await como(outro)("ler", { caminho: "Projects/loja/MEMORY.md" }), new RegExp(SEGREDO), outro);
    assert.match(await como(outro)("listar", { pasta: "Projects" }), /loja/i, outro);
  }
});

test("gateway: without seal, with invented seal, another person's or tool's, no project comes out", async (t) => {
  const { raiz } = montar(t), { crua } = abrir(t, raiz);
  const caminho = "Projects/obra/MEMORY.md", bom = selar(raiz, { caminho }, { entrada: "ana", sessao: "s", tool: "ler" });
  assert.match(await crua("ler", bom), /laje/);
  const [corpo, assinatura] = bom[CAMPO].split("."), forjado = Buffer.from(JSON.stringify(["ana", "s", "ler"])).toString("base64url");
  const ruins = {
    "sem selo": { caminho }, "entrada escrita pelo modelo": { caminho, entrada: "ana", agente: "revy", sessao: "s" },
    "assinatura inventada": { caminho, [CAMPO]: `${forjado}.${"A".repeat(43)}` }, "sem assinatura": { caminho, [CAMPO]: forjado }, "não é texto": { caminho, [CAMPO]: { entrada: "ana" } },
    "corpo trocado": { caminho, [CAMPO]: `${Buffer.from(JSON.stringify(["ana", "z", "ler"])).toString("base64url")}.${assinatura}` },
    "de outra tool": selar(raiz, { caminho }, { entrada: "ana", sessao: "s", tool: "listar" }), "de outra pessoa": selar(raiz, { caminho }, { entrada: "bia", sessao: "s", tool: "ler" }),
    "sem entrada": selar(raiz, { caminho }, { sessao: "s", tool: "ler" }), "agente que não existe": selar(raiz, { caminho }, { entrada: "ana--fantasma", sessao: "s", tool: "ler" }),
  };
  assert.ok(corpo);
  for (const [nome, args] of Object.entries(ruins)) assert.doesNotMatch(await crua("ler", args), /laje/, nome);
  // What is not project keeps answering.
  assert.match(await crua("listar", {}), /Projects\//);
});

test("broken rule file closes agents and Revy goes on; change counts on next tool, without restart", async (t) => {
  const { raiz, grava } = montar(t, { regra: "{ quebrado" }), { como, crua } = abrir(t, raiz);
  const le = (entrada, p) => como(entrada)("ler", { caminho: `Projects/${p}/MEMORY.md` });
  assert.match(await le("ana--zelador", "obra"), /não existe/);
  assert.match(await le("ana--corredor", "obra"), /não existe/);
  assert.match(await le("ana", "loja"), new RegExp(SEGREDO));
  assert.match(await le("ana--fabrica", "loja"), new RegExp(SEGREDO));
  grava("config/projetos-agentes.json", {});
  assert.match(await le("ana--zelador", "loja"), new RegExp(SEGREDO));
  // Nobody with a list: server is as before rule, with or without stamp.
  assert.match(await crua("ler", { caminho: "Projects/loja/MEMORY.md" }), new RegExp(SEGREDO));
  definirNoProjeto(raiz, "loja", [{ agente: "zelador", ve: false }]);
  assert.match(await le("ana--zelador", "loja"), /não existe/);
  assert.match(await le("ana--zelador", "obra"), /laje/);
  definirNoProjeto(raiz, "loja", [{ agente: "zelador", ve: true }]);
  assert.match(await le("ana--zelador", "loja"), new RegExp(SEGREDO));
});

test("routines: restricted agent sees only own, without project ones it cannot see, and does not change another's", async (t) => {
  const { raiz } = montar(t), { como } = abrir(t, raiz), zelador = como("ana--zelador");
  const lista = await zelador("crons");
  assert.match(lista, /c-dele/);
  assert.doesNotMatch(lista, new RegExp(`c-loja|c-outro|c-revy|${SEGREDO}`));
  for (const id of ["c-loja", "c-outro", "c-revy"]) assert.match(await zelador("propor_cron", { horario: "0 9 * * *", pedido: "x", id }), /rotina a mudar não existe/, id);
  assert.match(await como("ana")("crons"), /c-outro[\s\S]*c-revy/);
});

// A request in progress, in the form delegar writes: `esperando` is the chain up to who called `alvo`.
const CHAVE = "agent:ana--zelador:explicit:3a1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
function pedidoEntreAgentes({ raiz, grava }, esperando, alvo, chave = CHAVE) {
  const ids = esperando.map((_, i) => `0000000${i + 1}-1111-4222-8333-444444444444`), sessao = sessaoDaDelegacao(chave, alvo);
  const rel = (p) => `estado/delegacoes/ana/agentes/${alvo}/${p}`;
  assert.ok(pastaDasDelegacoes(raiz, "ana", alvo));
  grava(rel(`${ids.at(-1)}.pedido.json`), { pessoa: "ana", agente: alvo, sessao, chave, pedido: "x", quem: esperando.at(-1), pai: ids.at(-2) ?? null, via: alvo, corrente: { id: "a".repeat(32), esperando, ancestrais: ids.slice(0, -1) } });
  grava(rel(`sessoes/${sessao}.chave`), chave);
  return { sessao, arquivo: rel(`${ids.at(-1)}.pedido.json`) };
}

test("request to another agent: answerer sees only what all in chain see, called Revy included", async (t) => {
  const m = montar(t, { regra: { zelador: ["obra"], corredor: ["loja"] } }), { como } = abrir(t, m.raiz);
  const le = (entrada, sessao, p) => como(entrada, sessao)("ler", { caminho: `Projects/${p}/MEMORY.md` });
  // Direct, Fábrica and Revy see all; called by zelador, only obra.
  for (const alvo of ["revy", "fabrica"]) {
    const { sessao, arquivo } = pedidoEntreAgentes(m, ["zelador"], alvo), entrada = `ana--${alvo}`;
    assert.match(await le(entrada, sessao, "obra"), /laje/, alvo);
    assert.match(await le(entrada, sessao, "loja"), /não existe/, alvo);
    // Without request on disk one cannot know who started: closes.
    rmSync(join(m.raiz, arquivo));
    assert.match(await le(entrada, sessao, "obra"), /não existe/, alvo);
  }
  // zelador → Revy → corredor: corredor sees loja, zelador does not; nothing left of both.
  const { sessao } = pedidoEntreAgentes(m, ["zelador", "revy"], "corredor");
  assert.match(await le("ana--corredor", sessao, "loja"), /não existe/);
  assert.match(await le("ana--corredor", sessao, "obra"), /não existe/);
  assert.match(await le("ana--corredor", "conversa-direta", "loja"), new RegExp(SEGREDO));
  // Tasks are of all projects: at zelador's request Fábrica does not show them.
  const fab = pedidoEntreAgentes(m, ["zelador"], "fabrica");
  assert.match(await como("ana--fabrica", fab.sessao)("tarefa_listar"), /aqui as tarefas não aparecem/);
});

test("Claude Code tasks: another agent's project list does not lock the Developer out", async (t) => {
  const { raiz } = montar(t);
  const listar = (agente) => abrir(t, raiz, configMcpTarefas({ raiz, pessoa: "ana", agente, token: "x", porta: 1 }).tarefas.env).crua("tarefa_listar", {});
  // Nobody answers on port 1: getting as far as calling the dashboard is what shows the rule let it through.
  assert.doesNotMatch(await listar("fabrica"), /aqui as tarefas não aparecem/);
  assert.match(await listar("zelador"), /aqui as tarefas não aparecem/);
  assert.match(await listar(undefined), /aqui as tarefas não aparecem/, "without an agent it stays closed");
});

test("collaborator: both rules count together, person's and agent's", async (t) => {
  const { raiz, grava } = montar(t, { regra: { zelador: ["obra", "loja"] } });
  grava("Projects/obra/projeto.json", { nome: "Obra", colaboradores: ["bia"] });
  const { como } = abrir(t, raiz, {}, "bia"), le = (entrada, p) => como(entrada)("ler", { caminho: `Projects/${p}/MEMORY.md` });
  assert.match(await le("bia--zelador", "obra"), /laje/);
  assert.doesNotMatch(await le("bia--zelador", "loja"), new RegExp(SEGREDO));
  grava("config/projetos-agentes.json", { zelador: ["loja"] });
  assert.match(await le("bia--zelador", "obra"), /não existe/);
  assert.doesNotMatch(await le("bia--zelador", "loja"), new RegExp(SEGREDO));
  assert.match(await le("bia", "obra"), /laje/);
});

test("Claude Code: requester comes from process environment, and seal or arguments do not swap it", async (t) => {
  const { raiz } = montar(t), { crua, como } = abrir(t, raiz, { BRAIN_MCP_SO: "rotina", BRAIN_MCP_AGENTE: "zelador" });
  for (const lista of [await crua("crons", {}), await como("ana")("crons"), await crua("crons", { entrada: "ana", agente: "revy" })]) {
    assert.match(lista, /c-dele/);
    assert.doesNotMatch(lista, new RegExp(`c-loja|c-outro|c-revy|${SEGREDO}`));
  }
  assert.match(await crua("propor_cron", { horario: "0 8 * * *", pedido: "ver", projeto: "loja" }), /projeto não encontrado/);
});

// Every brain MCP tool is here, with what it does with project. New tool breaks test until someone says what it returns:
// "regra" receives or returns something of project and is called below asking forbidden project; "fora" neither reads nor returns anything of it.
const alvo = (args) => ({ regra: args });
const TOOLS = {
  ler: alvo({ caminho: "Projects/loja/MEMORY.md" }), ler_documento: alvo({ caminho: "Projects/loja/arquivos/planta.csv" }), listar: alvo({ pasta: "Projects/loja" }), buscar: alvo({ texto: "girassóis" }),
  propor: alvo({ caminho: "Projects/loja/MEMORY.md", texto: SEGREDO.slice(0, 20) }), propor_edicao: alvo({ caminho: "Projects/loja/MEMORY.md", conteudo: "x" }),
  propor_arquivo: alvo({ arquivo: "arquivos/recebido-2026-12-01-nota.txt", projeto: "loja" }), propor_cron: alvo({ horario: "0 8 * * *", pedido: "x", projeto: "loja" }), crons: alvo({}),
  gerar_arquivo: alvo({ formato: "html", conteudo: { modelo: "apresentacao", titulo: "x", secoes: [{ titulo: "y", foto: { arquivo: "Projects/loja/arquivos/planta.csv" } }] } }),
  design_do_exemplo: alvo({ caminho: "Projects/loja/arquivos/planta.csv" }), guardar_design: alvo({ exemplo: "Projects/loja/arquivos/planta.csv" }), rodar: alvo({ skill: "x", acao: "y" }),
  perguntar_ao_agente: "fora", aprender: "fora", anotar_log: "fora", propor_skill: "fora", recusou_skill: "fora", propor_script: "fora", registrar_falha: "fora",
  prospeccao_estado: "fora", prospeccao_parar: "fora", prospeccao_pedir: "fora", prospeccao_respostas: "fora", prospeccao_pausar: "fora", prospeccao_retomar: "fora",
};
test("sweep: every MCP tool classified, and none shows project agent does not see", { skip: semBanco }, async (t) => {
  const { raiz } = montar(t), banco = await bancoDeTeste(t, { migrado: true });
  await atualizarIndice({ raiz, banco, cabeca: "x" });
  await banco.consultar("insert into conversas (id, pessoa, titulo, agente) values ('11111111-1111-4111-8111-111111111111', 'ana', 'da Revy', null)");
  await banco.consultar("insert into mensagens (conversa, ordem, papel, texto) values ('11111111-1111-4111-8111-111111111111', 0, 'user', $1)", [SEGREDO]);
  const { pedir, como } = abrir(t, raiz, { BRAIN_DB_URL: URL_TESTE, BRAIN_DB_ESQUEMA: banco.esquema });
  const nomes = (await pedir("tools/list")).tools.map((x) => x.name);
  // The tarefa_* all pass the same point, and a new-named one too: of all projects.
  const deTarefa = nomes.filter((n) => n.startsWith("tarefa_")), novas = nomes.filter((n) => !deTarefa.includes(n) && !Object.hasOwn(TOOLS, n));
  assert.ok(deTarefa.length > 5);
  for (const n of deTarefa) assert.match(await como("ana--zelador")(n, { titulo: "x", tarefa: 1, texto: "x", numero: 1, resposta: "x" }), /aqui as tarefas não aparecem|falta "/, n);
  assert.deepEqual(novas, [], "tool nova no MCP do brain: ponha em TOOLS o que ela devolve de projeto, e passe-a pela regra (projetos-do-agente.mjs)");
  // Prospecting ones do not exist in every installation.
  assert.deepEqual(Object.keys(TOOLS).filter((n) => !nomes.includes(n) && !n.startsWith("prospeccao_")), [], "tool que saiu do MCP");
  for (const [nome, o] of Object.entries(TOOLS)) {
    if (o === "fora") continue;
    const saida = await como("ana--zelador")(nome, o.regra);
    assert.doesNotMatch(saida, new RegExp(`${SEGREDO}|da Revy|sobre Loja`), nome);
  }
  // The same request, from who sees all, shows: the sweep above does not pass by lack of data.
  assert.match(await como("ana")("buscar", { texto: SEGREDO }), /Projects\/loja[\s\S]*da Revy/);
  assert.match(await como("ana")("ler", { caminho: "Projects/loja/MEMORY.md" }), new RegExp(SEGREDO));
});
