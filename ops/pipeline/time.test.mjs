// Time left: range by percentiles of similar cards, or short/medium/long without history; and how much the range gets right.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PESOS } from "./progress.mjs";
import { seguinte } from "./stages.mjs";
import { medir, soLeitura } from "./measure-time.mjs";
import { ESPEROU, SAIU } from "./heavy-turn.mjs";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { MINIMO_DE_PARECIDOS, deixarUmDeFora, esperasDaVez, gastosSemEspera, parecidos, perfilDoCard, pesosDe, tempoDoCard, trabalhoPorEtapa } from "./time.mjs";

const MIN = 60_000, T0 = Date.parse("2026-12-20T10:00:00Z");
const LIGADAS = { grill: true, produto: true, design: true, dev: true, qa: true, review: true, seguranca: false };
const card = (o = {}) => ({ numero: 1, nivel: "normal", tamanho: "medio", tipo: "feature", tela: false, repo: "a/b", modelo: "claude-code", estado: "fazendo", etapa: "dev", subcard: 0, criado: new Date(T0), ...o });
const em = (min) => new Date(T0 + min * MIN);
const ev = (tipo, min, dados = {}) => ({ tipo, quando: em(min), dados });
const gasto = (etapa, fim, min) => ev("gasto", fim, { etapa, ms: min * MIN });
// A finished card: { grill, produto, devs: [min per ticket], qa, review, conserto } in minutes, without any wait.
function historia({ numero = 1, nivel = "normal", repo = "a/b", modelo = "claude-code", grill = 3, produto = 4, devs = [10, 10], qa = 8, review = 4, conserto = 0, inicio = 0 } = {}) {
  let t = inicio;
  const eventos = [];
  const roda = (etapa, min) => { eventos.push(ev("etapa", t, { etapa, nova: true })); t += min; eventos.push(gasto(etapa, t, min)); };
  roda("grill", grill); eventos.push(ev("concluida", t, { etapa: "grill" }));
  roda("produto", produto); eventos.push(ev("concluida", t, { etapa: "produto" }));
  devs.forEach((d, i) => { roda("dev", d); eventos.push(ev("entregas", t, { de: i, ate: i + 1, total: devs.length })); });
  roda("qa", qa); eventos.push(ev("qa", t));
  if (conserto) { roda("review", review); eventos.push(ev("volta", t, { origem: "review" })); roda("dev", conserto); eventos.push(ev("entregas", t, { de: devs.length - 1, ate: devs.length, total: devs.length })); roda("qa", qa); eventos.push(ev("qa", t)); }
  roda("review", review); eventos.push(ev("review", t), ev("pr", t, { pr: "x" }));
  return { card: card({ numero, nivel, repo, modelo, estado: "feito", etapa: "review" }), eventos };
}
const perfis = (lista) => lista.map((h) => perfilDoCard(h.card, h.eventos));
const varios = (n, o = {}) => perfis(Array.from({ length: n }, (_, i) => historia({ numero: 100 + i, devs: [8 + i, 8 + i], ...o })));
// Repeatable draw (mulberry32) and log-normal time, as task time usually is.
function sorteio(semente) { let a = semente; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const logNormal = (r, mediana, s) => mediana * Math.exp(s * Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()));

test("profile sums per stage, separates fix, includes check and removes owner wait and queue", () => {
  const p = perfilDoCard(card(), [
    ev("etapa", 0, { etapa: "grill" }), ev("pergunta", 2, { id: "p" }), ev("resposta", 22, { id: "p" }), gasto("grill", 25, 25), // 20 min are the owner's
    ev("aprovado", 200), ev("etapa", 300, { etapa: "dev" }), gasto("dev", 310, 10), ev("checagem", 316, { ok: true }), ev("entregas", 316, { de: 0, ate: 1, total: 1 }),
    ev("etapa", 316, { etapa: "qa" }), gasto("qa", 320, 4), ev("volta", 320, { origem: "qa" }), ev("etapa", 400, { etapa: "dev" }), gasto("dev", 403, 3), ev("checagem", 404, { ok: true }),
    ev("etapa", 404, { etapa: "qa" }), gasto("qa", 406, 2), gasto("resposta", 407, 1), ev("pr", 407), gasto("dev", 900, 50),
  ]);
  assert.deepEqual(p.ms, { grill: 5 * MIN, dev: 16 * MIN, qa: 6 * MIN });
  assert.equal(p.conserto, 4 * MIN);
  assert.deepEqual([p.partes, p.nivel, p.repo], [1, "normal", "a/b"]);
  assert.equal(perfilDoCard(card(), [ev("etapa", 0, { etapa: "dev" })]), null, "sem PR não terminou");
  assert.equal(perfilDoCard(card(), [ev("pr", 0)]), null, "sem gasto não há o que aprender");
});

