import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ESTEIRA_PADRAO } from "../pipeline/config.mjs";
import { PROSPECCAO_PADRAO } from "../prospecting/config.mjs";
import { validar as validarConversa } from "../company/conversations.mjs";
import { agenteDaEntrada, apagarAgente, botDoAgente, contaDoBot, criarAgente, definirAprende, definirBot, definirNumeroDoAgente, definirCor, reivindicarApresentacao, devolverApresentacao, concluirApresentacao, variavelDoBot, idDaEntrada, idValido, lerAgentes, pessoaDaEntrada, salvarAgente, slugDoNome, tipoDoAgente, validarAgente } from "./agents.mjs";

const ok = { nome: "Carreira", personagem: "carreira", faz: "cuida da carreira", instrucoes: "seja direto", contas: [] };
const tmp = () => mkdtempSync(join(tmpdir(), "agentes-"));
const escrever = (r, rel, texto) => { const a = join(r, rel); mkdirSync(dirname(a), { recursive: true }); writeFileSync(a, texto); };

test("without file, only Revy", () => { const r = tmp(); assert.deepEqual(Object.keys(lerAgentes(r)), ["revy"]); assert.equal(lerAgentes(r).revy.contas, "todas"); });
test("unreadable file throws with path", () => { const r = tmp(); escrever(r, "config/agentes.json", "{"); assert.throws(() => lerAgentes(r), /config\/agentes\.json/); });
test("file with wrong shape also throws", () => { const r = tmp(); escrever(r, "config/agentes.json", "[]"); assert.throws(() => lerAgentes(r), /config\/agentes\.json/); });
test("criar derives id from name, without accent, and does not repeat", () => {
  const r = tmp(); const d = { nome: "Finanças", personagem: "financas", faz: "x", instrucoes: "y", contas: [] };
  assert.equal(criarAgente(r, d).id, "financas"); assert.equal(criarAgente(r, d).id, "financas-2"); assert.equal(criarAgente(r, d).id, "financas-3"); });
test("id that once belonged to someone does not return: deleted agent, old conversation and leftover folder", () => {
  const r = tmp(), novo = (nome, usados) => criarAgente(r, { ...ok, nome }, Date.now(), usados).id;
  assert.equal(novo("Divulgação"), "divulgacao"); apagarAgente(r, "divulgacao");
  assert.equal(novo("Divulgação"), "divulgacao-2"); apagarAgente(r, "divulgacao-2");
  assert.equal(novo("Divulgação"), "divulgacao-3");
  assert.equal(novo("Loja", ["loja", "loja-2"]), "loja-3");
  mkdirSync(join(r, "privado", "ana", "agentes", "viagem"), { recursive: true });
  assert.equal(novo("Viagem"), "viagem-2");
  assert.equal(novo("Livre", ["loja"]), "livre"); });
test("deleted one returning to registry returns with its id", () => {
  const r = tmp(), { id } = criarAgente(r, ok), ficha = lerAgentes(r)[id]; apagarAgente(r, id);
  const cru = JSON.parse(readFileSync(join(r, "config/agentes.json"), "utf8"));
  escrever(r, "config/agentes.json", JSON.stringify({ ...cru, agentes: { [id]: ficha } }));
  assert.equal(salvarAgente(r, id, { ...ok, nome: "De volta" }).id, id);
  assert.equal(lerAgentes(r)[id].nome, "De volta"); });
test("criar returns relative file and writes", () => {
  const r = tmp(); const res = criarAgente(r, ok, 123);
  assert.equal(res.arquivo, "config/agentes.json"); assert.equal(res.agente.criadoEm, new Date(123).toISOString());
  assert.equal(JSON.parse(readFileSync(join(r, "config/agentes.json"), "utf8")).agentes.carreira.nome, "Carreira"); });
test("refuses unknown character or account", () => {
  for (const ruim of [{ personagem: "pikachu" }, { contas: ["../x"] }, { contas: "todas" }, { nome: "" }, { nome: "x".repeat(41) }, { faz: "x".repeat(161) }, { instrucoes: "x".repeat(4001) }])
    assert.throws(() => validarAgente({ ...ok, ...ruim }), (e) => e.status === 400); });
test("accepts special accounts and Composio account ids", () => {
  assert.deepEqual(validarAgente({ ...ok, contas: ["navegador", "ca_abc-123"] }).contas, ["navegador", "ca_abc-123"]); });
test("retired github account is ignored on validation, without error", () => {
  assert.deepEqual(validarAgente({ ...ok, contas: ["github", "navegador"] }).contas, ["navegador"]); });
