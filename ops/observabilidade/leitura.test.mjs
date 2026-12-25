// Monitor screen numbers over `turnos` table: days in house zone, what counts as answer, medians and whose conversation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { bancoDeTeste, semBanco } from "../testes/banco-teste.mjs";
import { gravarConversa, gravarTurnos, noFusoDe } from "./leitura-fixture.mjs";
import { coberturaDosErros, errosDeFerramenta, errosDeResposta, falhasDeRotina, janela, resumoDoPeriodo, umTurno } from "./leitura.mjs";

const comBanco = { skip: semBanco };
// Tuesday, 22 Dec 2026, 12:00 in São Paulo.
const AGORA = Date.parse("2026-12-22T15:00:00Z");
const em = (texto) => new Date(texto).toISOString();
const resumo = (banco, { periodo = 7, dia = null, agente = null, eu = "ana", agora = AGORA } = {}) => resumoDoPeriodo(banco, { janela: janela({ periodo, dia, agora }), agente, eu });

test("window: house days, with today at end; previous has same size; with day, only series stays in period", (t) => {
  noFusoDe(t, "America/Sao_Paulo");
  const j = janela({ periodo: 7, agora: AGORA });
  assert.deepEqual(j.itens.map((i) => i.dia), ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22"]);
  assert.deepEqual([j.de, j.ate, j.antes].map(em), ["2026-12-16T03:00:00.000Z", "2026-12-23T03:00:00.000Z", "2026-12-09T03:00:00.000Z"]);
  const d = janela({ periodo: 30, dia: "2026-12-10", agora: AGORA });
  assert.equal(d.itens.length, 30);
  assert.deepEqual([d.de, d.ate, d.antes].map(em), ["2026-12-10T03:00:00.000Z", "2026-12-11T03:00:00.000Z", "2026-12-09T03:00:00.000Z"]);
  // 23:30 Monday in São Paulo is already Tuesday in UTC: day is the house's.
  assert.equal(janela({ periodo: 1, agora: Date.parse("2026-12-22T02:30:00Z") }).de, Date.parse("2026-12-21T03:00:00Z"));
});

test("window: previous period stops at same hour of its last day, since today not over; past day goes whole against whole day before", (t) => {
  noFusoDe(t, "America/Sao_Paulo");
  const antes = (o) => { const j = janela({ agora: Date.parse("2026-12-22T15:07:30Z"), ...o }); return [em(j.antes), em(j.antesAte)]; };
  assert.deepEqual(antes({ periodo: 1 }), ["2026-12-21T03:00:00.000Z", "2026-12-21T15:07:30.000Z"]);
  assert.deepEqual(antes({ periodo: 7 }), ["2026-12-09T03:00:00.000Z", "2026-12-15T15:07:30.000Z"]);
  assert.deepEqual(antes({ periodo: 30 }), ["2026-10-24T03:00:00.000Z", "2026-11-22T15:07:30.000Z"]);
  assert.deepEqual(antes({ periodo: 7, dia: "2026-12-20" }), ["2026-12-19T03:00:00.000Z", "2026-12-20T03:00:00.000Z"]);
  assert.deepEqual(antes({ periodo: 7, dia: "2026-12-22" }), ["2026-12-21T03:00:00.000Z", "2026-12-21T15:07:30.000Z"], "hoje, mesmo pedido como dia, não acabou");
});

test("window: at DST turn comparison is by clock hour, not elapsed hours", (t) => {
  noFusoDe(t, "America/New_York");
  // 13:00 Sunday, after clock goes back an hour: 14 running hours of day, against 13:00 Saturday.
  assert.equal(em(janela({ periodo: 1, agora: Date.parse("2026-11-01T18:00:00Z") }).antesAte), "2026-10-31T17:00:00.000Z");
});

test("today window: 24 hours; in DST skipped hour stays empty and repeated sums both", comBanco, async (t) => {
  noFusoDe(t, "America/New_York");
  const banco = await bancoDeTeste(t, { migrado: true });
  await gravarTurnos(banco, [
    { quando: "2026-11-01T05:30:00Z" }, { quando: "2026-11-01T06:30:00Z" }, // 1:30 duas vezes
    { quando: "2026-11-01T07:30:00Z" }, // 2:30
    { quando: "2026-03-08T06:30:00Z" }, { quando: "2026-03-08T07:30:00Z" }, // 1:30 and, without 2, 3:30
  ]);
  const volta = (await resumo(banco, { periodo: 1, agora: Date.parse("2026-11-01T18:00:00Z") })).serie;
  assert.deepEqual(volta.map((h) => h.hora), Array.from({ length: 24 }, (_, i) => i));
  assert.deepEqual(volta.slice(0, 4).map((h) => h.n), [0, 2, 1, 0]);
  const ida = (await resumo(banco, { periodo: 1, agora: Date.parse("2026-03-08T18:00:00Z") })).serie;
  assert.deepEqual(ida.slice(0, 5).map((h) => h.n), [0, 1, 0, 1, 0]);
});

test("empty table: nothing invented, and every period day shows zeroed", comBanco, async (t) => {
  noFusoDe(t, "America/Sao_Paulo");
  const r = await resumo(await bancoDeTeste(t, { migrado: true }));
  assert.deepEqual({ ...r, serie: r.serie.length }, { inicio: null, total: { n: 0, falhas: 0, tempo: null, p90: null, custo: null, tokens: 0 }, anterior: null, serie: 7, agentes: [], ferramentas: [], falhas: [], fabrica: null });
  assert.deepEqual(r.serie[0], { dia: "2026-12-16", n: 0, falhas: 0, tempo: null, custo: 0, tokens: 0 });
});

test("what counts: answers from dashboard, channels and routine only; time only of who waited and succeeded; spend of all", comBanco, async (t) => {
  noFusoDe(t, "America/Sao_Paulo");
  const banco = await bancoDeTeste(t, { migrado: true }), q = "2026-12-22T12:00:00Z";
  await gravarTurnos(banco, [
    { quando: q, canal: "painel", duracao_ms: 1000, custo: 0.1, entrada: 10, saida: 5, cache_lido: 100, cache_escrito: 1 },
    { quando: q, canal: "telegram", duracao_ms: 3000, custo: 0.2 },
    { quando: q, canal: "whatsapp", duracao_ms: 5000 },
    { quando: q, canal: "rotina", duracao_ms: 900_000, custo: 0.3 }, // nobody watching
    { quando: q, canal: "painel", duracao_ms: 80_000, resultado: "parado" },
    { quando: q, canal: "painel", duracao_ms: 90_000, resultado: "falhou", motivo: "tempo" },
    { quando: q, canal: "agente", duracao_ms: 70_000, custo: 1, entrada: 1000 },
    { quando: q, canal: "fabrica", duracao_ms: 70_000, custo: 2, resultado: "falhou", motivo: "modelo" },
    { quando: q, canal: "sistema", duracao_ms: 70_000, custo: 4, resultado: "falhou", motivo: "outro" },
  ]);
  const { total, serie } = await resumo(banco, { periodo: 1 });
  assert.deepEqual({ ...total, custo: +total.custo.toFixed(4) }, { n: 6, falhas: 1, tempo: 3000, p90: 4600, custo: 7.6, tokens: 1116 });
  assert.deepEqual({ ...serie[9], custo: +serie[9].custo.toFixed(4) }, { hora: 9, n: 6, falhas: 1, tempo: 3000, custo: 7.6, tokens: 1116 });
});

test("day without price is null, day without use is zero; day turn is house's", comBanco, async (t) => {
  noFusoDe(t, "America/Sao_Paulo");
  const banco = await bancoDeTeste(t, { migrado: true });
  await gravarTurnos(banco, [{ quando: "2026-12-21T02:59:59Z" }, { quando: "2026-12-21T03:00:00Z", custo: 0.5 }]);
  const { serie, total } = await resumo(banco);
  assert.deepEqual(serie.slice(-4).map((d) => [d.dia, d.n, d.custo]), [["2026-12-19", 0, 0], ["2026-12-20", 1, null], ["2026-12-21", 1, 0.5], ["2026-12-22", 0, 0]]);
  assert.equal(total.custo, 0.5);
});

test("previous: period before; null without answer in it or when records started midway", comBanco, async (t) => {
  noFusoDe(t, "America/Sao_Paulo");
  const banco = await bancoDeTeste(t, { migrado: true });
  await gravarTurnos(banco, [{ quando: "2026-12-12T12:00:00Z", duracao_ms: 7000 }, { quando: "2026-12-22T12:00:00Z" }]);
  assert.equal((await resumo(banco)).anterior, null, "começou no meio");
  await gravarTurnos(banco, [{ quando: "2026-12-01T12:00:00Z", canal: "sistema" }]);
  const r = await resumo(banco);
  assert.equal(r.inicio, "2026-12-01T12:00:00.000Z");
  assert.deepEqual(r.anterior, { n: 1, falhas: 0, tempo: 7000, p90: 7000, custo: null, tokens: 0 });
  assert.equal((await resumo(banco, { periodo: 1 })).anterior, null, "ontem não teve resposta");
  assert.equal((await resumo(banco, { dia: "2026-12-13" })).anterior.n, 1, "com dia, a comparação é com a véspera");
  // Now 12:00 in São Paulo (15:00Z): yesterday afternoon and last day of previous period do not count.
  await gravarTurnos(banco, ["2026-12-21T14:59:00Z", "2026-12-21T15:01:00Z", "2026-12-15T14:59:00Z", "2026-12-15T15:01:00Z", "2026-12-15T15:02:00Z"].map((quando) => ({ quando })));
  assert.equal((await resumo(banco, { periodo: 1 })).anterior.n, 1);
  assert.equal((await resumo(banco)).anterior.n, 2);
  assert.equal((await resumo(banco, { dia: "2026-12-22" })).anterior.n, 1);
  assert.equal((await resumo(banco, { dia: "2026-12-16" })).anterior.n, 3, "a véspera inteira");
});

test("by agent: who answered most first; deleted keeps counting; invented gives zero", comBanco, async (t) => {
  noFusoDe(t, "America/Sao_Paulo");
  const banco = await bancoDeTeste(t, { migrado: true }), q = "2026-12-20T12:00:00Z";
  await gravarTurnos(banco, [{ quando: q }, { quando: q, agente: "ja-apagado", duracao_ms: 2000 }, { quando: q, agente: "ja-apagado", duracao_ms: 4000, custo: 0.2 }, { quando: q, agente: "desenvolvedor", canal: "fabrica", custo: 1, entrada: 7 }]);
  const r = await resumo(banco);
  assert.deepEqual(r.agentes, [
    { id: "ja-apagado", n: 2, falhas: 0, tempo: 3000, custo: 0.2, tokens: 0 },
    { id: "revy", n: 1, falhas: 0, tempo: 1000, custo: null, tokens: 0 },
    { id: "desenvolvedor", n: 0, falhas: 0, tempo: null, custo: 1, tokens: 7 },
  ]);
  const um = await resumo(banco, { agente: "ja-apagado" });
  assert.deepEqual([um.total.n, um.agentes.length, um.serie.reduce((s, d) => s + d.n, 0)], [2, 1, 2]);
  const inventado = await resumo(banco, { agente: "nunca-existiu" });
  assert.deepEqual([inventado.total.n, inventado.agentes, inventado.falhas], [0, [], []]);
  assert.notEqual(inventado.inicio, null, "o começo dos registros é da instalação, não do agente");
});

test("tools: from 10 uses up and erroring, most failing first, up to 5", comBanco, async (t) => {
  noFusoDe(t, "America/Sao_Paulo");
  const banco = await bancoDeTeste(t, { migrado: true }), q = "2026-12-20T12:00:00Z";
  const f = (nome, n, erros) => ({ nome, n, erros, ms: 5 });
  await gravarTurnos(banco, [
    { quando: q, ferramentas: [f("Olhando o GitHub", 6, 3), f("Lendo arquivos", 50, 0), f("Pesquisando na web", 9, 9)] },
    { quando: q, canal: "fabrica", agente: "desenvolvedor", ferramentas: [f("Olhando o GitHub", 4, 1), f("Rodando um comando", 100, 10)] },
    { quando: q, canal: "sistema", ferramentas: ["A", "B", "C", "D"].map((x, i) => f(x, 100, 11 + i)) },
  ]);
  const r = await resumo(banco);
  assert.deepEqual(r.ferramentas, [{ nome: "Olhando o GitHub", n: 10, erros: 4 }, { nome: "D", n: 100, erros: 14 }, { nome: "C", n: 100, erros: 13 }, { nome: "B", n: 100, erros: 12 }, { nome: "A", n: 100, erros: 11 }]);
  assert.deepEqual((await resumo(banco, { agente: "desenvolvedor" })).ferramentas, [{ nome: "Rodando um comando", n: 100, erros: 10 }]);
});

test("failures: by agent and reason, with last; conversation and title only of its owner's", comBanco, async (t) => {
  noFusoDe(t, "America/Sao_Paulo");
  const banco = await bancoDeTeste(t, { migrado: true });
  const daAna = await gravarConversa(banco, { id: randomUUID(), titulo: "Relatório" }), doBeto = await gravarConversa(banco, { id: randomUUID(), pessoa: "beto", titulo: "Segredo do Beto" });
  const apagada = await gravarConversa(banco, { id: randomUUID(), titulo: "Apagada", oculta: true });
  const falhou = (quando, motivo, extra) => ({ quando, resultado: "falhou", motivo, ...extra });
  const ids = await gravarTurnos(banco, [
    falhou("2026-12-20T10:00:00Z", "tempo"), falhou("2026-12-21T10:00:00Z", "tempo", { conversa: daAna }),
    falhou("2026-12-21T11:00:00Z", "login", { pessoa: "beto", conversa: doBeto }),
    falhou("2026-12-21T09:00:00Z", null, { agente: "vendas", conversa: apagada }),
    falhou("2026-12-21T09:00:00Z", "modelo", { canal: "fabrica" }),
  ]);
  const paraAna = (await resumo(banco)).falhas;
  assert.deepEqual(paraAna, [
    { agente: "revy", motivo: "tempo", n: 2, ultimo: { id: ids[1], quando: "2026-12-21T10:00:00.000Z", conversa: daAna, titulo: "Relatório" } },
    { agente: "revy", motivo: "login", n: 1, ultimo: { id: ids[2], quando: "2026-12-21T11:00:00.000Z", conversa: null, titulo: null } },
    { agente: "vendas", motivo: "outro", n: 1, ultimo: { id: ids[3], quando: "2026-12-21T09:00:00.000Z", conversa: null, titulo: null } },
  ]);
  assert.doesNotMatch(JSON.stringify(paraAna), /Beto/);
  const paraBeto = (await resumo(banco, { eu: "beto" })).falhas;
  assert.deepEqual([paraBeto[1].ultimo.conversa, paraBeto[1].ultimo.titulo, paraBeto[0].ultimo.conversa], [doBeto, "Segredo do Beto", null]);
});

test("factory: average per stage of cards that closed stage in period, in order, without owner answer wait", comBanco, async (t) => {
  noFusoDe(t, "America/Sao_Paulo");
  const banco = await bancoDeTeste(t, { migrado: true }), MIN = 60_000, T = Date.parse("2026-12-20T12:00:00Z");
  const card = async (agente = "desenvolvedor") => Number((await banco.consultar("insert into esteira_cards (agente, pessoa, repo, projeto, titulo, pedido, conversa) values ($1, 'ana', 'a/b', 'p', 't', 'p', $2) returning numero", [agente, randomUUID()])).rows[0].numero);
  const ev = (c, min, tipo, dados = {}) => banco.consultar("insert into esteira_eventos (card, quando, tipo, dados) values ($1, $2, $3, $4)", [c, new Date(T + min * MIN), tipo, dados]);
  const um = await card(), dois = await card(), velho = await card(), outro = await card("outra-fabrica");
  await ev(um, 0, "etapa", { etapa: "grill" }); await ev(um, 2, "pergunta", { id: "p", texto: "Qual cor?" }); await ev(um, 22, "resposta", { id: "p", texto: "Azul" }); await ev(um, 25, "gasto", { etapa: "grill", ms: 25 * MIN });
  await ev(um, 40, "gasto", { etapa: "dev", ms: 10 * MIN }); await ev(um, 60, "gasto", { etapa: "dev", ms: 10 * MIN });
  await ev(dois, 10, "gasto", { etapa: "grill", ms: 7 * MIN }); await ev(dois, 12, "gasto", { etapa: "resposta", ms: MIN });
  await ev(velho, -30 * 24 * 60, "gasto", { etapa: "qa", ms: MIN });
  await ev(outro, 5, "gasto", { etapa: "qa", ms: 3 * MIN });
  const r = await resumo(banco, { agente: "desenvolvedor" });
  assert.deepEqual(r.fabrica, { cards: 2, etapas: [{ etapa: "grill", ms: 6 * MIN }, { etapa: "dev", ms: 20 * MIN }] });
  assert.deepEqual((await resumo(banco)).fabrica, { cards: 3, etapas: [{ etapa: "grill", ms: 6 * MIN }, { etapa: "dev", ms: 20 * MIN }, { etapa: "qa", ms: 3 * MIN }] });
  assert.equal((await resumo(banco, { agente: "revy" })).fabrica, null);
  assert.equal((await resumo(banco, { dia: "2026-12-18" })).fabrica, null);
});

test("umTurno: what screen needs; missing id is null; another person's conversation does not leave", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const conversa = await gravarConversa(banco, { id: randomUUID(), pessoa: "beto", titulo: "Do Beto" });
  const [id] = await gravarTurnos(banco, [{ quando: "2026-12-21T11:00:00Z", pessoa: "beto", conversa, sessao: "abc", resultado: "falhou", motivo: "tempo", erro: "Demorou demais.", duracao_ms: 5000 }]);
  assert.equal(await umTurno(banco, { id: id + 1, eu: "ana" }), null);
  const base = { id, quando: "2026-12-21T11:00:00.000Z", agente: "revy", motivo: "tempo", resultado: "falhou", duracao: 5000, erro: "Demorou demais.", sessao: "abc" };
  assert.deepEqual(await umTurno(banco, { id, eu: "ana" }), { ...base, conversa: null, titulo: null });
  assert.deepEqual(await umTurno(banco, { id, eu: "beto" }), { ...base, conversa, titulo: "Do Beto" });
});

