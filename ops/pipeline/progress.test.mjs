// Card progress: only work done, never decreases, 100 only with PR ready; the now sentence, mode and count.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PESOS, caminhoDoCard, contagemDosCards, emAndamento, modoDoCard, progressoDoCard, proximasEtapas } from "./progress.mjs";

import { seguinte } from "./stages.mjs";
import { motivoDaEspera } from "./place.mjs";
import { ESPEROU, FRASE_DA_ESPERA, SAIU } from "./heavy-turn.mjs";

const LIGADAS = { grill: true, produto: true, design: true, dev: true, qa: true, review: true, seguranca: false };
const card = (o = {}) => ({ numero: 1, nivel: "normal", tamanho: "medio", tipo: "feature", tela: false, estado: "fazendo", etapa: "dev", subcard: 0, pr: null, ...o });
const ev = (tipo, dados = {}) => ({ tipo, dados });
const etapa = (e) => ev("etapa", { etapa: e, nova: true });
const lote = (de, ate, total) => ev("entregas", { de, ate, total });
const ver = (c, eventos, o = {}) => progressoDoCard({ card: c, eventos, ligadas: LIGADAS, partes: 4, ...o });
// The coming order: Review and Security together, then QA.
const ordemNova = (c, ligadas) => {
  if (c.etapa === "dev") return ["review", "seguranca"];
  if (c.etapa === "review" || c.etapa === "seguranca") return "qa";
  if (c.etapa === "qa") return "pr";
  return seguinte(c, ligadas);
};

test("path comes from order function: today's, rapid and new with two stages together", () => {
  assert.deepEqual(caminhoDoCard(card(), LIGADAS), [["grill"], ["produto"], ["aprovacao"], ["dev"], ["review"], ["qa"], ["pr"]]);
  assert.deepEqual(caminhoDoCard(card(), { ...LIGADAS, seguranca: true }).slice(3), [["dev"], ["review", "seguranca"], ["qa"], ["pr"]]);
  assert.deepEqual(caminhoDoCard(card({ nivel: "rapida" }), LIGADAS), [["grill"], ["dev"], ["review"], ["pr"]]);
  assert.deepEqual(caminhoDoCard(card({ tela: true }), { ...LIGADAS, qa: false }).flat(), ["grill", "produto", "design", "aprovacao", "dev", "review", "pr"]);
  assert.deepEqual(caminhoDoCard(card(), LIGADAS, ordemNova), [["grill"], ["produto"], ["aprovacao"], ["dev"], ["review", "seguranca"], ["qa"], ["pr"]]);
  assert.deepEqual(caminhoDoCard(card(), LIGADAS, () => "dev").flat(), ["grill", "dev", "pr"], "ordem que dá volta não prende");
});

test("review pair: next says Review only, and Security enters along when card needs it", () => {
  const deLa = {
    seguinte: (c, l) => (c.etapa === "dev" ? "review" : c.etapa === "review" || c.etapa === "seguranca" ? "qa" : c.etapa === "qa" ? "pr" : seguinte(c, l)),
    DA_REVISAO: ["review", "seguranca"], precisa: (c, e) => e !== "seguranca" || c.nivel === "cuidadosa",
  };
  const proxima = (c, l) => proximasEtapas(c, l, deLa);
  assert.deepEqual(caminhoDoCard(card({ nivel: "cuidadosa" }), LIGADAS, proxima).slice(3), [["dev"], ["review", "seguranca"], ["qa"], ["pr"]]);
  assert.deepEqual(caminhoDoCard(card(), LIGADAS, proxima).slice(3), [["dev"], ["review"], ["qa"], ["pr"]]);
});

