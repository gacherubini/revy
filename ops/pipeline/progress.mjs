// What the board and chat show of a card: how much of the work is done, what it is doing now, the mode and the list count.
// Pure functions over the card and the event log. The bar counts only finished work (stages and plan parts), never the clock.
// It does not go down because it is the highest value the events have given, each with the level, plan size and stages on at that
// moment (the `etapa` event carries `ligadas`). What changes outside events, like Configure, only takes effect at the next stage.
// The stage order comes from `seguinte` (stages.mjs): nobody copies it here. `proxima` may return one stage or several that run together.
import { tx } from "../../site/public/language.mjs";
import { ETAPAS } from "./config.mjs";
import * as ordem from "./stages.mjs";
import { cardDaEspera, ehEspera } from "./place.mjs";
import { assuntoDe, nivelDo } from "./level.mjs";

const MIN = 60_000;
// How much each stage weighs without history, in ms: the order of magnitude of a normal card. With finished cards, their medians apply
// (pesosDe, time.mjs). Approval is owner time: weighs nothing.
export const PESOS = Object.freeze({ grill: 4 * MIN, produto: 5 * MIN, design: 6 * MIN, dev: 25 * MIN, qa: 10 * MIN, review: 6 * MIN, seguranca: 6 * MIN, pr: MIN });
// Those that check Dev's work, in any order.
export const CONFERENCIAS = Object.freeze(ETAPAS.slice(ETAPAS.indexOf("dev") + 1));
const { COM_O_DONO, ehFecho } = ordem;
const PRONTOS = ["pr-pronta", "conferir", "feito"];
const inteiro = (n) => Number.isInteger(n) && n >= 0;

// The next stage of a card that passes first time, or those that run together. `seguinte` says only the first of the review; when
// stages.mjs exports the pair (DA_REVISAO and precisa: Review and Security at once), it comes whole.
export function proximasEtapas(card, ligadas, { seguinte, DA_REVISAO, precisa } = ordem) {
  const etapa = seguinte(card, ligadas);
  return DA_REVISAO?.includes(etapa) && precisa ? DA_REVISAO.filter((e) => precisa(card, e, ligadas)) : etapa;
}
// The stages this card does, in groups: [["grill"], ["dev"], ["review", "seguranca"], ["pr"]]. A group of two runs together.
export function caminhoDoCard(card, ligadas, proxima = proximasEtapas) {
  const grupos = [["grill"]], vistas = new Set(["grill"]);
  for (let etapa = "grill"; ;) {
    const juntas = [proxima({ ...card, etapa }, ligadas)].flat().filter((e) => e && !vistas.has(e));
    if (!juntas.length || juntas.includes("pr")) return [...grupos, ["pr"]];
    juntas.forEach((e) => vistas.add(e));
    grupos.push(juntas);
    etapa = juntas.at(-1);
  }
}

// The stages open now: the card's and the one running along with it. One that already gave its result goes, even the card's (Review closed and
// Security goes on); Dev and a new run (another `despacho`) drop the checks left open.
export function emAndamento(card, eventos) {
  if (card?.estado !== "fazendo" && card?.estado !== "grill") return [];
  const abertas = new Set();
  let despacho;
  for (const e of eventos) {
    const etapa = e.dados?.etapa;
    if (e.tipo === "etapa" && etapa) {
      if (!CONFERENCIAS.includes(etapa) || e.dados.despacho !== despacho) abertas.clear();
      despacho = e.dados.despacho;
      abertas.add(etapa);
    } else if (e.tipo === "barrou") abertas.delete(etapa);
    else if (e.tipo === "volta") abertas.clear();
    else CONFERENCIAS.filter((c) => ehFecho(e, c)).forEach((c) => abertas.delete(c));
  }
  if (!CONFERENCIAS.includes(card.etapa)) return [card.etapa];
  const outras = [...abertas].filter((e) => e !== card.etapa && CONFERENCIAS.includes(e));
  return abertas.has(card.etapa) || !outras.length ? [card.etapa, ...outras] : outras;
}

// The loop Dev is serving now: the last one not from its own check, while no check has reopened. Otherwise null.
export function voltaAberta(card, eventos) {
  if (card?.etapa !== "dev" || !["fazendo", "na-fila"].includes(card.estado)) return null;
  const i = eventos.findLastIndex((e) => e.tipo === "volta" && e.dados?.origem && e.dados.origem !== "checagem");
  return i >= 0 && !eventos.slice(i + 1).some((e) => e.tipo === "etapa" && CONFERENCIAS.includes(e.dados?.etapa)) ? eventos[i].dados : null;
}