test("answer errors: grouped by agent, channel, reason and sentence, with factory and without system; routine stays with routine", comBanco, async (t) => {
  noFusoDe(t, "America/Sao_Paulo");
  const banco = await bancoDeTeste(t, { migrado: true }), j = janela({ periodo: 7, agora: AGORA });
  const conversa = await gravarConversa(banco, { id: randomUUID() });
  const f = (h, extra) => ({ quando: `2026-12-21T${String(h).padStart(2, "0")}:00:00Z`, resultado: "falhou", motivo: "tempo", erro: "Demorou.", ...extra });
  const ids = await gravarTurnos(banco, [...[1, 2, 4, 5, 6, 7].map((h) => f(h, h === 7 ? { conversa } : {})), f(8, { canal: "fabrica", agente: "desenvolvedor", motivo: "modelo", erro: null }), f(9, { canal: "sistema" }), f(9, { canal: "rotina", rotina: "r1" }), f(3, { canal: "rotina", erro: "Sem id" }), f(9, { canal: "agente", agente: "vendas" })]);
  const { total, grupos } = await errosDeResposta(banco, { janela: j, agente: null, eu: "ana" });
  assert.equal(total, 9);
  assert.deepEqual(grupos.map((g) => [g.canal, g.agente, g.motivo, g.erro, g.n]), [["agente", "vendas", "tempo", "Demorou.", 1], ["fabrica", "desenvolvedor", "modelo", null, 1], ["painel", "revy", "tempo", "Demorou.", 6], ["rotina", "revy", "tempo", "Sem id", 1]]);
  assert.deepEqual(grupos[2], { agente: "revy", canal: "painel", motivo: "tempo", erro: "Demorou.", n: 6, primeira: "2026-12-21T01:00:00.000Z", ultima: "2026-12-21T07:00:00.000Z", turnos: ids.slice(1, 6).reverse(), conversa });
  assert.equal((await errosDeResposta(banco, { janela: j, agente: null, eu: "beto" })).grupos[2].conversa, null);
  assert.equal((await errosDeResposta(banco, { janela: j, agente: "vendas", eu: "ana" })).total, 1);
});