test("walks stages and tickets; clock changes nothing; 100 only with PR ready", () => {
  const passos = [[etapa("grill"), "grill"], [ev("concluida", { etapa: "grill" })], [etapa("produto"), "produto"], [ev("concluida", { etapa: "produto" })], [etapa("dev"), "dev"],
    [lote(0, 1, 4)], [lote(1, 3, 4)], [lote(3, 4, 4)], [etapa("qa"), "qa"], [ev("qa")], [etapa("review"), "review"], [ev("review")]];
  const lidos = [], pcts = [];
  let agora = "grill";
  for (const [e, muda] of passos) { lidos.push(e); agora = muda ?? agora; pcts.push(ver(card({ etapa: agora }), lidos).pct); }
  assert.equal(pcts[0], 0);
  assert.deepEqual(pcts, [...pcts].sort((a, b) => a - b));
  assert.ok(pcts[5] > pcts[4] && pcts[6] > pcts[5] && pcts[9] > pcts[8] && pcts[11] > pcts[10], pcts.join());
  assert.ok(pcts.at(-1) < 100);
  assert.equal(ver(card({ etapa: "pr" }), lidos).pct, pcts.at(-1), "abrindo a PR ainda não é 100");
  for (const estado of ["pr-pronta", "conferir", "feito"]) assert.equal(ver(card({ estado, etapa: "review" }), lidos).pct, 100, estado);
});

test("returned by review: stays where was, fixing; Dev own red check is not correction", () => {
  const ate = [ev("concluida", { etapa: "grill" }), ev("concluida", { etapa: "produto" }), etapa("dev"), lote(0, 4, 4), etapa("qa"), ev("qa"), etapa("review")];
  const antes = ver(card({ etapa: "review" }), ate);
  assert.equal(antes.corrigindo, false);
  const volta = [...ate, ev("barrou", { etapa: "review", barrou: true }), ev("volta", { origem: "review" })];
  const depois = ver(card({ etapa: "dev", subcard: 3 }), volta);
  assert.deepEqual(depois, { pct: antes.pct, corrigindo: true, frase: "Corrigindo o que a revisão achou" });
  assert.equal(ver(card({ etapa: "dev", subcard: 3 }), [...volta, etapa("dev"), ev("volta", { origem: "checagem" })]).corrigindo, true, "a checagem vermelha no meio não apaga a revisão");
  assert.equal(ver(card({ etapa: "dev" }), [...ate, ev("volta", { origem: "review", conferentes: ["seguranca"] })]).frase, "Corrigindo o que a segurança achou");
  const denovo = ver(card({ etapa: "qa" }), [...volta, etapa("dev"), lote(3, 4, 4), etapa("qa")]);
  assert.deepEqual([denovo.pct, denovo.corrigindo], [antes.pct, false]);
  assert.equal(ver(card(), [etapa("dev"), ev("volta", { origem: "checagem" })]).corrigindo, false);
});

test("never decreases: rising level, growing plan and each level weights", () => {
  const rapida = card({ nivel: "rapida", etapa: "review" });
  const lidos = [ev("concluida", { etapa: "grill" }), etapa("dev"), lote(0, 1, 1), etapa("review")];
  const antes = ver(rapida, lidos, { partes: null }).pct;
  const subiu = [...lidos, ev("nivel", { de: "rapida", para: "cuidadosa", por: "sensivel", arquivos: ["login.mjs"] })];
  assert.equal(ver({ ...rapida, nivel: "cuidadosa" }, subiu, { partes: null }).pct, antes);
  const dois = [etapa("dev"), lote(0, 2, 4)];
  assert.equal(ver(card(), dois, { partes: 9 }).pct, ver(card(), dois, { partes: 4 }).pct);
});

