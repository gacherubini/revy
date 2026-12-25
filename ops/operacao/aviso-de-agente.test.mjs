// Agent notice: same push, bell and Telegram for every agent, with "Me avisar", presence in conversation and grouping.
// Invented-id agents, one per type (common, pipeline, prospecting): nothing depends on name.
import { idiomaDeTeste } from "../testes/idioma-de-teste.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { arquivoAgentes } from "../comum/caminhos.mjs";
import { bancoDeTeste, semBanco } from "../testes/banco-teste.mjs";
import { lerAvisos, marcarLidos, registrarAviso } from "./avisos.mjs";
import { JANELA_MS, NIVEL_PADRAO, RESPONDEU, VOZ_NAO_TERMINOU, avisoDaVoz, criarAvisoDeAgente, formatoDoAviso, passaNoNivel, preferenciasNoBanco, quemAvisa } from "./aviso-de-agente.mjs";
import { criarPush } from "./push.mjs";
import { criarAvisos } from "../esteira/avisos.mjs";
import { avisarDoAgente } from "../prospeccao/aviso-telegram.mjs";
import { entregarResposta } from "../aprovacao/crons.mjs";

const CONVERSA = "00000000-0000-4000-8000-000000000077";
const OUTRA = "00000000-0000-4000-8000-000000000078";

function montarRaiz() {
  const raiz = mkdtempSync(join(tmpdir(), "aviso-agente-"));
  mkdirSync(join(raiz, "config"), { recursive: true }); mkdirSync(join(raiz, "estado"), { recursive: true });
  const base = { contas: [], faz: "x", instrucoes: "" };
  writeFileSync(arquivoAgentes(raiz), JSON.stringify({ agentes: {
    "zq-comum-3": { ...base, nome: "Faísca", personagem: "ideias" },
    "zq-cards-8": { ...base, nome: "Oficina", personagem: "trabalho", esteira: {} },
    "zq-leads-5": { ...base, nome: "Vitrine", personagem: "vendas", prospeccao: {} },
  } }));
  return raiz;
}

// Fake push and preferences; clock the test advances and timers it fires.
function montar({ vendo = () => false, nivel = () => "tudo" } = {}) {
  const raiz = montarRaiz();
  const pushes = [], telegramas = [];
  let agora = 1_000_000;
  const timers = [];
  const push = { avisar: async (pessoa, aviso, o) => { pushes.push({ pessoa, aviso, presenca: o?.presenca, excetoVendo: o?.excetoVendo }); return 1; }, vendo: async (p, c) => vendo(p, c) };
  const a = criarAvisoDeAgente({ raiz, push, preferencias: { ler: async (p, ag) => nivel(p, ag) }, agora: () => agora,
    relogio: { esperar: (fn, ms) => { const t = { fn, quando: agora + ms, vivo: true }; timers.push(t); return t; }, parar: (t) => { t.vivo = false; } } });
  const andar = async (ms) => { agora += ms; for (const t of timers.filter((x) => x.vivo && x.quando <= agora)) { t.vivo = false; await t.fn(); } };
  return { raiz, a, pushes, telegramas, andar, timers };
}

test("formato: o título é o nome do agente, o ícone o rosto dele, o link a conversa; igual para os três tipos", () => {
  const raiz = montarRaiz();
  for (const [id, nome, personagem] of [["zq-comum-3", "Faísca", "ideias"], ["zq-cards-8", "Oficina", "trabalho"], ["zq-leads-5", "Vitrine", "vendas"]]) {
    const quem = quemAvisa(raiz, id);
    assert.deepEqual(quem, { id, nome, personagem });
    assert.deepEqual(formatoDoAviso(quem, { titulo: "  PR   pronta:  X ", url: `/conversa?abrir=${CONVERSA}`, chave: CONVERSA }),
      { titulo: nome, corpo: "PR pronta: X", url: `/conversa?abrir=${CONVERSA}`, tag: `agente-${CONVERSA}`, icone: `/personagens/${personagem}-rosto.png`, agente: id });
  }
  assert.equal(quemAvisa(raiz, null).nome, "Revy", "sem agente é a Revy");
});