test("tool errors: grouped by agent and name, counting errors; who had none stays out", comBanco, async (t) => {
  noFusoDe(t, "America/Sao_Paulo");
  const banco = await bancoDeTeste(t, { migrado: true }), j = janela({ periodo: 7, agora: AGORA });
  const fer = (nome, erros) => [{ nome, n: 5, erros, ms: 1 }];
  const ids = await gravarTurnos(banco, [{ quando: "2026-12-20T10:00:00Z", ferramentas: fer("Olhando o GitHub", 2) }, { quando: "2026-12-21T10:00:00Z", ferramentas: [...fer("Olhando o GitHub", 3), ...fer("Lendo arquivos", 0)] }, { quando: "2026-12-19T10:00:00Z", agente: "vendas", ferramentas: fer("Olhando o GitHub", 1) }]);
  const { total, grupos } = await errosDeFerramenta(banco, { janela: j, agente: null, eu: "ana" });
  assert.equal(total, 6);
  assert.deepEqual(grupos, [
    { agente: "revy", nome: "Olhando o GitHub", n: 5, primeira: "2026-12-20T10:00:00.000Z", ultima: "2026-12-21T10:00:00.000Z", turnos: [ids[1], ids[0]], conversa: null },
    { agente: "vendas", nome: "Olhando o GitHub", n: 1, primeira: "2026-12-19T10:00:00.000Z", ultima: "2026-12-19T10:00:00.000Z", turnos: [ids[2]], conversa: null },
  ]);
});