// The plan parts already delivered (indexes) and the total, event by event. A card from before the `entregas` event counts by ticket (`subcard`).
function anotarPartes(e, partes) {
  const d = e.dados ?? {};
  if (e.tipo === "entregas" && inteiro(d.de) && inteiro(d.ate)) for (let i = d.de; i < d.ate; i++) partes.feitas.add(i);
  else if (e.tipo === "subcard" && inteiro(d.subcard)) for (let i = 0; i < d.subcard; i++) partes.feitas.add(i);
  if (e.tipo === "entregas" && inteiro(d.total) && d.total > 0) partes.total = d.total;
}
export function partesDoCard(eventos, total = null) {
  const partes = { feitas: new Set(), total: null };
  for (const e of eventos) anotarPartes(e, partes);
  return { feitas: partes.feitas.size, total: total ?? partes.total };
}

// `etapas`: [[stage, weight]] of the card path.
function porcento(etapas, feitas, partes) {
  let total = 0, feito = 0;
  for (const [etapa, p] of etapas) {
    total += p;
    if (feitas.has(etapa)) feito += p;
    else if (etapa === "dev") feito += p * Math.min(1, partes.feitas.size / Math.max(1, partes.total ?? 1));
  }
  return total ? Math.floor((feito / total) * 100) : 0;
}

const comoObjeto = (lista) => Object.fromEntries(ETAPAS.map((e) => [e, lista.includes(e)]));
// { pct, corrigindo, frase }. `partes`: how many the plan has today (lerTickets of spec.md), or null. `pesos(nivel)`: each stage's weight.
// `ligadas`: only counts until the first `etapa` event that says its own (old card). Whoever shows the bar does not pass the current Configure
// here: it changes mid-card and would pull it back.
// `fase`: the server phase name (voice.mjs); `pergunta`, `parado`, `respondendo`: what the route already knows of the card. `espera`: the sentence of a
// card waiting for the heavy turn now: only the sentence changes, the bar stays.
export function progressoDoCard({ card, eventos = [], ligadas, partes: total = null, pesos = () => PESOS, proxima = proximasEtapas, agora = Date.now(), ...mais }) {
  const niveis = eventos.filter((e) => e.tipo === "nivel");
  let nivel = niveis.length ? niveis[0].dados?.de ?? card.nivel : card.nivel;
  const feitas = new Set(), partes = { feitas: new Set(), total };
  let doCard = null;
  let pct = 0, pronta = PRONTOS.includes(card.estado);
  const caminhos = new Map();
  const etapas = () => {
    const n = nivelDo({ nivel }), chave = `${n}:${doCard ?? ""}`;
    if (!caminhos.has(chave)) { const peso = pesos(n); caminhos.set(chave, caminhoDoCard({ ...card, nivel }, doCard ? comoObjeto(doCard) : ligadas, proxima).flat().map((e) => [e, peso[e] ?? 0])); }
    return caminhos.get(chave);
  };
  const medir = () => { pct = Math.max(pct, porcento(etapas(), feitas, partes)); };
  const antesDe = (etapa) => {
    const i = COM_O_DONO.indexOf(etapa);
    COM_O_DONO.slice(0, i < 0 ? undefined : i).forEach((e) => feitas.add(e));
    if (CONFERENCIAS.includes(etapa)) feitas.add("dev");
  };
  for (const e of eventos) {
    const etapa = e.dados?.etapa;
    if (e.tipo === "nivel") nivel = e.dados?.para ?? nivel;
    else if (e.tipo === "etapa" && ETAPAS.includes(etapa)) { if (Array.isArray(e.dados.ligadas)) doCard = e.dados.ligadas; antesDe(etapa); }
    else if (e.tipo === "concluida" && etapa) feitas.add(etapa);
    else if (e.tipo === "aprovado") antesDe("dev");
    else if (e.tipo === "entregas" || e.tipo === "subcard") anotarPartes(e, partes);
    else if (CONFERENCIAS.includes(e.tipo)) { antesDe(e.tipo); feitas.add(e.tipo); }
    else if (e.tipo === "pr") pronta = true;
    else continue;
    medir();
  }
  nivel = card.nivel;
  medir();
  partes.total = total ?? partes.total; // for the sentence; on the bar, the rewritten plan counts at the next delivery
  const volta = mais.respondendo ? null : voltaAberta(card, eventos);
  return { pct: pronta ? 100 : Math.min(99, pct), corrigindo: volta !== null, frase: fraseDoCard({ card, eventos, partes, volta, agora, ...mais }) };
}