test("níveis: tudo deixa passar tudo; precisa só o que pede o dono; nada, nada", () => {
  for (const e of ["resposta", "no-ar", "rotina"]) { assert.equal(passaNoNivel("tudo", e), true); assert.equal(passaNoNivel("precisa", e), false); }
  for (const e of ["pergunta", "plano", "travou", "pr-pronta", "conferir", "deploy-falhou", "lead", "rotina-falhou", "interrompida"]) assert.equal(passaNoNivel("precisa", e), true);
  assert.equal(passaNoNivel("nada", "pergunta"), false);
});

test("avisar: Telegram primeiro, depois o sino com o rosto do agente e o push em todos os aparelhos", async () => {
  const m = montar();
  const ordem = [];
  const s = await m.a.avisar({ pessoa: "ana", agente: "zq-cards-8", evento: "deploy-falhou", titulo: "O deploy falhou: Botão", conversa: CONVERSA, noSino: true, telegram: async () => { ordem.push("telegram"); return { enviado: true }; } });
  assert.deepEqual(s, { telegram: { enviado: true }, sino: true, push: "saiu" });
  assert.deepEqual(ordem, ["telegram"]);
  const [aviso] = lerAvisos(m.raiz).avisos;
  assert.equal(aviso.tipo, "agente"); assert.equal(aviso.agente, "zq-cards-8"); assert.equal(aviso.titulo, "O deploy falhou: Botão"); assert.equal(aviso.rotulo, "Deploy falhou"); assert.equal(aviso.link, `/conversa?abrir=${CONVERSA}`);
  assert.deepEqual(m.pushes, [{ pessoa: "ana", presenca: false, excetoVendo: CONVERSA, aviso: { titulo: "Oficina", corpo: "O deploy falhou: Botão", url: `/conversa?abrir=${CONVERSA}`, tag: `agente-${CONVERSA}`, icone: "/personagens/trabalho-rosto.png", agente: "zq-cards-8" } }]);
});

test("sino: o que espera uma ação (pergunta, plano, PR pronta, travou, lead) não entra no Para saber; o sino o lê do estado", async () => {
  const m = montar();
  for (const [evento, titulo] of [["pergunta", "Tem uma pergunta: X"], ["plano", "Plano pronto para aprovar: X"], ["pr-pronta", "PR pronta: X"], ["travou", "Travou: X"]]) {
    const s = await m.a.avisar({ pessoa: "ana", agente: "zq-cards-8", evento, titulo, conversa: CONVERSA, noSino: true });
    assert.equal(s.sino, false, evento);
  }
  assert.equal((await m.a.avisar({ pessoa: "ana", agente: "zq-leads-5", evento: "lead", titulo: "Lead 3 quer fechar", link: "/prospeccao?agente=zq-leads-5", noSino: true })).sino, false);
  assert.deepEqual(lerAvisos(m.raiz).avisos, []);
  // Theirs push goes as usual (card's first; others fall in grouping window).
  assert.deepEqual(m.pushes.map((x) => x.aviso.corpo), ["Tem uma pergunta: X", "Lead 3 quer fechar"]);
});

test("avisar: o Telegram que lança não segura o resto, e o resto que falha não muda o Telegram", async () => {
  const m = montar();
  const s = await m.a.avisar({ pessoa: "ana", agente: "zq-comum-3", evento: "resposta", titulo: "Respondeu.", conversa: CONVERSA, telegram: async () => { throw new Error("fora"); } });
  assert.deepEqual(s.telegram, { erro: "fora" }); assert.equal(s.push, "saiu");
  const quebrado = criarAvisoDeAgente({ raiz: m.raiz, push: { avisar: async () => { throw new Error("x"); } }, preferencias: { ler: async () => { throw new Error("y"); } }, erro: () => {} });
  const r = await quebrado.avisar({ pessoa: "ana", agente: "zq-comum-3", evento: "resposta", titulo: "R", conversa: CONVERSA, telegram: async () => true });
  assert.equal(r.telegram, true);
});