test("slugDoNome: accent, symbols, empty, repetition and start", () => {
  assert.equal(slugDoNome("  Ação & Reação!! ", []), "acao-reacao");
  assert.equal(slugDoNome("!!!", []), "agente");
  assert.equal(slugDoNome("revy", ["revy"]), "revy-2");
  assert.equal(slugDoNome("2024 plano", []), "agente-2024-plano");
  assert.ok(!slugDoNome("a -- b", []).includes("--")); });
test("slugDoNome: id fits conversation database, with number prefix and repetition suffix", () => {
  const cabe = (agente) => validarConversa({ id: "11111111-2222-4333-8444-555555555555", agente, mensagens: [] }).agente;
  const comNumero = slugDoNome("100 ideias de conteudo para redes socia", []);
  assert.equal(cabe(comNumero), comNumero);
  const cheio = slugDoNome("a".repeat(40), []);
  const repetidos = [cheio];
  for (let n = 0; n < 11; n++) repetidos.push(slugDoNome("a".repeat(40), repetidos));
  assert.equal(new Set(repetidos).size, 12);
  for (const id of repetidos) assert.equal(cabe(id), id);
  assert.ok(idValido(slugDoNome(`1${" b".repeat(20)}`, []))); });
test("Revy cannot be deleted nor change id", () => { const r = tmp(); assert.throws(() => apagarAgente(r, "revy"), (e) => e.status === 400); });
test("editing Revy writes name and instructions, and contas stays 'todas'", () => {
  const r = tmp(); salvarAgente(r, "revy", { ...ok, nome: "Jarvis", contas: ["github"] });
  assert.equal(lerAgentes(r).revy.nome, "Jarvis"); assert.equal(lerAgentes(r).revy.contas, "todas"); });
test("save and delete a common agent", () => {
  const r = tmp(); const { id } = criarAgente(r, ok, 5);
  const s = salvarAgente(r, id, { ...ok, nome: "Outro" });
  assert.equal(s.agente.nome, "Outro"); assert.equal(s.agente.criadoEm, new Date(5).toISOString()); assert.equal(s.arquivo, "config/agentes.json");
  assert.equal(apagarAgente(r, id).arquivo, "config/agentes.json"); assert.deepEqual(Object.keys(lerAgentes(r)), ["revy"]);
  assert.throws(() => apagarAgente(r, id), (e) => e.status === 404);
  assert.throws(() => salvarAgente(r, "nao-existe", ok), (e) => e.status === 404); });
test("round trip", () => {
  assert.equal(idDaEntrada("ana", "revy"), "ana"); assert.equal(idDaEntrada("joao-pedro", "financas"), "joao-pedro--financas");
  assert.equal(pessoaDaEntrada("joao-pedro--financas"), "joao-pedro"); assert.equal(agenteDaEntrada("joao-pedro"), "revy"); });
test("idValido refuses trailing and double hyphen", () => {
  assert.equal(idValido("x-"), false); assert.equal(idValido("x--y"), false); assert.equal(idValido("x-y"), true); });

test("reads file in spec format: revy plus financas, without 'agentes' key", () => {
  const r = tmp();
  escrever(r, "config/agentes.json", JSON.stringify({ agentes: { financas: { nome: "Finanças", personagem: "financas", faz: "x", instrucoes: "y", modelo: "openclaw", contas: ["github"], criadoEm: "2026-12-09T10:00:00.000Z" } } }));
  assert.deepEqual(Object.keys(lerAgentes(r)), ["revy", "financas"]); });
test("criar writes under 'agentes' with ISO criadoEm and preserves other root keys", () => {
  const r = tmp(); escrever(r, "config/agentes.json", JSON.stringify({ versao: 1 }));
  criarAgente(r, { ...ok, nome: "Finanças", personagem: "financas" }, Date.UTC(2026, 11, 9, 10));
  const cru = JSON.parse(readFileSync(join(r, "config/agentes.json"), "utf8"));
  assert.equal(cru.versao, 1); assert.equal(cru.agentes.financas.criadoEm, "2026-12-09T10:00:00.000Z"); assert.equal(cru.financas, undefined); });
test("non-object root or non-object 'agentes' throw with path", () => {
  for (const ruim of ["null", "[]", '{"agentes":[]}', '{"agentes":"x"}']) {
    const r = tmp(); escrever(r, "config/agentes.json", ruim);
    assert.throws(() => lerAgentes(r), /config\/agentes\.json/, ruim); }
  const r = tmp(); escrever(r, "config/agentes.json", "{}"); assert.deepEqual(Object.keys(lerAgentes(r)), ["revy"]); });

