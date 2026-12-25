import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, copyFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { lerModelos, modeloPorId, cronDoModelo } from "./modelos-de-agente.mjs";
import { validarAgente, CONTAS_ESPECIAIS } from "./agentes.mjs";
import { ehEscritaComposio, ehLeituraComposio } from "../aprovacao/aprovacao.mjs";
import { CATALOGO } from "../conexoes/composio.mjs";
import { nomeDoTipo, PRIMEIROS } from "../../site/publico/agente-form.mjs";

test("lerModelos returns engine models, and each passes validarAgente", () => {
  const m = lerModelos();
  assert.deepEqual(m.map((x) => x.id).sort(), ["anuncios", "apresentacoes", "atendimento", "cardapio", "contas-do-mes", "contratos", "instagram", "lembretes", "nutricionista", "pesquisador", "planilhas", "professor", "propostas", "reunioes", "secretaria", "tarefas", "vagas", "viagens"]);
  for (const x of m) assert.doesNotThrow(() => validarAgente({ nome: x.nome, personagem: x.personagem, faz: x.faz, instrucoes: x.instrucoes, contas: x.contas }));
  const s = modeloPorId("secretaria");
  assert.deepEqual(s.contas, ["gmail", "googlecalendar"]);
  assert.deepEqual(s.rotina, { quando: "seg-sex 08:00", pedido: "Resumo da manhã" });
  assert.equal(modeloPorId("lembretes").rotina, undefined);
  assert.deepEqual(modeloPorId("lembretes").contas, []);
});

test("every account type of a model exists in Connections catalog and has person name", () => {
  for (const m of lerModelos()) for (const tipo of [...m.contas, ...(m.algumaDas ?? [])]) {
    assert.ok(CATALOGO.includes(tipo) || CONTAS_ESPECIAIS.includes(tipo), `${m.id}: ${tipo} fora do catálogo`);
    assert.notEqual(nomeDoTipo(tipo), tipo, `${m.id}: ${tipo} sem nome`);
  }
});

test("Instagram and Meta Ads: seeing numbers is reading; publishing, replying and touching ads asks yes", () => {
  for (const [toolkit, slugs] of Object.entries({
    instagram: ["INSTAGRAM_GET_USER_INSIGHTS", "INSTAGRAM_GET_IG_MEDIA_INSIGHTS", "INSTAGRAM_GET_IG_MEDIA_COMMENTS"],
    metaads: ["METAADS_GET_INSIGHTS", "METAADS_LIST_CAMPAIGNS", "METAADS_GET_AD_ACCOUNTS"],
  })) for (const s of slugs) assert.ok(ehLeituraComposio(s, toolkit), s);
  for (const [toolkit, slugs] of Object.entries({
    instagram: ["INSTAGRAM_POST_IG_USER_MEDIA", "INSTAGRAM_POST_IG_USER_MEDIA_PUBLISH", "INSTAGRAM_POST_IG_COMMENT_REPLIES", "INSTAGRAM_SEND_TEXT_MESSAGE", "INSTAGRAM_DELETE_COMMENT"],
    metaads: ["METAADS_CREATE_CAMPAIGN", "METAADS_CREATE_AD", "METAADS_UPDATE_CAMPAIGN", "METAADS_PAUSE_CAMPAIGN", "METAADS_DELETE_CAMPAIGN"],
  })) for (const s of slugs) { assert.ok(!ehLeituraComposio(s, toolkit), s); assert.ok(ehEscritaComposio(s, toolkit), s); }
});

