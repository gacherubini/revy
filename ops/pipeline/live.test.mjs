import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { criarCard, evento, eventos } from "./cards.mjs";
import { criarNoAr } from "./live.mjs";

const REPO = "gustavocardoso/x";
const C1 = "1".repeat(40), C2 = "2".repeat(40);
const novo = (banco) => criarCard(banco, { agente: "dev", pessoa: "gustavo", repo: REPO, projeto: "x", titulo: "Botão", pedido: "P", conversa: randomUUID() });
const entrou = (banco, card, commit = C1, extra = {}) => evento(banco, card.numero, "entrou", { commit, repo: REPO, por: "pr", ...extra });
const linhas = async (banco, card) => (await eventos(banco, card.numero)).filter((e) => e.tipo === "andamento").map((e) => e.dados.texto);
const noArDe = async (banco, card) => (await eventos(banco, card.numero)).filter((e) => e.tipo === "no-ar").map((e) => e.dados);

// `fase` is what the deploy reader would say now; `repo` the engine's.
function montar(banco, { telegramFalha = false, repoDoMotor = REPO } = {}) {
  const m = { fase: { fase: "na-main" }, ditos: [], agora: Date.parse("2026-12-13T17:00:00Z") };
  const deploy = { situacao: async () => m.fase, repo: async () => repoDoMotor };
  const avisos = { dizer: async (texto, conversa) => { m.ditos.push(texto); return telegramFalha ? { erro: "fora" } : { enviado: true, conversa }; } };
  const novoNoAr = () => criarNoAr({ banco, deploy, avisos, agora: () => m.agora, segredos: () => ["segredo-muito-longo-123"] });
  m.noAr = novoNoAr();
  m.reiniciar = () => { m.noAr = novoNoAr(); };
  return m;
}

test("whole sequence to no-ar, one line per phase, Telegram only at end", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(banco);
  const card = await novo(banco);
  await entrou(banco, card);
  await m.noAr.olhar(); await m.noAr.olhar();
  assert.deepEqual(await linhas(banco, card), ["Entrou na main."]);
  m.fase = { fase: "segurando", sha: C1, sobeAs: new Date("2026-12-13T17:10:00Z") };
  await m.noAr.olhar(); await m.noAr.olhar();
  m.fase = { fase: "segurando", sha: C2, sobeAs: new Date("2026-12-13T17:16:00Z") };
  await m.noAr.olhar();
  m.fase = { fase: "esperando-conversa" };
  await m.noAr.olhar();
  m.fase = { fase: "subindo" };
  await m.noAr.olhar(); await m.noAr.olhar();
  assert.deepEqual(m.ditos, []);
  m.fase = { fase: "no-ar", quando: new Date("2026-12-13T17:17:00Z") };
  await m.noAr.olhar(); await m.noAr.olhar();
  assert.deepEqual(await linhas(banco, card), [
    "Entrou na main.", "Sobe às 14:10.", "Entrou outra mudança. Agora sobe às 14:16.",
    "Esperando outra conversa terminar para subir.", "Subindo agora.", "Está no ar.",
  ]);
  assert.deepEqual(await noArDe(banco, card), [{ commit: C1, quando: "2026-12-13T17:17:00.000Z", entrou: (await eventos(banco, card.numero)).find((e) => e.tipo === "entrou").id }]);
  assert.deepEqual(m.ditos, ["Está no ar: Botão"]);
});

test("waiting tests, red and not run: one line per sha, without Telegram (alert is deploy's)", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(banco), card = await novo(banco);
  await entrou(banco, card);
  for (const fase of ["esperando-testes", "testes-falharam", "testes-nao-rodaram", "voltou"]) { m.fase = { fase, sha: C1 }; await m.noAr.olhar(); await m.noAr.olhar(); }
  assert.deepEqual(await linhas(banco, card), [
    "Entrou na main.", "Esperando os testes para subir.", "Os testes falharam e não subiu. O que estava no ar continua.",
    "Os testes não rodaram e não subiu. O que estava no ar continua.", "Subiu, mas não ficou de pé. Voltei para a versão anterior.",
  ]);
  assert.deepEqual(m.ditos, []);
});

test("after Publicar agora: Subindo agora and Está no ar, once each, without another Sobe às", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(banco);
  const card = await novo(banco);
  await entrou(banco, card);
  m.fase = { fase: "segurando", sha: C1, sobeAs: new Date("2026-12-13T17:10:00Z") };
  await m.noAr.olhar();
  // What the dashboard route writes on click; with request recorded the reader starts saying "subindo".
  await evento(banco, card.numero, "andamento", { chave: `publicar:${C1}`, texto: "Publicando agora, pedido do dono." });
  m.fase = { fase: "subindo" };
  await m.noAr.olhar(); await m.noAr.olhar();
  m.fase = { fase: "no-ar", quando: new Date("2026-12-13T17:02:00Z") };
  await m.noAr.olhar(); await m.noAr.olhar();
  assert.deepEqual(await linhas(banco, card), ["Entrou na main.", "Sobe às 14:10.", "Publicando agora, pedido do dono.", "Subindo agora.", "Está no ar."]);
});