test("lerAgentes ignores entries with invalid id or non-object value", () => {
  const r = tmp(); const v = { ...ok, criadoEm: "2026-12-09T10:00:00.000Z" };
  escrever(r, "config/agentes.json", JSON.stringify({ agentes: { ok: v, "a*b": v, x: "texto", x__y: v, "a--b": v } }));
  assert.deepEqual(Object.keys(lerAgentes(r)), ["revy", "ok"]);
  criarAgente(r, ok); // a escrita preserva as entradas cruas
  assert.ok("a*b" in JSON.parse(readFileSync(join(r, "config/agentes.json"), "utf8")).agentes); });

test("accepts 100-character Composio account id (same limit as owners registry)", () => {
  const id = "ca_" + "a".repeat(97);
  assert.equal(id.length, 100);
  assert.deepEqual(validarAgente({ ...ok, contas: [id] }).contas, [id]);
});
test("accepts timesheet special account", () => { assert.deepEqual(validarAgente({ ...ok, contas: ["timesheet"] }).contas, ["timesheet"]); });

test("esteira: agent block is validated and stored, without depending on model; {} stores default; old repos vanishes", () => {
  const r = tmp(); const claude = { ...ok, nome: "Dev", modelo: "claude" };
  const { id } = criarAgente(r, { ...claude, esteira: { repos: [{ repo: "a/b", projeto: "p" }] } });
  assert.deepEqual(lerAgentes(r)[id].esteira, { ...ESTEIRA_PADRAO, chat: true });
  assert.equal("repos" in JSON.parse(readFileSync(join(r, "config/agentes.json"), "utf8")).agentes[id].esteira, false);
  const outro = criarAgente(r, { ...claude, esteira: {} });
  assert.deepEqual(lerAgentes(r)[outro.id].esteira, { ...ESTEIRA_PADRAO, chat: true });
  assert.throws(() => validarAgente({ ...claude, esteira: { freios: { voltas: 0 } } }), (e) => e.status === 400);
});
test("esteira: saving without brakes (dashboard does not edit them) keeps stored ones, and without stored default counts", () => {
  const r = tmp(); const dev = { ...ok, nome: "Dev" };
  const { id } = criarAgente(r, { ...dev, esteira: { freios: { voltas: 7, mesmaFalha: 9 } } });
  salvarAgente(r, id, { ...dev, esteira: { etapas: { qa: false }, repos: [] } });
  const e = lerAgentes(r)[id].esteira;
  assert.equal(e.freios.voltas, 7); assert.equal(e.freios.mesmaFalha, 9); assert.equal(e.etapas.qa, false);
  // Brakes sent explicitly still count.
  salvarAgente(r, id, { ...dev, esteira: { freios: { voltas: 4 } } });
  assert.equal(lerAgentes(r)[id].esteira.freios.voltas, 4);
  const { id: outro } = criarAgente(r, { ...dev, nome: "Outro", esteira: {} });
  salvarAgente(r, outro, { ...dev, nome: "Outro", esteira: { repos: [] } });
  assert.deepEqual(lerAgentes(r)[outro].esteira.freios, ESTEIRA_PADRAO.freios);
});
test("esteira: the old processos 3 leaves the file on the next save; a cap written by hand stays", () => {
  const r = tmp(), dev = { ...ok, nome: "Dev" }, { id } = criarAgente(r, { ...dev, esteira: {} });
  const arquivo = join(r, "config", "agentes.json"), gravado = () => JSON.parse(readFileSync(arquivo, "utf8")).agentes[id].esteira.freios;
  for (const [processos, fica] of [[3, undefined], [1, 1], [2, 2], [4, 4], [10, 10]]) {
    const dados = JSON.parse(readFileSync(arquivo, "utf8"));
    dados.agentes[id].esteira.freios.processos = processos;
    writeFileSync(arquivo, JSON.stringify(dados));
    assert.equal(lerAgentes(r)[id].esteira.freios.processos, fica);
    salvarAgente(r, id, { ...dev, esteira: { etapas: { qa: false } } });
    assert.equal(gravado().processos, fica);
  }
});
test("esteira: new Developer is born with task chat; chat: false leaves it without, and common agent gets no pipeline", () => {
  const r = tmp(), dev = { ...ok, nome: "Dev Novo" };
  assert.equal(criarAgente(r, { ...dev, esteira: {} }).agente.esteira.chat, true);
  assert.equal(criarAgente(r, { ...dev, esteira: { chat: false } }).agente.esteira.chat, false);
  assert.equal(criarAgente(r, dev).agente.esteira, undefined);
});