test("never decreases: drawn cards, event by event, with round, rising level and both orders", () => {
  let semente = 3;
  const r = (n) => { semente = (semente * 48271) % 2147483647; return semente % n; };
  for (let caso = 0; caso < 300; caso++) {
    const total = 1 + r(6), proxima = r(2) ? ordemNova : seguinte, ligadas = { ...LIGADAS, seguranca: proxima === ordemNova };
    const c = card({ nivel: ["rapida", "normal", "cuidadosa"][r(3)], tela: r(2) === 1 }), lidos = [];
    let maior = 0;
    const passo = (e, muda = {}) => {
      lidos.push(e); Object.assign(c, muda);
      const { pct } = progressoDoCard({ card: c, eventos: lidos, ligadas, partes: total, proxima });
      assert.ok(pct >= maior && pct < 100, `caso ${caso}: ${maior} -> ${pct} em ${JSON.stringify(e)}`);
      maior = pct;
    };
    const conferir = () => caminhoDoCard(c, ligadas, proxima).flat().filter((e) => ["qa", "review", "seguranca"].includes(e));
    for (const e of caminhoDoCard(c, ligadas, proxima).flat().filter((x) => ["grill", "produto", "design"].includes(x))) { passo(etapa(e), { etapa: e }); passo(ev("concluida", { etapa: e })); }
    for (let i = 0; i < total; i++) { passo(etapa("dev"), { etapa: "dev" }); if (!r(4)) passo(ev("volta", { origem: "checagem" })); passo(lote(i, i + 1, total), { subcard: i }); }
    for (let volta = 0; volta < 3; volta++) for (const e of conferir()) {
      passo(etapa(e), { etapa: e });
      if (!r(3)) { passo(ev("volta", { origem: e }), { etapa: "dev" }); if (c.nivel !== "cuidadosa") passo(ev("nivel", { de: c.nivel, para: "cuidadosa", por: "sensivel" }), { nivel: "cuidadosa" }); passo(etapa("dev")); passo(lote(total - 1, total, total)); break; }
      passo(ev(e));
    }
  }
});

test("never decreases: turning stages on or off in Settings mid card counts only next stage, and does not pull bar back", () => {
  const sem = ["grill", "produto", "design", "dev", "qa", "review"], com = [...sem, "seguranca"];
  const comeco = (e, ligadas) => ev("etapa", { etapa: e, nova: true, ligadas });
  const passos = [[comeco("grill", sem), "grill"], [ev("concluida", { etapa: "grill" })], [comeco("produto", sem), "produto"], [ev("concluida", { etapa: "produto" })], [comeco("dev", sem), "dev"],
    [lote(0, 2, 4)], [lote(2, 4, 4)], [comeco("review", com), "review"], [ev("review")], [comeco("seguranca", com), "seguranca"], [ev("seguranca")], [comeco("qa", com), "qa"], [ev("qa")]];
  const lidos = [];
  let agora = "grill", maior = 0;
  for (const [e, muda] of passos) {
    lidos.push(e); agora = muda ?? agora;
    // Screen rereads card with Security off, on and off again, between two events.
    for (const seguranca of [false, true, false]) {
      const { pct } = ver(card({ etapa: agora }), lidos, { ligadas: { ...LIGADAS, seguranca } });
      assert.ok(pct >= maior && pct < 100, `${maior} -> ${pct} em ${JSON.stringify(e)}, segurança ${seguranca}`);
      maior = pct;
    }
  }
  assert.ok(maior > 90, String(maior));
});

test("never decreases: rewritten plan shrinking and growing again", () => {
  const lidos = [etapa("dev"), lote(0, 2, 4)];
  const pcts = [4, 3, 4, 9].map((partes) => ver(card(), lidos, { partes }).pct);
  assert.deepEqual(pcts, [...pcts].sort((a, b) => a - b));
});

test("after PR: failed CI and owner request stay at 100, with right sentence", () => {
  const lidos = [etapa("dev"), lote(0, 4, 4), etapa("qa"), ev("qa"), etapa("review"), ev("review"), ev("pr", { pr: "x" })];
  const ci = ver(card({ pr: "x" }), [...lidos, ev("volta", { origem: "ci" })]);
  assert.deepEqual(ci, { pct: 100, corrigindo: true, frase: "Corrigindo o teste que falhou no GitHub" });
  const pedido = [...lidos, ev("volta", { origem: "dono", de: "pr-pronta", ids: ["a"] })];
  assert.deepEqual(ver(card({ pr: "x" }), pedido, { respondendo: true }), { pct: 100, corrigindo: false, frase: "Respondendo você" });
  assert.deepEqual(ver(card({ pr: "x" }), pedido), { pct: 100, corrigindo: true, frase: "Fazendo o que você pediu" });
});