test("routine failures: routine lines, and log conversation only when asker's", comBanco, async (t) => {
  noFusoDe(t, "America/Sao_Paulo");
  const banco = await bancoDeTeste(t, { migrado: true }), j = janela({ periodo: 7, agora: AGORA });
  const minha = await gravarConversa(banco, { id: randomUUID() }), dele = await gravarConversa(banco, { id: randomUUID(), pessoa: "beto" });
  const [id] = await gravarTurnos(banco, [{ quando: "2026-12-21T10:00:00Z", canal: "rotina", rotina: "r1", resultado: "falhou", motivo: "limite", erro: "Limite.", conversa: dele, ferramentas: [{ nome: "Olhando o GitHub", n: 2, erros: 1, ms: 1 }, { nome: "Lendo arquivos", n: 2, erros: 0, ms: 1 }] }, { quando: "2026-12-21T11:00:00Z", canal: "rotina", rotina: "r1" }]);
  const { linhas, minhas } = await falhasDeRotina(banco, { janela: j, eu: "ana", conversas: [minha, dele, "nao-e-uuid"] });
  assert.deepEqual(linhas, [{ id, rotina: "r1", agente: "revy", motivo: "limite", erro: "Limite.", quando: Date.parse("2026-12-21T10:00:00Z"), ate: Date.parse("2026-12-21T10:00:01Z"), conversa: dele, erraram: ["Olhando o GitHub"] }]);
  assert.deepEqual([...minhas], [minha]);
});