test("com a conversa aberta num aparelho: o push vai aos outros, sem aquele; a resposta não vai ao sino, o estado vai", async () => {
  const m = montar({ vendo: (p, c) => p === "ana" && c === CONVERSA });
  assert.equal((await m.a.avisar({ pessoa: "ana", agente: "zq-cards-8", evento: "resposta", titulo: "Respondeu no card: X", conversa: CONVERSA, noSino: true })).push, "outros");
  assert.equal(lerAvisos(m.raiz).avisos.length, 0);
  assert.deepEqual([m.pushes[0].excetoVendo, m.pushes[0].presenca], [CONVERSA, false], "o push.mjs tira só o aparelho que está com a conversa na tela");
  await m.andar(JANELA_MS * 2);
  assert.equal((await m.a.avisar({ pessoa: "ana", agente: "zq-cards-8", evento: "conferir", titulo: "Conferir no ar: X", conversa: CONVERSA, noSino: true })).sino, true);
  // Another conversation of same agent, first on screen: goes to all (dashboard open on another screen gets it too).
  assert.equal((await m.a.avisar({ pessoa: "ana", agente: "zq-cards-8", evento: "pergunta", titulo: "Tem uma pergunta: Y", conversa: OUTRA, noSino: true })).push, "saiu");
  assert.equal(m.pushes.length, 3);
  assert.equal(m.pushes[2].excetoVendo, OUTRA);
});

test("Me avisar: precisa corta a resposta e deixa a pergunta; nada corta o push, mas o sino e o Telegram seguem", async () => {
  const niveis = { "zq-comum-3": "precisa", "zq-leads-5": "nada" };
  const m = montar({ nivel: (p, ag) => niveis[ag] ?? "tudo" });
  assert.equal((await m.a.avisar({ pessoa: "ana", agente: "zq-comum-3", evento: "resposta", titulo: "R", conversa: CONVERSA })).push, "nivel");
  assert.equal((await m.a.avisar({ pessoa: "ana", agente: "zq-comum-3", evento: "pergunta", titulo: "P", conversa: OUTRA })).push, "saiu");
  let foi = false;
  const s = await m.a.avisar({ pessoa: "ana", agente: "zq-leads-5", evento: "conferir", titulo: "Conferir no ar: X", conversa: CONVERSA, noSino: true, telegram: async () => { foi = true; return true; } });
  assert.deepEqual(s, { telegram: true, sino: true, push: "nivel" });
  assert.equal(foi, true);
  assert.equal(lerAvisos(m.raiz).avisos[0].link, `/conversa?abrir=${CONVERSA}`);
  assert.deepEqual(m.pushes.map((x) => x.aviso.corpo), ["P"]);
});

test("sem barulho: vários avisos da mesma conversa na janela viram um push só, no fim dela, com quantos vieram", async () => {
  const m = montar();
  const card = (evento, titulo) => m.a.avisar({ pessoa: "ana", agente: "zq-cards-8", evento, titulo, conversa: CONVERSA, noSino: true });
  assert.equal((await card("deploy-falhou", "O deploy falhou: X")).push, "saiu");
  await m.andar(5_000);
  assert.equal((await card("pergunta", "Tem uma pergunta: X")).push, "junto");
  await m.andar(5_000);
  assert.equal((await card("conferir", "Conferir no ar: X")).push, "junto");
  // Another conversation does not wait this one's window.
  assert.equal((await m.a.avisar({ pessoa: "ana", agente: "zq-comum-3", evento: "resposta", titulo: "Respondeu.", conversa: OUTRA })).push, "saiu");
  assert.equal(m.pushes.length, 2);
  await m.andar(JANELA_MS);
  assert.equal(m.pushes.length, 3);
  assert.equal(m.pushes[2].aviso.corpo, "Conferir no ar: X E mais 1 aviso.");
  assert.equal(m.pushes[2].excetoVendo, CONVERSA, "o resumo também deixa de fora o aparelho que está vendo");
  assert.equal(m.pushes[2].aviso.tag, `agente-${CONVERSA}`, "a mesma tag: o aparelho troca a notificação em vez de empilhar");
  // Bell joined the For your information ones into one item; previous keeps only event type (question does not enter: comes from state).
  const doCard = lerAvisos(m.raiz).avisos.filter((a) => a.chave === `agente-${CONVERSA}`);
  assert.equal(doCard.length, 1);
  assert.deepEqual([doCard[0].titulo, doCard[0].antes], ["Conferir no ar: X", ["Deploy falhou"]]);
  // Window passed without new, next goes at once.
  await m.andar(JANELA_MS);
  assert.equal((await card("no-ar", "Está no ar: X")).push, "saiu");
});