test("sentence says plan part, stage, two together and who waits whom", () => {
  const frase = (c, eventos = [], o) => ver(card(c), eventos, o).frase;
  assert.equal(frase({}, [etapa("dev"), lote(0, 1, 4)]), "Escrevendo o código, parte 2 de 4");
  assert.equal(frase({}, [etapa("dev")], { partes: null }), "Escrevendo o código");
  assert.equal(frase({}, [etapa("dev"), lote(0, 1, 4)], { fase: "testes" }), "Rodando os testes");
  assert.equal(frase({ etapa: "review" }, [etapa("dev"), etapa("review"), etapa("seguranca")]), "Revisando o código e a segurança");
  assert.equal(frase({ etapa: "review" }, [etapa("dev"), etapa("review"), etapa("seguranca"), ev("seguranca")]), "Revisando o código");
  assert.equal(frase({ etapa: "review" }, [etapa("dev"), etapa("review"), etapa("seguranca"), ev("reprovou", { etapa: "review" })]), "Conferindo a segurança", "o Review fechou e a Segurança segue");
  assert.equal(frase({ etapa: "seguranca" }, [etapa("seguranca")]), "Conferindo a segurança");
  assert.equal(frase({ etapa: "qa" }, [etapa("qa")]), "Testando como um usuário");
  assert.equal(frase({ etapa: "grill", estado: "grill" }), "Entendendo o pedido");
  assert.equal(frase({ etapa: "grill", estado: "grill" }, [], { pergunta: true }), "Esperando a sua resposta");
  assert.equal(frase({ etapa: "aprovacao", estado: "spec-para-aprovar" }), "Plano pronto, esperando você aprovar");
  assert.equal(frase({ estado: "na-fila" }), "Na fila");
  assert.equal(frase({ estado: "na-fila", motivo: motivoDaEspera(12) }), "Esperando o card 12 terminar: os dois mexem nos mesmos arquivos.");
  assert.equal(frase({ estado: "na-fila", retomarEm: "2030-01-01T00:00:00Z" }, [], { agora: Date.parse("2029-12-31T00:00:00Z") }), "Esperando o limite de uso voltar");
  assert.equal(frase({ estado: "travou" }), "Travou e precisa de você");
  assert.equal(frase({ estado: "travou" }, [], { parado: true }), "Parado por você");
  assert.equal(frase({ estado: "pr-pronta" }), "Pronto para você ver");
  assert.equal(frase({ etapa: "inventada" }), "Trabalhando");
});

test("running stages: closed one leaves, Dev one takes down checks", () => {
  assert.deepEqual(emAndamento(card({ etapa: "review" }), [etapa("review"), etapa("seguranca")]), ["review", "seguranca"]);
  assert.deepEqual(emAndamento(card({ etapa: "review" }), [etapa("review"), etapa("seguranca"), ev("review")]), ["seguranca"]);
  assert.deepEqual(emAndamento(card({ etapa: "review" }), [etapa("review"), ev("review")]), ["review"], "entre um e outro, a do card");
  const da = (e, despacho) => ev("etapa", { etapa: e, despacho });
  assert.deepEqual(emAndamento(card({ etapa: "review" }), [da("review", "a"), da("seguranca", "a"), da("review", "b")]), ["review"], "a rodada que caiu não conta como aberta");
  assert.deepEqual(emAndamento(card({ etapa: "dev" }), [etapa("review"), etapa("seguranca"), etapa("dev")]), ["dev"]);
  assert.deepEqual(emAndamento(card({ estado: "na-fila" }), [etapa("dev")]), []);
});