test("restart midway: new instance with same database repeats no line or notice", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(banco);
  const card = await novo(banco);
  await entrou(banco, card);
  m.fase = { fase: "segurando", sha: C1, sobeAs: new Date("2026-12-13T17:10:00Z") };
  await m.noAr.olhar();
  m.reiniciar();
  await m.noAr.olhar();
  assert.deepEqual(await linhas(banco, card), ["Entrou na main.", "Sobe às 14:10."]);
  m.fase = { fase: "no-ar", quando: new Date("2026-12-13T17:11:00Z") };
  await m.noAr.olhar();
  m.reiniciar();
  await m.noAr.olhar();
  assert.deepEqual(m.ditos, ["Está no ar: Botão"]);
  assert.equal((await noArDe(banco, card)).length, 1);
  assert.equal((await linhas(banco, card)).filter((l) => l === "Está no ar.").length, 1);
});

test("service not back warns, card stays waiting, and next good deploy releases", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(banco);
  const card = await novo(banco);
  await entrou(banco, card);
  m.fase = { fase: "caido", servicos: ["gateway"] };
  await m.noAr.olhar(); await m.noAr.olhar();
  assert.deepEqual(m.ditos, ["Botão: subiu, mas o gateway não voltou."]);
  assert.equal((await noArDe(banco, card)).length, 0);
  m.fase = { fase: "no-ar", quando: new Date("2026-12-13T17:30:00Z") };
  await m.noAr.olhar();
  assert.deepEqual(await linhas(banco, card), ["Entrou na main.", "Subiu, mas o gateway não voltou.", "Está no ar."]);
  assert.equal(m.ditos.length, 2);
});

test("failed deploy: masked reason in line and Telegram, once; then good", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(banco);
  const card = await novo(banco);
  await entrou(banco, card);
  m.fase = { fase: "falhou", motivo: "npm ci falhou: token segredo-muito-longo-123" };
  await m.noAr.olhar(); await m.noAr.olhar();
  const l = await linhas(banco, card);
  assert.equal(l.length, 2);
  assert.match(l[1], /^Não subiu: npm ci falhou: token .*\. O que estava no ar continua\.$/);
  assert.doesNotMatch(l[1], /segredo-muito-longo-123/);
  assert.equal(m.ditos.length, 1);
  assert.match(m.ditos[0], /^Não subiu: Botão: npm ci falhou/);
  assert.doesNotMatch(m.ditos[0], /segredo-muito-longo-123/);
});

test("other repo: only 'Entrou na main de <repo>.', without waiting deploy or Telegram", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(banco, { repoDoMotor: "gustavocardoso/brain-motor" });
  const card = await novo(banco);
  await entrou(banco, card, C1, { repo: "acme/site" });
  m.fase = { fase: "no-ar", quando: new Date() };
  await m.noAr.olhar(); await m.noAr.olhar();
  assert.deepEqual(await linhas(banco, card), ["Entrou na main de acme/site."]);
  assert.deepEqual(m.ditos, []);
  assert.equal((await noArDe(banco, card)).length, 0);
});

test("two entrou on same card each wait own", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(banco);
  const card = await novo(banco);
  await entrou(banco, card, C1);
  const porCommit = { [C1]: { fase: "no-ar", quando: new Date("2026-12-13T17:05:00Z") }, [C2]: { fase: "na-main" } };
  const deploy = { situacao: async (c) => porCommit[c], repo: async () => REPO };
  const noAr = criarNoAr({ banco, deploy, avisos: { dizer: async (x) => { m.ditos.push(x); return { enviado: true }; } }, agora: () => m.agora, segredos: () => [] });
  await noAr.olhar();
  await entrou(banco, card, C2);
  await noAr.olhar();
  assert.equal((await noArDe(banco, card)).length, 1);
  porCommit[C2] = { fase: "no-ar", quando: new Date("2026-12-13T17:20:00Z") };
  await noAr.olhar(); await noAr.olhar();
  const finais = await noArDe(banco, card);
  assert.deepEqual(finais.map((f) => f.commit), [C1, C2]);
  assert.equal(m.ditos.length, 2);
  assert.deepEqual((await linhas(banco, card)).filter((l) => l === "Está no ar."), ["Está no ar.", "Está no ar."]);
});

test("failing Telegram does not block event or line", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(banco, { telegramFalha: true });
  const card = await novo(banco);
  await entrou(banco, card);
  m.fase = { fase: "no-ar", quando: new Date("2026-12-13T17:05:00Z") };
  await m.noAr.olhar();
  assert.equal((await noArDe(banco, card)).length, 1);
  assert.ok((await linhas(banco, card)).includes("Está no ar."));
});

test("estavel channel: line says goes up next version; wait vanishes when version goes up", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(banco);
  const card = await novo(banco);
  await entrou(banco, card);
  m.fase = { fase: "proxima-versao" };
  await m.noAr.olhar(); await m.noAr.olhar();
  assert.deepEqual(await linhas(banco, card), ["Entrou na main. Sobe na próxima versão."]);
  m.fase = { fase: "no-ar", quando: new Date("2026-12-14T10:00:00Z") };
  await m.noAr.olhar();
  assert.equal((await noArDe(banco, card)).length, 1);
});

test("broken reader does not take down look or other cards", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const a = await novo(banco), b = await novo(banco);
  await entrou(banco, a, C1); await entrou(banco, b, C2);
  const deploy = { situacao: async (c) => { if (c === C1) throw new Error("git sumiu"); return { fase: "no-ar", quando: new Date("2026-12-13T17:05:00Z") }; }, repo: async () => REPO };
  const noAr = criarNoAr({ banco, deploy, avisos: { dizer: async () => ({ enviado: true }) }, agora: () => Date.parse("2026-12-13T17:00:00Z"), segredos: () => [] });
  await noAr.olhar();
  assert.equal((await noArDe(banco, b)).length, 1);
  assert.equal((await noArDe(banco, a)).length, 0);
});