test("sem perda: na janela, o resumo mostra o aviso que pede o dono, não o último; o informativo não troca a tag dele", async () => {
  // Prospecting: every notice is `lead`, without conversation. "Ana respondeu", "Lead 7 quer fechar", "Bruno respondeu" in 20 s.
  const m = montar({ nivel: () => "precisa" });
  const lead = (tipo, texto, n) => avisarDoAgente({ raiz: m.raiz, agente: "zq-leads-5", dono: "ana", tipo, texto, link: `/prospeccao?agente=zq-leads-5&lead=${n}` }, { avisar: m.a.avisar });
  await lead("respondeu", "Ana respondeu.", 1);
  await m.andar(10_000); await lead("esperando", "Lead 7 quer fechar.", 7);
  await m.andar(10_000); await lead("respondeu", "Bruno respondeu.", 2);
  await m.andar(JANELA_MS);
  assert.deepEqual(m.pushes.map((p) => [p.aviso.corpo, p.aviso.tag]), [
    ["Ana respondeu.", "agente-zq-leads-5-lead-info"],
    ["Lead 7 quer fechar. E mais 1 aviso.", "agente-zq-leads-5-lead-lead-7"],
  ], "o \"quer fechar\" não some, e a tag dele não é a do informativo");
  // Once what asks for owner is shown, the informative after goes with its tag: does not replace notice on lock screen.
  await m.andar(JANELA_MS);
  await lead("esperando", "Lead 9 quer fechar.", 9);
  await m.andar(5_000); await lead("respondeu", "Caio respondeu.", 3);
  await m.andar(JANELA_MS);
  assert.deepEqual(m.pushes.slice(2).map((p) => [p.aviso.corpo, p.aviso.tag]), [
    ["Lead 9 quer fechar.", "agente-zq-leads-5-lead-lead-9"],
    ["Caio respondeu.", "agente-zq-leads-5-lead-info"],
  ]);
  // The lead who answered still passes "When I need you": who decides level stays the event.
  assert.equal(m.pushes.length, 4);

  // Card on "Tudo": stuck and then card answer in same window; summary is the stuck.
  const c = montar({ nivel: () => "tudo" });
  const card = (evento, titulo) => c.a.avisar({ pessoa: "ana", agente: "zq-cards-8", evento, titulo, conversa: CONVERSA });
  await card("resposta", "Respondeu · card #12");
  await c.andar(5_000); await card("pr-pronta", "PR pronta · card #12");
  await c.andar(5_000); await card("travou", "Travou · card #12");
  await c.andar(5_000); await card("resposta", "Respondeu · card #12");
  await c.andar(JANELA_MS);
  assert.deepEqual(c.pushes.map((p) => [p.aviso.corpo, p.aviso.tag]), [
    ["Respondeu · card #12", `agente-${CONVERSA}-info`],
    ["Travou · card #12 E mais 2 avisos.", `agente-${CONVERSA}`],
  ], "entre os que pedem o dono, o mais recente; a resposta depois dele não o engole");
});

test("tarefa do chat: quem está com o chat de origem aberto não recebe o push, nem no resumo da janela; o sino não muda", async () => {
  const CHAT = "99999999-9999-4999-8999-999999999999", m = montar({ vendo: (p, c) => c === CHAT }), aviso = (mais) => m.a.avisar({ pessoa: "ana", agente: "zq-cards-8", evento: "travou", titulo: "Travou", conversa: CONVERSA, ...mais });
  assert.equal((await aviso({ origem: CHAT })).push, "outros"); assert.deepEqual(m.pushes[0].excetoVendo, [CONVERSA, CHAT]);
  await m.andar(1000); await aviso({ origem: CHAT }); await m.andar(JANELA_MS); assert.deepEqual(m.pushes[1].excetoVendo, [CONVERSA, CHAT]);
  const n = montar({ vendo: (p, c) => c === CHAT }); assert.equal((await n.a.avisar({ pessoa: "ana", agente: "zq-cards-8", evento: "travou", titulo: "Travou", conversa: CONVERSA })).push, "saiu", "sem origem, como sempre"); assert.equal(n.pushes[0].excetoVendo, CONVERSA);
});