test("work between two instants: only what ended within, per stage, with check and without owner wait; open card counts too", () => {
  const eventos = [ev("etapa", 0, { etapa: "grill" }), ev("pergunta", 2, { id: "p" }), ev("resposta", 22, { id: "p" }), gasto("grill", 25, 25), ev("etapa", 30, { etapa: "dev" }), gasto("dev", 40, 10), ev("checagem", 46), gasto("resposta", 47, 1), gasto("dev", 90, 5)];
  const entre = (a, b) => trabalhoPorEtapa(eventos, { de: em(a).getTime(), ate: em(b).getTime() });
  assert.deepEqual(entre(0, 100), { grill: 5 * MIN, dev: 21 * MIN });
  assert.deepEqual(entre(41, 100), { dev: 11 * MIN });
  assert.deepEqual(entre(100, 200), {});
});

test("little history: invents no minutes, says short, medium or long; card without decided level, nothing", () => {
  const ver = (c, partes = null, historico = varios(MINIMO_DE_PARECIDOS - 1)) => tempoDoCard({ card: card(c), eventos: [], ligadas: LIGADAS, partes, historico, agora: T0 });
  assert.deepEqual(ver({ nivel: "rapida" }), { tipo: "tamanho", tamanho: "curta" });
  assert.deepEqual(ver({}, 3), { tipo: "tamanho", tamanho: "media" });
  assert.deepEqual(ver({}, 6), { tipo: "tamanho", tamanho: "longa" });
  assert.deepEqual(ver({ nivel: "cuidadosa" }, 3), { tipo: "tamanho", tamanho: "longa" });
  assert.deepEqual(ver({ tamanho: "pequeno" }), { tipo: "tamanho", tamanho: "curta" });
  assert.deepEqual(ver({}, 3, varios(20, { nivel: "cuidadosa" })), { tipo: "tamanho", tamanho: "media" }, "outro nível não conta");
  assert.equal(ver({ nivel: null, estado: "grill", etapa: "grill" }), null);
  for (const estado of ["pr-pronta", "conferir", "feito", "cancelado", "travou"]) assert.equal(ver({ estado }), null, estado);
});

test("with history: range in minutes shrinking with work done; queue and owner wait do not count", () => {
  const historico = varios(12);
  const ver = (c, eventos, agora) => tempoDoCard({ card: card(c), eventos, ligadas: LIGADAS, partes: 2, historico, agora: +em(agora) });
  const inicio = [ev("etapa", 0, { etapa: "dev" })];
  const a = ver({}, inicio, 0);
  assert.equal(a.tipo, "faixa"); assert.equal(a.cards, 12);
  assert.ok(a.min < a.max && a.min >= 20 && a.max <= 60, JSON.stringify(a));
  const b = ver({ subcard: 1 }, [...inicio, gasto("dev", 10, 10), ev("entregas", 10, { de: 0, ate: 1, total: 2 }), ev("etapa", 10, { etapa: "dev" })], 10);
  assert.ok(b.max < a.max && b.min < a.min, "um ticket pronto");
  const parado = [...inicio, gasto("dev", 5, 5)];
  assert.deepEqual(ver({ estado: "na-fila" }, parado, 6), ver({ estado: "na-fila" }, parado, 600), "na fila o tempo não passa");
  const perguntou = [...inicio, ev("pergunta", 5, { id: "p" })];
  assert.deepEqual(ver({}, perguntou, 6), ver({}, perguntou, 600), "esperando o dono também não");
  assert.ok(ver({}, inicio, 8).max <= a.max, "o que já passou desconta");
});

test("past range: it adjusts and never reaches zero", () => {
  const historico = varios(12);
  const ver = (min) => tempoDoCard({ card: card({ etapa: "review" }), eventos: [ev("etapa", 0, { etapa: "review" })], ligadas: LIGADAS, partes: 2, historico, agora: +em(min) });
  assert.ok(ver(3).min >= 1);
  assert.ok(ver(60).min >= 10 && ver(60).max >= ver(60).min, JSON.stringify(ver(60)));
  assert.ok(ver(200).max > ver(60).max);
});