test("coberturaDosErros: says which registry lines are already listed by an answer or tool", comBanco, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true }), q = "2026-12-21T10:00:00Z", T = Date.parse(q);
  await gravarTurnos(banco, [
    { quando: q, duracao_ms: 60_000, resultado: "falhou", motivo: "conexao" },
    { quando: "2026-12-21T18:00:00Z", resultado: "falhou", motivo: "teto", canal: "telegram" },
    { quando: "2026-12-21T18:00:00Z", resultado: "falhou", motivo: "teto", canal: "sistema", pessoa: "caio" },
    { quando: "2026-12-21T12:00:00Z", duracao_ms: 10_000, ferramentas: [{ nome: "Lendo as anotações", n: 2, erros: 1, ms: 3 }] },
  ]);
  const T12 = Date.parse("2026-12-21T12:00:00Z"), dia = { de: Date.parse("2026-12-21T03:00:00Z"), ate: Date.parse("2026-12-22T03:00:00Z") };
  const casos = [
    [{ tipo: "resposta", pessoa: "ana", de: T + 60_000, ate: T + 60_000 }, true],
    [{ tipo: "resposta", pessoa: "beto", de: T + 60_000, ate: T + 60_000 }, false],
    [{ tipo: "resposta", pessoa: "ana", de: T + 3_600_000, ate: T + 3_600_000 }, false],
    [{ tipo: "teto", pessoa: "ana", ...dia }, true],
    [{ tipo: "teto", pessoa: "beto", ...dia }, false],
    [{ tipo: "teto", pessoa: "caio", ...dia }, false], // system channel not in list
    [{ tipo: "ferramenta", pessoa: "ana", nome: "Lendo as anotações", de: T12 + 4000, ate: T12 + 4000 }, true],
    [{ tipo: "ferramenta", pessoa: "ana", nome: "Rodando um comando", de: T12 + 4000, ate: T12 + 4000 }, false],
  ];
  assert.deepEqual([...(await coberturaDosErros(banco, casos.map(([c]) => c)))], casos.flatMap(([, sim], i) => (sim ? [i] : [])));
  assert.deepEqual([...(await coberturaDosErros(banco, []))], []);
});