test("voz: a falha depois da chamada pede o dono e passa no padrão; a resposta pronta só no Tudo", async () => {
  assert.deepEqual(avisoDaVoz({ pessoa: "ana", conversa: CONVERSA, erro: "caiu" }), { pessoa: "ana", agente: null, evento: "interrompida", titulo: VOZ_NAO_TERMINOU, conversa: CONVERSA });
  const m = montar({ nivel: () => NIVEL_PADRAO });
  assert.equal((await m.a.avisar(avisoDaVoz({ pessoa: "ana", conversa: CONVERSA, erro: "caiu" }))).push, "saiu");
  assert.equal(m.pushes[0].aviso.corpo, VOZ_NAO_TERMINOU);
  assert.equal((await m.a.avisar(avisoDaVoz({ pessoa: "ana", conversa: OUTRA, erro: null }))).push, "nivel");
  const t = montar({ nivel: () => "tudo" });
  assert.equal((await t.a.avisar(avisoDaVoz({ pessoa: "ana", conversa: OUTRA }))).push, "saiu");
  assert.equal(t.pushes[0].aviso.corpo, RESPONDEU);
});

test("migração 038: o comentário diz o padrão de verdade do Me avisar", () => {
  const sql = readFileSync(new URL("../comum/banco/migracoes/038-avisos-dos-agentes.sql", import.meta.url), "utf8");
  assert.match(sql, new RegExp(`Sem linha vale '${NIVEL_PADRAO}'`));
});

test("sino: a mesma chave junta só enquanto não foi lido; lido, o próximo abre um item novo", () => {
  const raiz = montarRaiz();
  registrarAviso(raiz, { tipo: "agente", agente: "zq-comum-3", titulo: "A", agora: 1000, chave: "k" });
  registrarAviso(raiz, { tipo: "agente", agente: "zq-comum-3", titulo: "B", agora: 2000, chave: "k" });
  assert.deepEqual(lerAvisos(raiz).avisos.map((a) => [a.titulo, a.antes]), [["B", ["A"]]]);
  marcarLidos(raiz, 2500);
  registrarAviso(raiz, { tipo: "agente", agente: "zq-comum-3", titulo: "C", agora: 3000, chave: "k" });
  assert.deepEqual(lerAvisos(raiz).avisos.map((a) => a.titulo), ["C", "B"]);
  // With `rotulo`, previous keeps only it, without repeating card title.
  registrarAviso(raiz, { tipo: "agente", agente: "zq-cards-8", titulo: "Travou: Botão", rotulo: "Travou", agora: 3100, chave: "c" });
  registrarAviso(raiz, { tipo: "agente", agente: "zq-cards-8", titulo: "Está no ar: Botão", rotulo: "No ar", agora: 3200, chave: "c" });
  assert.deepEqual(lerAvisos(raiz).avisos.filter((a) => a.chave === "c").map((a) => [a.titulo, a.rotulo, a.antes]), [["Está no ar: Botão", "No ar", ["Travou"]]]);
  // Agent with non-id id stays out; notice enters without it.
  assert.equal(registrarAviso(raiz, { tipo: "agente", agente: "../x", titulo: "D", agora: 4000 }).agente, undefined);
});