test("returned: what is left is a fix and checks again; two stages together count longest", () => {
  const historico = varios(12, { conserto: 6 });
  const eventos = [ev("etapa", 0, { etapa: "review" }), gasto("review", 4, 4), ev("volta", 4, { origem: "review" }), ev("etapa", 4, { etapa: "dev" })];
  const r = tempoDoCard({ card: card({ subcard: 1 }), eventos, ligadas: LIGADAS, partes: 2, historico, agora: +em(4) });
  assert.ok(r.min >= 15 && r.max <= 25, `6 + 8 + 4 = 18: ${JSON.stringify(r)}`);
  const juntas = (c) => (c.etapa === "dev" ? ["qa", "review"] : c.etapa === "review" ? "pr" : seguinte(c, LIGADAS));
  const x = tempoDoCard({ card: card({ subcard: 1 }), eventos, ligadas: LIGADAS, partes: 2, historico, agora: +em(4), proxima: juntas });
  assert.ok(x.max < r.max, JSON.stringify(x));
});

test("real review: together count longest; one after other sum both, and time of one not deducted from other", () => {
  const ligadas = { ...LIGADAS, seguranca: true }, historico = varios(12).map((p) => ({ ...p, ms: { ...p.ms, review: 10 * MIN, seguranca: 10 * MIN, qa: 8 * MIN } }));
  const ver = (eventos, agora, etapa = "review") => tempoDoCard({ card: card({ etapa }), eventos, ligadas, partes: 2, historico, agora: +em(agora) });
  const juntas = [ev("etapa", 0, { etapa: "review", despacho: "a" }), ev("etapa", 0, { etapa: "seguranca", despacho: "a" })];
  const separadas = [ev("etapa", 0, { etapa: "review", despacho: "a", depois: ["seguranca"] })];
  assert.deepEqual([ver(juntas, 0).min, ver(juntas, 0).max], [15, 20], "10 + 8 + 1 da PR = 19");
  assert.deepEqual([ver(separadas, 0).min, ver(separadas, 0).max], [25, 30], "10 + 10 + 8 + 1 = 29");
  const fechou = [...separadas, gasto("review", 10, 10), ev("review", 10), ev("etapa", 10, { etapa: "seguranca", despacho: "a" })];
  assert.deepEqual([ver(fechou, 10).min, ver(fechou, 10).max], [15, 20], "a Segurança só começou: 10 + 8 + 1");
  const umaFechou = [...juntas, gasto("review", 6, 6), ev("review", 6)];
  assert.deepEqual([ver(umaFechou, 6).min, ver(umaFechou, 6).max], [10, 15], "a Segurança já rodou 6: 4 + 8 + 1 = 13");
});

test("similar: level required; repo, model and size only narrow while enough remain", () => {
  const h = [...varios(8), ...varios(8, { repo: "x/y" }), ...varios(3, { modelo: "outro" }), ...varios(9, { nivel: "rapida" })];
  assert.equal(parecidos(h, { nivel: "normal", repo: "a/b", modelo: "claude-code", partes: 2 }).length, 8);
  assert.equal(parecidos(h, { nivel: "normal", repo: "novo/repo", modelo: "claude-code", partes: 2 }).length, 16);
  assert.equal(parecidos(h, { nivel: "cuidadosa" }).length, 0);
});

test("weights: initial without history; median with it; only what ended before card was born counts", () => {
  assert.deepEqual(pesosDe([], { nivel: "normal" }), PESOS);
  const h = varios(9);
  assert.equal(pesosDe(h, { nivel: "normal", antesDe: em(10_000) }).dev, 24 * MIN);
  assert.equal(pesosDe(h, { nivel: "normal", antesDe: em(10_000) }).seguranca, PESOS.seguranca);
  assert.deepEqual(pesosDe(h, { nivel: "normal", antesDe: em(-1) }), PESOS);
});

test("measure-time.mjs: only reads, in transaction database refuses writes to", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  for (let i = 0; i < 9; i++) {
    const { eventos } = historia({ inicio: i * 1000, devs: [8 + i, 8] });
    const { rows: [{ numero }] } = await banco.consultar("insert into esteira_cards (agente, pessoa, titulo, pedido, conversa, nivel, estado, etapa) values ('dev', 'x', 'Segredo do cliente', 'p', gen_random_uuid(), 'normal', 'feito', 'review') returning numero");
    for (const e of eventos) await banco.consultar("insert into esteira_eventos (card, tipo, dados, quando) values ($1, $2, $3, $4)", [numero, e.tipo, JSON.stringify(e.dados), e.quando]);
  }
  const linhas = [];
  await medir(banco, { dizer: (l) => linhas.push(l) });
  const texto = linhas.join("\n");
  assert.match(texto, /9 cards terminados/); assert.match(texto, /dentro da faixa/); assert.doesNotMatch(texto, /Segredo/);
  await assert.rejects(soLeitura(banco, (q) => q.consultar("delete from esteira_eventos")), /read-only/);
});