test("esteira: chat on in file stays when screen saves without mentioning it, and chat: false turns it off", () => {
  const r = tmp(); const dev = { ...ok, nome: "Dev" };
  const { id } = criarAgente(r, { ...dev, esteira: { chat: true } });
  salvarAgente(r, id, { ...dev, esteira: { etapas: { qa: false } } });
  assert.equal(lerAgentes(r)[id].esteira.chat, true);
  salvarAgente(r, id, { ...dev, esteira: { chat: false } });
  assert.equal(lerAgentes(r)[id].esteira.chat, false);
  salvarAgente(r, id, { ...dev, esteira: { etapas: { qa: false } } });
  salvarAgente(r, id, { ...dev, nome: "Dev2" });
  assert.equal(lerAgentes(r)[id].esteira.chat, false, "no screen turns it back on");
});
test("esteira: a file without the chat key is read without it, and a hand-written off survives an invalid block", () => {
  const r = tmp(); const { id } = criarAgente(r, { ...ok, nome: "Dev", esteira: {} }), f = join(r, "config", "agentes.json");
  const gravar = (esteira) => { const d = JSON.parse(readFileSync(f, "utf8")); d.agentes[id].esteira = esteira; writeFileSync(f, JSON.stringify(d)); return lerAgentes(r)[id].esteira; };
  assert.equal("chat" in gravar({}), false);
  salvarAgente(r, id, { ...ok, nome: "Dev2" });
  assert.equal("chat" in lerAgentes(r)[id].esteira, false, "saving the sheet does not write the key: its older routines go on (rotinaDeAntesDoChat)");
  const lido = gravar({ chat: false, terminal: false, freios: { voltas: 0 } });
  assert.deepEqual([lido.chat, lido.terminal, lido.freios.voltas > 0], [false, false, true]);
});
test("esteira: terminal turned off stays off when a screen saves without mentioning it, and true turns it back on", () => {
  const r = tmp(); const dev = { ...ok, nome: "Dev" };
  const { id } = criarAgente(r, { ...dev, esteira: {} });
  assert.equal("terminal" in lerAgentes(r)[id].esteira, false);
  salvarAgente(r, id, { ...dev, esteira: { chat: true, terminal: false } });
  salvarAgente(r, id, { ...dev, esteira: { etapas: { qa: false } } }); // the steps switch
  salvarAgente(r, id, { ...dev, nome: "Dev2" }); // the rest of the sheet
  definirAprende(r, id, true);
  assert.deepEqual([lerAgentes(r)[id].esteira.chat, lerAgentes(r)[id].esteira.terminal], [true, false]);
  salvarAgente(r, id, { ...dev, esteira: { terminal: true } });
  assert.deepEqual([lerAgentes(r)[id].esteira.chat, "terminal" in lerAgentes(r)[id].esteira], [true, false]);
});
test("esteira: block counts without model and with any old model, and saving without block keeps stored", () => {
  const r = tmp(); const dev = { ...ok, nome: "Dev" };
  assert.equal("modelo" in dev, false);
  const { id } = criarAgente(r, { ...dev, esteira: { freios: { voltas: 7 } } });
  salvarAgente(r, id, { ...dev, nome: "Dev2" });
  assert.equal(lerAgentes(r)[id].esteira.freios.voltas, 7);
  // Old payload, still with model: accepted, field ignored and the pipeline goes on.
  for (const modelo of ["openclaw", "claude", "claude-code", "qualquer"]) {
    salvarAgente(r, id, { ...dev, modelo, nome: "Dev3" });
    assert.equal(lerAgentes(r)[id].esteira.freios.voltas, 7, modelo);
    assert.equal("modelo" in lerAgentes(r)[id], false, modelo);
  }
  assert.equal("repos" in validarAgente({ ...ok, modelo: "openclaw", esteira: {} }).esteira, false);
  assert.equal(validarAgente({ ...ok }).esteira, undefined);
});
test("agent stored with old model keeps loading, with its pipeline", () => {
  const r = tmp();
  escrever(r, "config/agentes.json", JSON.stringify({ agentes: { dev: { nome: "Dev", personagem: "trabalho", faz: "", instrucoes: "", modelo: "openclaw", contas: [], esteira: { freios: { voltas: 7 } }, criadoEm: "2026-12-09T10:00:00.000Z" } } }));
  const a = lerAgentes(r).dev;
  assert.equal(a.esteira.freios.voltas, 7);
  assert.equal(a.modelo, "openclaw");
  assert.equal("modelo" in lerAgentes(r).revy, false);
});

test("stored invalid esteira reads as default and warns; valid one returns equal", (t) => {
  const r = tmp(); const av = []; t.mock.method(console, "warn", (m) => av.push(m));
  const valida = { ...ESTEIRA_PADRAO, freios: { ...ESTEIRA_PADRAO.freios, voltas: 7 } };
  const base = { nome: "Dev", personagem: "carreira", faz: "", instrucoes: "", modelo: "claude", contas: [] };
  escrever(r, "config/agentes.json", JSON.stringify({ agentes: { ruim: { ...base, esteira: { freios: { voltas: 999 }, repos: "lixo" } }, boa: { ...base, esteira: valida } } }));
  const lidos = lerAgentes(r);
  assert.deepEqual(lidos.ruim.esteira, ESTEIRA_PADRAO);
  assert.equal("repos" in lidos.ruim.esteira, false);
  assert.deepEqual(lidos.boa.esteira, valida);
  assert.ok(av.some((m) => m.includes("ruim")));
  salvarAgente(r, "ruim", { ...base, nome: "Dev2" });
  assert.deepEqual(lerAgentes(r).ruim.esteira, ESTEIRA_PADRAO);
});