test("Sheet, board, calendar, file and ad: reading is reading; creating and changing asks yes", () => {
  for (const [toolkit, slugs] of Object.entries({
    excel: ["EXCEL_GET_WORKSHEET", "EXCEL_LIST_WORKSHEETS"], googlesheets: ["GOOGLESHEETS_BATCH_GET"], notion: ["NOTION_FETCH_DATABASE"],
    trello: ["TRELLO_GET_BOARDS_CARDS_BY_ID_BOARD"], asana: ["ASANA_GET_A_TASK"], clickup: ["CLICKUP_GET_TASKS"], googleads: ["GOOGLEADS_GET_CAMPAIGN_BY_ID"],
  })) for (const s of slugs) assert.ok(ehLeituraComposio(s, toolkit), s);
  for (const [toolkit, slugs] of Object.entries({
    excel: ["EXCEL_UPDATE_RANGE", "EXCEL_ADD_TABLE_ROW"], googlesheets: ["GOOGLESHEETS_BATCH_UPDATE"], notion: ["NOTION_INSERT_ROW_DATABASE", "NOTION_UPDATE_ROW_DATABASE"],
    trello: ["TRELLO_ADD_CARDS"], asana: ["ASANA_CREATE_A_TASK"], clickup: ["CLICKUP_CREATE_TASK", "CLICKUP_UPDATE_TASK"],
    googlecalendar: ["GOOGLECALENDAR_CREATE_EVENT", "GOOGLECALENDAR_DELETE_EVENT"], googledrive: ["GOOGLEDRIVE_EDIT_FILE"], googleads: ["GOOGLEADS_CREATE_CUSTOMER_LIST"],
  })) for (const s of slugs) assert.ok(ehEscritaComposio(s, toolkit), s);
});

test("every model has place in screen order, and no name repeats in list", () => {
  assert.deepEqual(lerModelos().map((m) => m.id).filter((id) => !PRIMEIROS.includes(id)), []);
  for (const idioma of ["pt", "en"]) { const nomes = lerModelos(undefined, idioma).map((m) => m.nome); assert.equal(new Set(nomes).size, nomes.length, idioma); }
});

test("models do not use dashes", () => {
  for (const idioma of ["pt", "en"]) for (const m of lerModelos(undefined, idioma)) assert.doesNotMatch(JSON.stringify(m), /[\u2013\u2014]/, `${idioma}: ${m.id}`);
});

test("money, contract, food, travel and resume say what they do not do", () => {
  for (const [id, limite] of Object.entries({ "contas-do-mes": /não paga nem transfere[^]*investimento/, contratos: /não é advogado/, cardapio: /não conta calorias[^]*doença/, viagens: /não reserva, não compra e não paga/, vagas: /Nunca invente/ }))
    assert.match(modeloPorId(id).instrucoes, limite, id);
});

test("model texts do not cite owner", () => {
  assert.doesNotMatch(JSON.stringify(lerModelos()), /gustavo|gustavo|Acme|acme|@/i);
});

test("invalid JSON or model failing validarAgente is ignored with warning", (t) => {
  const pasta = mkdtempSync(join(tmpdir(), "modelos-"));
  const origem = fileURLToPath(new URL("./modelos-de-agente/", import.meta.url));
  copyFileSync(join(origem, "lembretes.json"), join(pasta, "lembretes.json"));
  writeFileSync(join(pasta, "quebrado.json"), "{");
  writeFileSync(join(pasta, "ruim.json"), JSON.stringify({ id: "ruim", nome: "", personagem: "ideias", faz: "", instrucoes: "", contas: [] }));
  const avisos = []; t.mock.method(console, "warn", (a) => avisos.push(a));
  assert.deepEqual(lerModelos(pasta).map((x) => x.id), ["lembretes"]);
  assert.equal(avisos.length, 2);
  assert.ok(readdirSync(pasta).length === 3);
});

test("cronDoModelo converts time in words to cron", () => {
  assert.equal(cronDoModelo("seg-sex 08:00"), "0 8 * * 1-5");
  assert.equal(cronDoModelo("todo-dia 7:30"), "30 7 * * *");
  assert.equal(cronDoModelo("sex 17:00"), "0 17 * * 5");
  assert.throws(() => cronDoModelo("de manhã"));
  assert.throws(() => cronDoModelo("xxx-sex 08:00"));
});