test("esteira: os eventos do card vão ao push e ao sino depois do Telegram, que devolve o de sempre", async () => {
  const chamados = [], telegrama = [];
  const card = { numero: 12, titulo: "Botão de exportar", repo: "o/r", estado: "pr-pronta", conversa: CONVERSA, pessoa: "ana", agente: "zq-cards-8" };
  const a = criarAvisos({ enviarAoDono: async (t) => { telegrama.push(t); }, env: {}, segredos: () => ["segredo123"], cardDe: async () => card,
    avisarAgente: async (x) => { chamados.push(x); } });
  assert.deepEqual(await a.depois({ estado: "fazendo" }, card), { enviado: true });
  assert.deepEqual(await a.depois({ estado: "pr-pronta" }, card), { enviado: false }, "sem mudança de estado, nada");
  assert.deepEqual(await a.pergunta(card, [{ question: "Qual cor?" }], { emFundo: true }), { enviado: true });
  assert.deepEqual(await a.plano(card), { enviado: false }, "o plano só vai ao Telegram com o dono por lá");
  await a.resposta(card, "Feito.");
  await a.dizer("Conferir no ar: Botão de exportar (o/r): falta ver", CONVERSA, { evento: "conferir" });
  await a.dizer("Está no ar: Botão de exportar segredo123", CONVERSA, { evento: "no-ar" });
  await a.dizer("Linha solta", CONVERSA);
  assert.deepEqual(chamados.map((x) => [x.evento, x.titulo, x.noSino]), [
    ["pr-pronta", "PR pronta: Botão de exportar", true],
    ["pergunta", "Tem uma pergunta: Botão de exportar", true],
    ["plano", "Plano pronto para aprovar: Botão de exportar", true],
    ["resposta", "Respondeu no card: Botão de exportar", false],
    ["conferir", "Conferir no ar: Botão de exportar", true],
    ["no-ar", "Está no ar: Botão de exportar •••", true],
  ]);
  assert.ok(chamados.every((x) => x.pessoa === "ana" && x.agente === "zq-cards-8" && x.conversa === CONVERSA));
  // Push (lock screen) carries event and card number; without request to compare, card title stays out.
  assert.deepEqual(chamados.map((x) => x.tituloDoPush), ["PR pronta · card #12", "Pergunta · card #12", "Plano para aprovar · card #12", "Respondeu · card #12", "Conferir no ar · card #12", "No ar · card #12"]);
  assert.equal(telegrama.length, 5, "o Telegram de sempre: PR pronta, pergunta, as três linhas soltas");
  // Push and bell that throw do not change what Telegram returned.
  const b = criarAvisos({ enviarAoDono: async () => {}, env: {}, segredos: () => [], avisarAgente: async () => { throw new Error("x"); } });
  assert.deepEqual(await b.depois({ estado: "fazendo" }, card), { enviado: true });
});

test("prospecção: o aviso do lead vai ao push com o nome do agente e o caminho do Quadro; devolve o que o Telegram fez", async () => {
  const chamados = [];
  const avisar = async (x) => { chamados.push(x); return { telegram: await x.telegram(), sino: false, push: "saiu" }; };
  const raiz = montarRaiz();
  const r = await avisarDoAgente({ raiz, agente: "zq-leads-5", dono: "ana", texto: "Maria respondeu.", link: "https://p.exemplo/prospeccao?agente=zq-leads-5&lead=3" }, { avisar });
  assert.equal(r, false, "sem bot do agente, o Telegram não manda, como antes");
  assert.deepEqual(chamados.map(({ telegram, ...x }) => x), [{ pessoa: "ana", agente: "zq-leads-5", evento: "lead", titulo: "Maria respondeu.", link: "/prospeccao?agente=zq-leads-5&lead=3", pedeODono: true, assunto: "lead-3" }]);
  await avisarDoAgente({ raiz, agente: "zq-leads-5", dono: "ana", tipo: "respondeu", texto: "Maria respondeu.", link: "/prospeccao?agente=zq-leads-5" }, { avisar });
  assert.deepEqual([chamados[1].pedeODono, chamados[1].assunto], [false, null], "o lead que respondeu só informa; sem lead no link, sem assunto");
});

test("rotina: a resposta entregue vira push com o agente da rotina; NADA A ENVIAR não avisa", async () => {
  const raiz = montarRaiz();
  writeFileSync(join(raiz, "config", "pessoas.json"), JSON.stringify({ ana: { dono: true } }));
  const chamados = [];
  const base = { raiz, c: { id: "r1", nome: "Resumo", pedido: "resuma", pessoa: "ana", agente: "zq-comum-3" }, enviar: async () => {}, registrar: () => {}, falhas: [], anotar: () => {}, agora: 1000, conversa: CONVERSA, env: {}, avisar: async (x) => { chamados.push(x); } };
  await entregarResposta({ ...base, texto: "Três coisas novas." });
  await entregarResposta({ ...base, texto: "NADA A ENVIAR" });
  assert.deepEqual(chamados, [{ pessoa: "ana", agente: "zq-comum-3", evento: "rotina", titulo: "A rotina terminou: Resumo", conversa: CONVERSA, link: `/conversa?abrir=${CONVERSA}` }]);
  // Without name, request does not go to push.
  await entregarResposta({ ...base, c: { ...base.c, nome: "", pedido: "mande ao cliente X o valor de R$ 900" }, texto: "Feito." });
  assert.equal(chamados[1].titulo, "Rotina terminou");
  assert.doesNotMatch(chamados[1].titulo, /cliente|900/);
});