test("bot: account and variable names come from id", () => {
  assert.equal(variavelDoBot("financas-pessoais"), "TELEGRAM_BOT_TOKEN_FINANCAS_PESSOAIS");
  assert.equal(contaDoBot("financas"), "agente-financas"); });
test("bot: definirBot writes, salvarAgente without telegram keeps, null removes", () => {
  const r = tmp(); const { id } = criarAgente(r, ok, 5);
  assert.equal(definirBot(r, id, { usuario: "financas_k3f9_bot", id: 777 }).arquivo, "config/agentes.json");
  salvarAgente(r, id, { ...ok, nome: "Outro" });
  assert.deepEqual(lerAgentes(r)[id].telegram, { usuario: "financas_k3f9_bot", id: 777 });
  assert.deepEqual(botDoAgente(lerAgentes(r)[id]), { usuario: "financas_k3f9_bot", id: 777 });
  definirBot(r, id, null);
  assert.equal(lerAgentes(r)[id].telegram, undefined); assert.equal(lerAgentes(r)[id].nome, "Outro"); });
test("bot: Revy gives 400, missing agent gives 404, invalid bot gives 400", () => {
  const r = tmp(); const { id } = criarAgente(r, ok, 5);
  assert.throws(() => definirBot(r, "revy", { usuario: "revy_k3f9_bot", id: 1 }), (e) => e.status === 400);
  assert.throws(() => definirBot(r, "nao-existe", null), (e) => e.status === 404);
  assert.throws(() => definirBot(r, id, { usuario: "x", id: 1 }), (e) => e.status === 400); });
test("bot: botDoAgente refuses user or id out of format", () => {
  assert.equal(botDoAgente({ telegram: { usuario: "x", id: -1 } }), null);
  assert.equal(botDoAgente({ telegram: { usuario: "ana_k3f9_bot", id: 1.5 } }), null);
  assert.equal(botDoAgente({}), null);
  assert.deepEqual(botDoAgente({ telegram: { usuario: "ana_k3f9_bot", id: 5 } }), { usuario: "ana_k3f9_bot", id: 5 }); });

test("tipoDoAgente comes from blocks; both together are refused", () => {
  assert.equal(tipoDoAgente({ esteira: {} }), "desenvolvedor");
  assert.equal(tipoDoAgente({ prospeccao: {} }), "prospeccao");
  assert.equal(tipoDoAgente({}), "comum");
  assert.throws(() => validarAgente({ ...ok, esteira: {}, prospeccao: {} }), (e) => e.status === 400 && /dois tipos/.test(e.message));
});
test("saving with block of one type on agent already of other is refused and nothing changes", () => {
  const r = tmp();
  for (const [tem, manda] of [["prospeccao", "esteira"], ["esteira", "prospeccao"]]) {
    const { id } = criarAgente(r, { ...ok, nome: tem, [tem]: {} }), antes = lerAgentes(r)[id];
    assert.throws(() => salvarAgente(r, id, { ...ok, nome: "Outro", [manda]: {} }), (e) => e.status === 400 && /dois tipos/.test(e.message), tem);
    assert.deepEqual(lerAgentes(r)[id], antes);
    salvarAgente(r, id, { ...ok, nome: tem, [tem]: {} });
  }
});
test("prospeccao: block is validated and stored; {} stores default; bad block refuses", () => {
  const r = tmp();
  const { id } = criarAgente(r, { ...ok, prospeccao: { fila: { notaMin: 4.5 } } });
  assert.equal(lerAgentes(r)[id].prospeccao.fila.notaMin, 4.5);
  assert.equal(lerAgentes(r)[id].prospeccao.fila.avaliacoesMin, 15);
  assert.deepEqual(validarAgente({ ...ok, prospeccao: {} }).prospeccao, PROSPECCAO_PADRAO);
  assert.equal(validarAgente(ok).prospeccao, undefined);
  assert.throws(() => validarAgente({ ...ok, prospeccao: { x: 1 } }), (e) => e.status === 400);
});
test("prospeccao: saving without block preserves stored; invalid block in file takes default and does not throw", (t) => {
  const r = tmp();
  const { id } = criarAgente(r, { ...ok, prospeccao: { busca: { profundidade: 7 } } });
  salvarAgente(r, id, { ...ok, nome: "Outro nome" });
  assert.equal(lerAgentes(r)[id].prospeccao.busca.profundidade, 7);
  salvarAgente(r, id, { ...ok, prospeccao: { busca: { profundidade: 9 } } });
  assert.equal(lerAgentes(r)[id].prospeccao.busca.profundidade, 9);
  escrever(r, "config/agentes.json", JSON.stringify({ agentes: { p: { nome: "P", personagem: "prospeccao", faz: "", instrucoes: "", contas: [], prospeccao: { busca: { profundidade: 99 } } } } }));
  const aviso = t.mock.method(console, "warn", () => {});
  assert.deepEqual(lerAgentes(r).p.prospeccao, PROSPECCAO_PADRAO);
  assert.equal(aviso.mock.callCount(), 1);
  salvarAgente(r, "p", { ...ok });
  assert.deepEqual(lerAgentes(r).p.prospeccao, PROSPECCAO_PADRAO);
});