test("Apresentações: no account and no routine, and non-Revy agent has tool and skill", async () => {
  const m = modeloPorId("apresentacoes");
  assert.equal(m.nome, "Apresentações");
  assert.equal(m.personagem, "carreira");
  assert.deepEqual(m.contas, []);
  assert.equal(m.aprende, true);
  assert.equal(m.rotina, undefined);
  const { montarConfig } = await import("./config.mjs");
  const agente = { nome: m.nome, personagem: m.personagem, faz: m.faz, instrucoes: m.instrucoes, modelo: "openclaw", contas: m.contas };
  const config = montarConfig({ ana: { dono: true } }, {}, undefined, {}, Date.now(), false, {}, [], { pessoas: true }, false, true, { revy: { nome: "Revy", personagem: "revy", faz: "", instrucoes: "", modelo: "openclaw", contas: "todas" }, apresentacoes: agente, __donas: {} });
  const entrada = config.agents.entries["ana--apresentacoes"];
  assert.ok(entrada.tools.allow.includes("brain_ana__*"), "as tools do brain (gerar_arquivo, guardar_design, design_do_exemplo) entram pelo curinga da própria pessoa");
  assert.ok(!entrada.tools.deny.includes("brain_ana__*"));
  assert.ok(!entrada.tools.deny.some((t) => /guardar_design|design_do_exemplo|gerar_arquivo/.test(t)));
  assert.equal(entrada.tools.fs.workspaceOnly, true);
  // the skill comes from the engine by the same `ler` any agent uses
  const { ler } = await import("../empresa/brain.mjs");
  const raiz = mkdtempSync(join(tmpdir(), "skill-"));
  assert.match(ler(raiz, "ana", "Skills/gerar-arquivo/apresentacao.md"), /^# apresentacao/);
  assert.match(ler(raiz, "ana", "Skills/gerar-arquivo/SKILL.md"), /apresentacao\.md/);
});

test("algumaDas: passes on when valid; empty, repeated or repeating `contas` takes down model", (t) => {
  const pasta = mkdtempSync(join(tmpdir(), "modelos-"));
  const base = { nome: "Tarefas", personagem: "ideias", faz: "Cuida das tarefas", instrucoes: "Anote.", contas: ["gmail"] };
  const grava = (id, extra) => writeFileSync(join(pasta, `${id}.json`), JSON.stringify({ id, ...base, ...extra }));
  grava("bom", { algumaDas: ["excel", "googlesheets", "notion", "trello", "timesheet"] }); grava("sem", {});
  grava("vazio", { algumaDas: [] }); grava("repete", { algumaDas: ["excel", "excel"] }); grava("dobra", { algumaDas: ["gmail"] }); grava("feio", { algumaDas: ["Excel!"] });
  const avisos = []; t.mock.method(console, "warn", (a) => avisos.push(a));
  const m = lerModelos(pasta);
  assert.deepEqual(m.map((x) => x.id), ["bom", "sem"]);
  assert.deepEqual(m[0].algumaDas, ["excel", "googlesheets", "notion", "trello", "timesheet"]);
  assert.equal("algumaDas" in m[1], false);
  assert.equal(avisos.length, 4);
});

test("every model has English, with same id, accounts and time; language without file comes in Portuguese", () => {
  const pt = lerModelos(), en = lerModelos(undefined, "en");
  const fixo = ({ id, personagem, contas, algumaDas, rotina }) => ({ id, personagem, contas, algumaDas, quando: rotina?.quando });
  assert.deepEqual(en.map(fixo), pt.map(fixo));
  for (const [i, m] of en.entries()) {
    for (const campo of ["faz", "instrucoes"]) assert.notEqual(m[campo], pt[i][campo], m.id);
    if (m.rotina) assert.notEqual(m.rotina.pedido, pt[i].rotina.pedido, m.id);
    assert.doesNotMatch(JSON.stringify([m.nome, m.faz, m.instrucoes, m.rotina?.pedido]), /[ãõçáéíóú]|\bnão\b/i, m.id);
  }
  assert.deepEqual(lerModelos(undefined, "xx"), pt);
  assert.equal(modeloPorId("secretaria", undefined, "en").rotina.pedido, "Morning summary");
});