test("banco: Me avisar por pessoa e agente, padrão Quando precisar de você; presença por aparelho e saída na hora", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const pref = preferenciasNoBanco(async () => banco);
  assert.equal(NIVEL_PADRAO, "precisa");
  assert.equal(await pref.ler("ana", "zq-comum-3"), "precisa", "sem linha gravada: Quando precisar de você");
  await pref.gravar("ana", "zq-comum-3", "precisa");
  await pref.gravar("ana", "zq-comum-3", "nada");
  assert.equal(await pref.ler("ana", "zq-comum-3"), "nada");
  assert.equal(await pref.ler("bia", "zq-comum-3"), "precisa", "vale só para quem escolheu");
  assert.equal(await pref.ler("ana", null), "precisa", "a Revy é o agente nulo");
  assert.equal(await preferenciasNoBanco(async () => { throw new Error("fora"); }).ler("ana", "zq-comum-3"), "precisa", "banco fora: o padrão");
  await assert.rejects(pref.gravar("ana", "zq-comum-3", "às vezes"), { status: 400 });

  const raiz = mkdtempSync(join(tmpdir(), "push-vendo-"));
  const enviados = [];
  const push = criarPush({ raiz, abrirBanco: async () => banco, env: {}, enviar: async (i) => { enviados.push(i.endpoint); } });
  const ins = (n) => ({ endpoint: `https://push.exemplo.invalid/${n}`, keys: { p256dh: "BHx", auth: "aa" } });
  await push.inscrever("ana", ins(1)); await push.inscrever("ana", ins(2));
  const agora = 70_000_000_000;
  await push.marcarPresenca("ana", ins(1).endpoint, agora, { vendo: CONVERSA.toUpperCase() });
  assert.equal(await push.vendo("ana", CONVERSA, { agora }), true);
  assert.equal(await push.vendo("ana", OUTRA, { agora }), false);
  assert.equal(await push.vendo("bia", CONVERSA, { agora }), false);
  // Common notice holds device with dashboard visible; agent one (presenca: false) goes to both.
  assert.equal(await push.avisar("ana", { titulo: "x" }, { agora }), 1);
  assert.equal(await push.avisar("ana", { titulo: "x" }, { agora, presenca: false }), 2);
  // Open conversation silences push only on that device: the other gets it. Another conversation goes to both.
  enviados.length = 0;
  assert.equal(await push.avisar("ana", { titulo: "x" }, { agora, presenca: false, excetoVendo: CONVERSA }), 1);
  assert.deepEqual(enviados, [ins(2).endpoint]);
  assert.equal(await push.avisar("ana", { titulo: "x" }, { agora, presenca: false, excetoVendo: OUTRA }), 2);
  // Old presence (over 90 s) no longer silences: screen may be left open on forgotten device.
  assert.equal(await push.avisar("ana", { titulo: "x" }, { agora: agora + 91_000, presenca: false, excetoVendo: CONVERSA }), 2);
  // Page left screen: presence ends at once.
  await push.marcarPresenca("ana", ins(1).endpoint, agora + 1000, { fora: true });
  assert.equal(await push.vendo("ana", CONVERSA, { agora: agora + 1000 }), false);
  assert.equal(await push.avisar("ana", { titulo: "x" }, { agora: agora + 1000 }), 2);
  // Odd-looking conversation not recorded.
  await push.marcarPresenca("ana", ins(2).endpoint, agora, { vendo: "'; drop table x" });
  const { rows } = await banco.consultar("select vendo from push_inscricoes where endpoint = $1", [ins(2).endpoint]);
  assert.equal(rows[0].vendo, null);
});

test("o push sai no idioma de quem recebe, com o resumo dos juntos", async (t) => {
  idiomaDeTeste(t, { perfis: { bia: "en" } });
  for (const [pessoa, primeiro, juntos] of [["bia", "Replied. Tap to read.", /And 1 more notification\.$/], ["rui", RESPONDEU, /E mais 1 aviso\.$/]]) {
    const m = montar();
    for (let i = 0; i < 3; i++) await m.a.avisar({ pessoa, agente: "zq-comum-3", evento: "resposta", titulo: RESPONDEU, conversa: CONVERSA });
    await m.andar(JANELA_MS);
    assert.equal(m.pushes[0].aviso.corpo, primeiro); assert.match(m.pushes[1].aviso.corpo, juntos);
  }
});