test("semContas: missing becomes [], only valid strings stay, other agent has none", () => {
  const r = tmp();
  assert.deepEqual(lerAgentes(r).revy.semContas, []);
  escrever(r, "config/agentes.json", JSON.stringify({ agentes: { revy: { semContas: ["gmail_meu", "navegador", "../x", 3, null, "gmail_meu"] }, x: { nome: "X", semContas: ["gmail_meu"] } } }));
  assert.deepEqual(lerAgentes(r).revy.semContas, ["gmail_meu", "navegador"]);
  assert.equal(lerAgentes(r).revy.contas, "todas");
});
test("salvarAgente of Revy writes semContas and keeps contas 'todas'; other agent drops semContas", () => {
  const r = tmp();
  const dados = { nome: "Revy", personagem: "revy", faz: "", instrucoes: "", contas: [] };
  salvarAgente(r, "revy", { ...dados, semContas: ["gmail_meu", "timesheet"] });
  assert.deepEqual(lerAgentes(r).revy.semContas, ["gmail_meu", "timesheet"]);
  assert.equal(lerAgentes(r).revy.contas, "todas");
  assert.throws(() => salvarAgente(r, "revy", { ...dados, semContas: ["../x"] }), (e) => e.status === 400);
  const { id } = criarAgente(r, { nome: "Fin", personagem: "financas", faz: "", instrucoes: "", contas: [] });
  salvarAgente(r, id, { nome: "Fin", personagem: "financas", faz: "", instrucoes: "", contas: [], semContas: ["gmail_meu"] });
  assert.equal(lerAgentes(r)[id].semContas, undefined);
  assert.equal(JSON.parse(readFileSync(join(r, "config/agentes.json"), "utf8")).agentes[id].semContas, undefined);
});

test("agent created now still has to introduce itself; Revy and old ones do not", () => {
  const r = tmp();
  escrever(r, "config/agentes.json", JSON.stringify({ agentes: { antigo: { ...ok, nome: "Antigo" } } }));
  const { id, agente } = criarAgente(r, ok);
  assert.equal(agente.faltaSeApresentar, true);
  assert.equal(lerAgentes(r)[id].faltaSeApresentar, true);
  assert.equal(lerAgentes(r).antigo.faltaSeApresentar, undefined);
  assert.equal(lerAgentes(r).revy.faltaSeApresentar, undefined);
});
test("claiming introduction works once; without talk in 10 min works again; concluding removes mark; saving does not lose it", () => {
  const r = tmp(); const { id } = criarAgente(r, ok);
  salvarAgente(r, id, { ...ok, faz: "outra coisa" });
  assert.equal(lerAgentes(r)[id].faltaSeApresentar, true);
  assert.equal(reivindicarApresentacao(r, id, 1000), true);
  assert.equal(reivindicarApresentacao(r, id, 2000), false);
  assert.equal(lerAgentes(r)[id].faltaSeApresentar, true); // only leaves when the speech was written
  salvarAgente(r, id, ok); assert.ok(lerAgentes(r)[id].apresentacaoIniciadaEm);
  assert.equal(reivindicarApresentacao(r, id, 1000 + 10 * 60 * 1000 + 1), true);
  devolverApresentacao(r, id); assert.equal(reivindicarApresentacao(r, id, 5000), true);
  concluirApresentacao(r, id);
  assert.equal(lerAgentes(r)[id].faltaSeApresentar, undefined); assert.equal(lerAgentes(r)[id].apresentacaoIniciadaEm, undefined);
  assert.equal(reivindicarApresentacao(r, id), false);
  assert.equal(reivindicarApresentacao(r, "revy"), false); assert.equal(reivindicarApresentacao(r, "nao-existe"), false);
});