test("honesty: leaving one out, range hits near promised 80%", () => {
  const r = sorteio(7);
  const lista = Array.from({ length: 80 }, (_, i) => historia({
    numero: i + 1, inicio: i * 5000, repo: r() < 0.5 ? "a/b" : "c/d", grill: logNormal(r, 4, 0.4), produto: logNormal(r, 5, 0.4),
    devs: Array.from({ length: 1 + Math.floor(r() * 4) }, () => logNormal(r, 12, 0.5)), qa: logNormal(r, 9, 0.4), review: logNormal(r, 5, 0.4), conserto: r() < 0.3 ? logNormal(r, 8, 0.5) : 0,
  }));
  const m = deixarUmDeFora(lista, { ligadas: LIGADAS });
  assert.equal(m.cards, 80); assert.equal(m.semFaixa, 0);
  assert.ok(m.acerto >= 0.7 && m.acerto <= 0.95, `acerto ${m.acerto}`);
  // With today's 12, split in three levels, almost nothing gets a range: that is right.
  const poucos = deixarUmDeFora(lista.slice(0, 12).map((h, i) => ({ ...h, card: { ...h.card, nivel: ["rapida", "normal", "cuidadosa"][i % 3] } })), { ligadas: LIGADAS });
  assert.equal(poucos.pontos, 0); assert.ok(poucos.semFaixa > 0); assert.equal(poucos.acerto, null);
});

test("heavy turn: the wait before the check, before QA and inside Dev leaves the work, the spend and the forecast as they were without it", () => {
  const sem = [ev("etapa", 0, { etapa: "dev" }), gasto("dev", 10, 10), ev("checagem", 14), ev("entregas", 14, { de: 0, ate: 1, total: 2 }), ev("etapa", 14, { etapa: "dev" }), gasto("dev", 24, 10), ev("checagem", 28), ev("etapa", 28, { etapa: "qa" }), gasto("qa", 36, 8), ev("pr", 36)];
  // The same task, waiting 50 min before the check, 20 inside the Dev's process and 5 before QA.
  const com = [ev("etapa", 0, { etapa: "dev" }), gasto("dev", 10, 10), ev(ESPEROU, 10, { motivo: "vez" }), ev(ESPEROU, 40, { motivo: "folga" }), ev(SAIU, 60, { chegou: true }), ev("checagem", 64), ev("entregas", 64, { de: 0, ate: 1, total: 2 }),
    ev("etapa", 64, { etapa: "dev" }), ev(ESPEROU, 68, { motivo: "folga" }), ev(SAIU, 88, { chegou: true }), gasto("dev", 94, 30), ev("checagem", 98), ev("etapa", 98, { etapa: "qa" }), ev(ESPEROU, 98, { motivo: "vez" }), ev(SAIU, 103, { chegou: true }), gasto("qa", 111, 8), ev("pr", 111)];
  const { fim: _, ...comEspera } = perfilDoCard(card(), com), { fim: __, ...semEspera } = perfilDoCard(card(), sem);
  assert.deepEqual(comEspera, semEspera);
  assert.deepEqual(perfilDoCard(card(), com).ms, { dev: 28 * MIN, qa: 8 * MIN });
  assert.deepEqual(gastosSemEspera(com).map((g) => g.ms / MIN), [10, 10, 8]);
  assert.deepEqual(gastosSemEspera(sem), sem.filter((e) => e.tipo === "gasto").map((e) => e.dados));
  const tempo = (eventos, agora) => tempoDoCard({ card: card(), eventos, ligadas: LIGADAS, partes: 2, historico: varios(12), agora: +em(agora) });
  const aberta = com.slice(0, 3);
  assert.deepEqual(tempo(aberta, 11), tempo(aberta, 300), "waiting, the forecast does not move");
  assert.deepEqual(tempo(com.slice(0, 7), 64), tempo(sem.slice(0, 4), 14));
});

test("heavy turn: a wait left open ends on the crash, Stop, cancel or next stage; a second reason is the same wait", () => {
  const espera = (...depois) => esperasDaVez([ev(ESPEROU, 5, { motivo: "vez" }), ...depois], +em(90)).map((p) => p.map((x) => (x - T0) / MIN));
  for (const tipo of ["recuperado", "parado", "cancelado", "etapa", "travou", "limite"]) assert.deepEqual(espera(ev(tipo, 9), ev(SAIU, 20, { chegou: false })), [[5, 9]], tipo);
  assert.deepEqual(espera(ev(ESPEROU, 7, { motivo: "folga" }), gasto("resposta", 8, 1), ev(SAIU, 12, { chegou: true })), [[5, 12]]);
  assert.deepEqual(espera(), [[5, 90]], "still waiting");
  assert.deepEqual(esperasDaVez([ev(SAIU, 3, { chegou: true }), ev("etapa", 4)], +em(90)), []);
});