const CORRIGINDO = {
  qa: tx("Corrigindo o que o teste achou"), review: tx("Corrigindo o que a revisão achou"), seguranca: tx("Corrigindo o que a segurança achou"),
  ci: tx("Corrigindo o teste que falhou no GitHub"), comentario: tx("Ajustando o que pediram na PR"), conflito: tx("Juntando com o que mudou na main"),
};
const DA_FASE = { commit: tx("Guardando o que mudou"), testes: tx("Rodando os testes"), pr: tx("Abrindo a PR"), main: tx("Mandando para a main") };
const DA_ETAPA = {
  grill: tx("Entendendo o pedido"), produto: tx("Montando o plano"), design: tx("Desenhando a tela"), dev: tx("Escrevendo o código"),
  qa: tx("Testando como um usuário"), review: tx("Revisando o código"), seguranca: tx("Conferindo a segurança"), pr: tx("Abrindo a PR"),
};
const DO_ESTADO = {
  "spec-para-aprovar": tx("Plano pronto, esperando você aprovar"), "pr-pronta": tx("Pronto para você ver"), conferir: tx("No ar, falta você conferir"),
  feito: tx("Pronto"), cancelado: tx("Cancelado"),
};
// In Portuguese: whoever answers the request puts it in the person's language (traduzirResposta, site/server/language.mjs, field `frase`).
function fraseDoCard({ card, eventos, partes, volta, agora, fase = null, pergunta = false, parado = false, respondendo = false, espera = null }) {
  if (pergunta) return tx("Esperando a sua resposta");
  if (espera) return espera;
  if (card.estado === "travou") return parado ? tx("Parado por você") : tx("Travou e precisa de você");
  if (DO_ESTADO[card.estado]) return DO_ESTADO[card.estado];
  if (card.estado === "na-fila") {
    if (card.retomarEm && new Date(card.retomarEm) > agora) return tx("Esperando o limite de uso voltar");
    const outro = cardDaEspera(card.motivo);
    return outro ? tx`Esperando o card ${outro} terminar: os dois mexem nos mesmos arquivos.` : ehEspera(card.motivo) ? card.motivo : tx("Na fila");
  }
  if (DA_FASE[fase]) return DA_FASE[fase];
  if (respondendo) return tx("Respondendo você");
  // The joint review saves origin "review" and, in `conferentes`, who failed.
  if (volta) return CORRIGINDO[volta.conferentes?.join() === "seguranca" ? "seguranca" : volta.origem] ?? tx("Fazendo o que você pediu");
  const abertas = emAndamento(card, eventos);
  if (abertas.includes("review") && abertas.includes("seguranca")) return tx("Revisando o código e a segurança");
  if (card.etapa === "dev" && partes.total > 1 && partes.feitas.size < partes.total) return tx`Escrevendo o código, parte ${partes.feitas.size + 1} de ${partes.total}`;
  return DA_ETAPA[abertas[0] ?? card.etapa] ?? tx("Trabalhando");
}

// { nivel, motivo, por }: the last `nivel` event that took the card to the current level. An old card (Grill did not say why) comes with
// motivo null. null while Grill has not chosen. Grill's reason is its own text; the others are our sentences.
export function modoDoCard(card, eventos = []) {
  if (!card.nivel && card.etapa === "grill") return null;
  const nivel = nivelDo(card), d = eventos.findLast((e) => e.tipo === "nivel" && e.dados?.para === nivel)?.dados;
  const motivo = d?.por === "grill" ? d.motivo : d?.por === "dono" ? tx("Você escolheu") : d?.por === "sensivel" ? tx`Mexe em ${assuntoDe(d.arquivos)}`
    : d?.por === "sem-lista" ? tx("Não deu para ver tudo o que mudou") : null;
  return { nivel, motivo: motivo ?? null, por: motivo ? d.por : null };
}

// "2 ready, 1 waiting for you": each card of the list in one place only. Done and cancelled stay out, otherwise the count would only grow.
export function contagemDosCards(cards) {
  const n = { prontas: 0, esperando: 0, trabalhando: 0, fila: 0 };
  for (const c of cards) {
    if (c.estado === "feito" || c.estado === "cancelado") continue;
    n[c.esperandoVoce ? "esperando" : c.estado === "pr-pronta" ? "prontas" : c.estado === "na-fila" ? "fila" : "trabalhando"]++;
  }
  return n;
}