test("role, group and aprende: optional, with limit, one line only; empty and false stay out of record", () => {
  const a = validarAgente({ ...ok, papel: "  Pesquisador ", grupo: "Meu \n trabalho", aprende: true });
  assert.deepEqual([a.papel, a.grupo, a.aprende], ["Pesquisador", "Meu trabalho", true]);
  const vazio = validarAgente({ ...ok, papel: " ", grupo: "", aprende: false });
  for (const campo of ["papel", "grupo", "aprende"]) assert.equal(campo in vazio, false);
  for (const ruim of [{ papel: "x".repeat(21) }, { papel: 3 }, { grupo: "x".repeat(31) }, { aprende: "sim" }]) assert.throws(() => validarAgente({ ...ok, ...ruim }), (e) => e.status === 400);
  // Every type takes the switch (decision of 19 Dec 2026); without it in the request, stays out (off).
  assert.equal(validarAgente({ ...ok, aprende: true, esteira: {} }).aprende, true);
  assert.equal(validarAgente({ ...ok, aprende: true, prospeccao: {} }).aprende, true);
  assert.equal("aprende" in validarAgente({ ...ok, esteira: {} }), false);
});
test("definirAprende touches only the key: rest of record stays; pipeline, wrong id and wrong value are refused", () => {
  const r = tmp(); const { id, agente: antes } = criarAgente(r, { ...ok, papel: "Coach", instrucoes: "Seja breve." });
  assert.deepEqual(definirAprende(r, id, true).agente, { ...antes, aprende: true });
  assert.deepEqual(definirAprende(r, id, false).agente, antes);
  assert.deepEqual(lerAgentes(r)[id], antes);
  assert.throws(() => definirAprende(r, id, "sim"), (e) => e.status === 400);
  assert.throws(() => definirAprende(r, "fantasma", true), (e) => e.status === 404);
  assert.throws(() => definirAprende(r, "../x", true), (e) => e.status === 404);
});
test("Learns on Developer and Prospecting (invented id): existing one stays off; key turns on, saves and off", () => {
  const r = tmp();
  const { id: dev } = criarAgente(r, { ...ok, nome: "Zq Programa 913", esteira: {} });
  const { id: leads } = criarAgente(r, { ...ok, nome: "Zq Leads 77", prospeccao: {} });
  for (const id of [dev, leads]) {
    assert.equal(lerAgentes(r)[id].aprende, undefined, "sem a chave no registro: desligado");
    assert.equal(definirAprende(r, id, true).agente.aprende, true);
    // Saving the sheet without `aprende` (old screen) does not erase; with false, turns off.
    assert.equal(salvarAgente(r, id, { ...ok, faz: "outra coisa" }).agente.aprende, true);
    assert.equal("aprende" in salvarAgente(r, id, { ...ok, aprende: false }).agente, false);
    assert.equal(salvarAgente(r, id, { ...ok, aprende: true }).agente.aprende, true);
  }
  assert.ok(lerAgentes(r)[dev].esteira, "a esteira segue no registro");
  assert.ok(lerAgentes(r)[leads].prospeccao, "a prospecção segue no registro");
});
test("definirCor stores conversation color (#rrggbb, lowercase); null removes; counts for Revy; saving by record does not erase", () => {
  const r = tmp(); const { id, agente: antes } = criarAgente(r, ok);
  assert.deepEqual(definirCor(r, id, "#4F7DF3").agente, { ...antes, cor: "#4f7df3" });
  assert.equal(lerAgentes(r)[id].cor, "#4f7df3");
  assert.equal(salvarAgente(r, id, { ...ok, faz: "outra coisa" }).agente.cor, "#4f7df3", "a ficha não manda a cor e não a apaga");
  assert.deepEqual(definirCor(r, id, null).agente, { ...antes, faz: "outra coisa" });
  assert.equal(definirCor(r, "revy", "#8a8f98").agente.cor, "#8a8f98");
  assert.equal(lerAgentes(r).revy.cor, "#8a8f98");
  assert.equal(lerAgentes(r).revy.contas, "todas");
  for (const ruim of ["azul", "#fff", "#12345g", "url(x)", 3, ""]) assert.throws(() => definirCor(r, id, ruim), (e) => e.status === 400, String(ruim));
  assert.throws(() => definirCor(r, "fantasma", "#4f7df3"), (e) => e.status === 404);
  assert.throws(() => definirCor(r, "../x", "#4f7df3"), (e) => e.status === 404);
});
test("saving without role, group and aprende keeps stored; empty and false remove; Revy has no group", () => {
  const r = tmp(); criarAgente(r, { ...ok, papel: "Coach", grupo: "Pessoal", aprende: true });
  let a = salvarAgente(r, "carreira", ok).agente;
  assert.deepEqual([a.papel, a.grupo, a.aprende], ["Coach", "Pessoal", true]);
  a = salvarAgente(r, "carreira", { ...ok, papel: "", grupo: "", aprende: false }).agente;
  for (const campo of ["papel", "grupo", "aprende"]) assert.equal(campo in a, false);
  const revy = salvarAgente(r, "revy", { ...ok, nome: "Revy", personagem: "revy", papel: "Chefe", grupo: "Pessoal", aprende: true }).agente;
  assert.deepEqual([revy.papel, revy.grupo, revy.aprende], ["Chefe", undefined, true]);
});