test("old card, without events or crooked event, does not break", () => {
  for (const eventos of [[], [{ tipo: "entregas" }, { tipo: "etapa", dados: null }, { tipo: "nivel" }, { tipo: "volta" }, { tipo: "subcard", dados: { subcard: "x" } }]]) {
    const r = ver(card({ nivel: null, tamanho: null, tela: null, tipo: null }), eventos, { partes: null });
    assert.ok(Number.isInteger(r.pct) && r.pct >= 0 && r.pct < 100);
  }
  // Card from before the `entregas` event: the ticket it is on counts.
  assert.ok(ver(card({ subcard: 2 }), [etapa("dev"), ev("subcard", { subcard: 2 })]).pct > ver(card(), [etapa("dev")]).pct);
  assert.equal(ver(card({ estado: "cancelado" }), []).frase, "Cancelado");
});

test("weights change bar: heavier Dev walks more", () => {
  const lidos = [etapa("dev"), lote(0, 4, 4)];
  assert.ok(ver(card(), lidos, { pesos: () => ({ ...PESOS, dev: PESOS.dev * 4 }) }).pct > ver(card(), lidos).pct);
});

test("mode: level and reason of last event taking to it; without event, no reason", () => {
  assert.deepEqual(modoDoCard(card(), []), { nivel: "normal", motivo: null, por: null });
  const grill = ev("nivel", { de: null, para: "normal", por: "grill", motivo: "Tela nova na conversa" });
  assert.deepEqual(modoDoCard(card(), [grill]), { nivel: "normal", motivo: "Tela nova na conversa", por: "grill" });
  const sobe = ev("nivel", { de: "normal", para: "cuidadosa", por: "sensivel", arquivos: ["site/login.mjs", "db/migrations/1.sql"] });
  assert.deepEqual(modoDoCard(card({ nivel: "cuidadosa" }), [grill, sobe]), { nivel: "cuidadosa", motivo: "Mexe em login e senha e banco", por: "sensivel" });
  assert.deepEqual(modoDoCard(card({ nivel: "rapida" }), [grill, ev("nivel", { de: "normal", para: "rapida", por: "dono" })]), { nivel: "rapida", motivo: "Você escolheu", por: "dono" });
  assert.equal(modoDoCard(card(), [ev("nivel", { de: "rapida", para: "normal", por: "sem-lista" })]).motivo, "Não deu para ver tudo o que mudou");
  assert.equal(modoDoCard(card({ nivel: null, estado: "grill", etapa: "grill" }), []), null, "o Grill ainda não escolheu");
});

test("count: each card in one place only; finished and cancelled stay out", () => {
  const c = (estado, esperandoVoce = false) => ({ estado, esperandoVoce });
  assert.deepEqual(contagemDosCards([c("pr-pronta"), c("pr-pronta", true), c("travou", true), c("fazendo"), c("grill", true), c("grill"), c("na-fila"), c("feito"), c("cancelado"), c("conferir", true)]),
    { prontas: 1, esperando: 4, trabalhando: 2, fila: 1 });
  assert.deepEqual(contagemDosCards([]), { prontas: 0, esperando: 0, trabalhando: 0, fila: 0 });
});

test("heavy turn: the sentence is the wait's and the bar stays; a question open comes first", () => {
  const lidos = [etapa("dev"), lote(0, 1, 4)], espera = FRASE_DA_ESPERA.vez, antes = ver(card(), lidos);
  assert.deepEqual(ver(card(), [...lidos, ev(ESPEROU, { motivo: "vez" }), ev(ESPEROU, { motivo: "folga" })], { espera }), { ...antes, frase: espera });
  assert.deepEqual(ver(card(), [...lidos, ev(ESPEROU, { motivo: "vez" }), ev(SAIU, { chegou: true })]), antes);
  assert.equal(ver(card(), lidos, { espera, fase: "checagem", respondendo: true }).frase, espera);
  assert.equal(ver(card(), lidos, { espera, pergunta: true }).frase, "Esperando a sua resposta");
});