test("prospeccao: chosen Claude account must exist in registry (lerContas); model only DeepSeek, Ember or Claude", () => {
  const r = tmp();
  // Without the accounts module, the registry only has the personal one.
  assert.throws(() => criarAgente(r, { ...ok, prospeccao: { modelo: "claude-code", conta: "loja" } }), (e) => e.status === 400 && /conta da prospecção não existe: loja/.test(e.message));
  // Claude without account uses pessoal1, which must also exist.
  assert.throws(() => criarAgente(r, { ...ok, prospeccao: { modelo: "claude-code" } }), (e) => e.status === 400 && /pessoal1/.test(e.message));
  assert.throws(() => criarAgente(r, { ...ok, prospeccao: { modelo: "anthropic/claude-opus-5-5" } }), (e) => e.status === 400 && /DeepSeek, Ember ou Claude/.test(e.message));
  // DeepSeek and Ember ask no account.
  for (const modelo of ["claude-code-deepseek", "claude-code-ember"]) assert.doesNotThrow(() => validarAgente({ ...ok, prospeccao: { modelo } }));
  escrever(r, "config/cliente.json", JSON.stringify({ modulos: { contasClaude: true } }));
  escrever(r, "config/contas-claude.json", JSON.stringify({ padrao: "pessoal", contas: [{ nome: "pessoal1" }, { nome: "loja" }] }));
  const { id } = criarAgente(r, { ...ok, prospeccao: { modelo: "claude-code" } });
  assert.equal(lerAgentes(r)[id].prospeccao.conta, null);
  salvarAgente(r, id, { ...ok, prospeccao: { modelo: "claude-code", conta: "loja" } });
  assert.equal(lerAgentes(r)[id].prospeccao.conta, "loja");
  // An account that later leaves the registry does not block saving something else; switching to it again does.
  escrever(r, "config/contas-claude.json", JSON.stringify({ padrao: "pessoal", contas: [{ nome: "pessoal1" }] }));
  assert.doesNotThrow(() => salvarAgente(r, id, { ...ok, faz: "outro", prospeccao: { modelo: "claude-code", conta: "loja" } }));
  assert.throws(() => salvarAgente(r, id, { ...ok, prospeccao: { modelo: "claude-code", conta: "loja" } }) && salvarAgente(r, id, { ...ok, prospeccao: { modelo: "claude-code-deepseek", conta: "loja" } }) && salvarAgente(r, id, { ...ok, prospeccao: { modelo: "claude-code", conta: "loja" } }), (e) => e.status === 400);
  // On DeepSeek a leftover account in the field does not matter.
  assert.doesNotThrow(() => salvarAgente(r, id, { ...ok, prospeccao: { modelo: "claude-code-deepseek", conta: "fantasma" } }));
});

// One number per agent: the `whatsapp` key only changes by definirNumeroDoAgente; the sheet neither sends nor erases it.
test("definirNumeroDoAgente sets and removes only the key; Revy and nonexistent refuse; saving does not erase nor record turns on", () => {
  const r = tmp(); const { id } = criarAgente(r, { ...ok, nome: "Zq Teste" });
  definirNumeroDoAgente(r, id, true);
  assert.equal(lerAgentes(r)[id].whatsapp, true);
  salvarAgente(r, id, { ...ok, nome: "Zq Teste", whatsapp: false });
  assert.equal(lerAgentes(r)[id].whatsapp, true);
  definirNumeroDoAgente(r, id, false);
  assert.equal("whatsapp" in lerAgentes(r)[id], false);
  salvarAgente(r, id, { ...ok, nome: "Zq Teste", whatsapp: true });
  assert.equal("whatsapp" in lerAgentes(r)[id], false);
  assert.equal("whatsapp" in criarAgente(r, { ...ok, nome: "Zq Outro", whatsapp: true }).agente, false);
  assert.throws(() => definirNumeroDoAgente(r, "revy", true), (e) => e.status === 400);
  assert.throws(() => definirNumeroDoAgente(r, "sumido", true), (e) => e.status === 404);
  assert.throws(() => definirNumeroDoAgente(r, id, "sim"), (e) => e.status === 400);
});
