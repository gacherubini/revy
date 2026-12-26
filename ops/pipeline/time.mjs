// How much work is left on a card: a range in minutes drawn from similar finished cards, by percentiles; with few similar ones,
// only `curta`, `media` or `longa`. Pure functions. Counts work (`claude` processes and the check), never the queue, waiting for the owner or for
// the heavy turn (heavy-turn.mjs).
import { ETAPAS } from "./config.mjs";
import { ESPEROU, SAIU } from "./heavy-turn.mjs";
import { ehFecho } from "./stages.mjs";
import { nivelDo } from "./level.mjs";
import { CONFERENCIAS, PESOS, caminhoDoCard, emAndamento, partesDoCard, proximasEtapas, voltaAberta } from "./progress.mjs";

const MIN = 60_000;
// Below this there is no range. With n cards, from the smallest to the largest the next one fits (n - 1) / (n + 1) of the time: 78% with 8.
export const MINIMO_DE_PARECIDOS = 8;
// The diary of the waits for the heavy turn. SAIU ends one; the others end the one a crash or a Stop left open.
const FECHA_A_VEZ = [SAIU, "etapa", "checagem", "recuperado", "parado", "travou", "limite", "cancelado", "pr", "feito"];
export const TIPOS_DA_VEZ = Object.freeze([ESPEROU, ...FECHA_A_VEZ]);
// The events that tell a finished card's story.
export const TIPOS_DO_HISTORICO = Object.freeze([...new Set(["etapa", "gasto", "checagem", "pergunta", "pergunta-expirou", "resposta", "aprovado", "volta", "entregas", "pr", "feito", ...TIPOS_DA_VEZ])]);
const MAX_NOS_PESOS = 100;
const DE = 0.1, ATE = 0.9;
// The check has a time cap; a gap bigger than this is a stopped dashboard, not work.
const TETO_DA_CHECAGEM = 45 * MIN;

const ms = (v) => { const t = v instanceof Date ? v.getTime() : Date.parse(v); return Number.isFinite(t) ? t : null; };
const daConferencia = (e) => e.tipo === "volta" && e.dados?.origem && e.dados.origem !== "checagem";

// The intervals in which the card waited for its heavy turn: [[from, to]]. ESPEROU again in the middle only changes the reason.
export function esperasDaVez(eventos, agora) {
  const saida = [];
  let desde = null;
  for (const e of eventos) {
    const t = ms(e.quando);
    if (t === null) continue;
    if (e.tipo === ESPEROU) desde ??= t;
    else if (desde !== null && FECHA_A_VEZ.includes(e.tipo)) { if (t > desde) saida.push([desde, t]); desde = null; }
  }
  if (desde !== null && agora > desde) saida.push([desde, agora]);
  return saida;
}
const cruza = ([a, b], [c, d]) => Math.max(0, Math.min(b, d) - Math.max(a, c));
// The data of each `gasto`, with the wait inside the process (the tests Dev runs in its own session) out of its `ms`. In the diary `ms` is the whole process.
export function gastosSemEspera(eventos, agora = Date.now()) {
  const paradas = esperasDaVez(eventos, agora);
  return eventos.filter((e) => e.tipo === "gasto").map(({ quando, dados }) => {
    const fim = ms(quando), fora = fim !== null && dados?.ms > 0 ? paradas.reduce((s, p) => s + cruza([fim - dados.ms, fim], p), 0) : 0;
    return fora ? { ...dados, ms: dados.ms - fora } : dados;
  });
}
// The intervals that are not work: a question waiting for the owner (until the answer, the expired deadline or the next stage) and the heavy turn.
function esperas(eventos, agora) {
  return [...esperasDaVez(eventos, agora), ...eventos.flatMap((e, i) => {
    const ini = e.tipo === "pergunta" ? ms(e.quando) : null;
    if (ini === null) return [];
    const fim = eventos.slice(i + 1).find((x) => (["resposta", "pergunta-expirou"].includes(x.tipo) && x.dados?.id === e.dados?.id) || x.tipo === "etapa");
    return [[ini, fim ? ms(fim.quando) ?? ini : agora]];
  })];
}
// The sum without counting overlaps twice (two stages together), minus the waits.
function unir(intervalos) {
  const saida = [];
  for (const [a, b] of intervalos.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])) {
    if (saida.length && a <= saida.at(-1)[1]) saida.at(-1)[1] = Math.max(saida.at(-1)[1], b); else saida.push([a, b]);
  }
  return saida;
}
function liquido(intervalos, paradas) {
  const fora = unir(paradas);
  return unir(intervalos).reduce((s, [a, b]) => s + (b - a) - fora.reduce((x, p) => x + cruza([a, b], p), 0), 0);
}
// The pieces of work: each process (`gasto`: ends at the event and lasted `ms`) and the check that comes after Dev.
function pedacos(eventos) {
  const lista = [], naVez = esperasDaVez(eventos, Infinity);
  let doDev = null;
  eventos.forEach((e, i) => {
    const fim = ms(e.quando), etapa = e.dados?.etapa;
    if (fim === null) return;
    if (e.tipo === "etapa") doDev = null;
    if (e.tipo === "gasto" && ETAPAS.includes(etapa) && e.dados.ms >= 0) {
      lista.push({ i, etapa, de: fim - e.dados.ms, ate: fim });
      if (etapa === "dev") doDev = fim;
    } else if (e.tipo === "checagem" && doDev !== null) {
      lista.push({ i, etapa: "dev", de: doDev, ate: Math.min(fim, doDev + TETO_DA_CHECAGEM + naVez.reduce((s, p) => s + cruza([doDev, fim], p), 0)) }); // the cap only runs with the turn
      doDev = null;
    }
  });
  return lista;
}

// What a finished card teaches: { ms per stage, conserto (Dev after a check), consertos, vezes, partes, fim }.
// Goes up to the first PR (or delivery without a PR). null if it did not finish or has no `gasto`.
export function perfilDoCard(card, eventos) {
  const i = eventos.findIndex((e) => e.tipo === "pr" || e.tipo === "feito");
  if (i < 0) return null;
  const ate = eventos.slice(0, i), paradas = esperas(ate, ms(eventos[i].quando) ?? 0);
  const conferiu = ate.findIndex((e) => e.tipo === "etapa" && CONFERENCIAS.includes(e.dados?.etapa));
  const p = { numero: card.numero, nivel: nivelDo(card), repo: card.repo ?? null, modelo: card.modelo ?? null, ms: {}, conserto: 0, consertos: ate.filter(daConferencia).length, vezes: {}, partes: 1, fim: ms(eventos[i].quando) };
  for (const x of pedacos(ate)) {
    const durou = liquido([[x.de, x.ate]], paradas);
    if (x.etapa === "dev" && conferiu >= 0 && x.i > conferiu) { p.conserto += durou; continue; }
    p.ms[x.etapa] = (p.ms[x.etapa] ?? 0) + durou;
    p.vezes[x.etapa] = (p.vezes[x.etapa] ?? 0) + 1;
  }
  if (!Object.keys(p.ms).length) return null;
  for (const e of ate) if (e.tipo === "entregas") p.partes = Math.max(p.partes, e.dados?.total ?? 0, e.dados?.ate ?? 0);
  return p;
}

// The work of a card between two instants, per stage: the pieces that ended in them, without waiting for the owner. Only what has `gasto`.
export const TIPOS_DO_TRABALHO = Object.freeze([...new Set(["etapa", "gasto", "checagem", "pergunta", "pergunta-expirou", "resposta", ...TIPOS_DA_VEZ])]);
export function trabalhoPorEtapa(eventos, { de, ate }) {
  const paradas = esperas(eventos, ate), porEtapa = {};
  for (const x of pedacos(eventos)) if (x.ate >= de && x.ate < ate) porEtapa[x.etapa] = (porEtapa[x.etapa] ?? 0) + liquido([[x.de, x.ate]], paradas);
  return porEtapa;
}

// The percentile by position (n + 1) * q: with few cards it goes up to the smallest and largest, instead of promising more than it knows.
function percentil(valores, q) {
  const v = [...valores].sort((a, b) => a - b), pos = Math.min(v.length, Math.max(1, (v.length + 1) * q)) - 1, i = Math.floor(pos);
  return v[i] + (v[Math.min(i + 1, v.length - 1)] - v[i]) * (pos - i);
}

// Always the same level. Repo, model and plan size only narrow the list while enough cards are left.
export function parecidos(historico, { nivel, repo = null, modelo = null, partes = null }) {
  let lista = historico.filter((p) => p.nivel === nivel);
  for (const igual of [repo && ((p) => p.repo === repo), modelo && ((p) => p.modelo === modelo), partes && ((p) => Math.abs(p.partes - partes) <= 1)]) {
    const menor = igual ? lista.filter(igual) : lista;
    if (menor.length >= MINIMO_DE_PARECIDOS) lista = menor;
  }
  return lista;
}

// The bar weights: each stage's median, of the MAX_NOS_PESOS newest. Only what finished before the card was born counts (`antesDe`): its
// weights do not change along the way, otherwise the bar would go backwards when another card finishes. `historico`: old to new.
export function pesosDe(historico, { nivel, antesDe = null } = {}) {
  const corte = antesDe === null ? null : ms(antesDe);
  const todos = historico.filter((p) => corte === null || p.fim < corte).slice(-MAX_NOS_PESOS), doNivel = todos.filter((p) => p.nivel === nivel);
  const base = doNivel.length >= MINIMO_DE_PARECIDOS ? doNivel : todos;
  if (base.length < MINIMO_DE_PARECIDOS) return PESOS;
  return Object.fromEntries(Object.entries(PESOS).map(([etapa, padrao]) => {
    const v = base.map((p) => p.ms[etapa]).filter((x) => x > 0);
    return [etapa, v.length >= MINIMO_DE_PARECIDOS / 2 ? percentil(v, 0.5) : padrao];
  }));
}

function tamanhoDe(card, partes) {
  const nivel = nivelDo(card), n = partes || { pequeno: 1, medio: 3, grande: 6 }[card.tamanho] || 3;
  if (nivel === "rapida") return "curta";
  if (nivel === "cuidadosa") return n <= 2 ? "media" : "longa";
  return n <= 1 ? "curta" : n <= 4 ? "media" : "longa";
}

const redondo = (minutos, como) => { const passo = minutos < 10 ? 1 : minutos < 60 ? 5 : 10; return como(minutos / passo) * passo; };
function faixa(restos) {
  const min = Math.max(1, redondo(percentil(restos, DE) / MIN, Math.floor)), max = redondo(percentil(restos, ATE) / MIN, Math.ceil);
  return { tipo: "faixa", min, max: Math.max(max, min + 1), cards: restos.length };
}

// { tipo: "faixa", min, max, cards } in minutes of work; { tipo: "tamanho", tamanho } without enough similar ones; null when no
// work of its is left (ready, stuck, cancelled) or Grill has not said the level yet. `partes` and `proxima`: as in progressoDoCard.
export function tempoDoCard({ card, eventos = [], ligadas, partes = null, historico = [], proxima = proximasEtapas, agora = Date.now() }) {
  if (!["grill", "spec-para-aprovar", "na-fila", "fazendo"].includes(card.estado) || (!card.nivel && card.etapa === "grill")) return null;
  const plano = partesDoCard(eventos, partes);
  const base = parecidos(historico, { nivel: nivelDo(card), repo: card.repo, modelo: card.modelo, partes: plano.total });
  if (base.length < MINIMO_DE_PARECIDOS) return { tipo: "tamanho", tamanho: tamanhoDe(card, plano.total) };

  const grupos = caminhoDoCard(card, ligadas, proxima), abertas = emAndamento(card, eventos), doDev = grupos.findIndex((g) => g.includes("dev"));
  let aqui = grupos.findIndex((g) => g.includes(card.etapa));
  if (aqui < 0) aqui = CONFERENCIAS.includes(card.etapa) ? doDev : doDev - 1; // a stage Configure turned off midway
  // In a group of two, the one already closed no longer counts (with the card stopped at the limit, only the other is left).
  const ultimo = (etapa, tipos) => eventos.findLastIndex((e) => tipos.includes(e.tipo) && e.dados?.etapa === etapa);
  const fechada = (etapa) => eventos.findLastIndex((e) => ehFecho(e, etapa)) > Math.max(ultimo(etapa, ["etapa"]), ultimo("dev", ["etapa"]));
  const doGrupo = grupos[aqui].includes(card.etapa) ? grupos[aqui].filter((e) => !fechada(e)) : [];
  const atual = abertas.length ? abertas : doGrupo.length ? doGrupo : [card.etapa];
  // Without memory for both, one runs after the other: the first says who comes (`depois`).
  const naVez = abertas.length ? (eventos.findLast((e) => e.tipo === "etapa")?.dados?.depois ?? []).filter((e) => !atual.includes(e)) : [];
  const depois = grupos.slice(aqui + 1), conferencias = grupos.filter((g) => CONFERENCIAS.includes(g[0]));
  const corrige = voltaAberta(card, eventos) !== null, jaVoltou = eventos.some(daConferencia);
  const falta = 1 - Math.min(1, plano.feitas / Math.max(1, plano.total ?? 1));
  const porConferir = conferencias.filter((g) => depois.includes(g) || g.includes(card.etapa)).length / Math.max(1, conferencias.length);

  // The work since the last closed step: it is what gets subtracted from the current piece.
  const fechou = (e) => ["entregas", "subcard", "concluida", "aprovado"].includes(e.tipo) || daConferencia(e) || (CONFERENCIAS.includes(e.tipo) && !grupos[aqui].includes(e.tipo));
  const marco = eventos.findLastIndex(fechou);
  const intervalos = pedacos(eventos).filter((x) => x.i > marco).map((x) => [x.de, x.ate]);
  if (card.estado === "fazendo" || card.estado === "grill") {
    const ultimo = Math.max(eventos.findLastIndex((e) => ["etapa", "gasto", "checagem"].includes(e.tipo)), marco), desde = ultimo >= 0 ? ms(eventos[ultimo].quando) : null;
    if (desde !== null) intervalos.push([desde, agora]);
  }
  const passou = liquido(intervalos, esperas(eventos, agora));
  // In a check, its time only: the other that ran before does not subtract from this one.
  const conferindo = atual.every((e) => CONFERENCIAS.includes(e)), trabalho = pedacos(eventos);
  const passouEm = Object.fromEntries(atual.map((etapa) => {
    const comeco = eventos.findLastIndex((e) => e.tipo === "etapa" && e.dados?.etapa === etapa && e.dados.nova !== false), i = ultimo(etapa, ["etapa", "gasto"]);
    const desde = i >= 0 && card.estado === "fazendo" ? ms(eventos[i].quando) : null;
    return [etapa, liquido([...trabalho.filter((x) => x.etapa === etapa && x.i > comeco).map((x) => [x.de, x.ate]), ...(desde === null ? [] : [[desde, agora]])], esperas(eventos, agora))];
  }));

  const restos = base.map((p) => {
    const vale = (etapa) => (p.ms[etapa] ?? PESOS[etapa] ?? 0) / (jaVoltou && CONFERENCIAS.includes(etapa) ? p.vezes[etapa] ?? 1 : 1);
    const soma = (gs) => gs.reduce((s, g) => s + Math.max(...g.map(vale)), 0);
    const umConserto = p.consertos ? p.conserto / p.consertos : vale("dev") / p.partes;
    // Past what that card took: what is left grows with the delay, instead of zeroing.
    const resto = (pedaco, foi) => Math.max(pedaco - foi, foi / 4);
    const agoraFalta = corrige ? resto(umConserto, passou) : conferindo ? Math.max(...atual.map((e) => resto(vale(e), passouEm[e]))) + naVez.reduce((s, e) => s + vale(e), 0)
      : resto(Math.max(...atual.map(vale)) * (card.etapa === "dev" ? falta : 1), passou);
    return agoraFalta + (corrige ? soma(conferencias) : soma(depois) + (jaVoltou ? 0 : p.conserto * porConferir));
  });
  return faixa(restos);
}

// How accurate the range is: each finished card is forecast only from the others, at the start and middle of each stage, and compared with what it
// really took from there to the PR. `lista`: [{ card, eventos }]. `acerto`: the share that fell inside the range (the promise is 80%).
export function deixarUmDeFora(lista, { ligadas, proxima = proximasEtapas } = {}) {
  const casos = lista.map((x) => ({ ...x, perfil: perfilDoCard(x.card, x.eventos) })).filter((x) => x.perfil);
  const linhas = [];
  let semFaixa = 0;
  for (const { card, eventos, perfil } of casos) {
    const historico = casos.map((x) => x.perfil).filter((p) => p !== perfil);
    const ate = eventos.slice(0, eventos.findIndex((e) => e.tipo === "pr" || e.tipo === "feito"));
    const paradas = esperas(ate, perfil.fim), trabalho = pedacos(ate);
    ate.forEach((e, i) => {
      const etapa = e.dados?.etapa, comeco = ms(e.quando);
      if (e.tipo !== "etapa" || !ETAPAS.includes(etapa) || etapa === "grill" || comeco === null) return;
      const processo = trabalho.find((x) => x.i > i && x.etapa === etapa);
      const antes = ate.slice(0, i + 1), noDono = ["produto", "design"].includes(etapa);
      for (const agora of [comeco, ...(processo ? [(comeco + processo.ate) / 2] : [])]) {
        const t = tempoDoCard({ card: { ...card, estado: noDono ? "grill" : "fazendo", etapa, pr: null }, eventos: antes, ligadas, proxima, historico, agora, partes: noDono ? null : perfil.partes });
        if (t?.tipo !== "faixa") { semFaixa++; continue; }
        const real = liquido(trabalho.map((x) => [Math.max(x.de, agora), x.ate]), paradas) / MIN;
        linhas.push({ numero: card.numero, etapa, min: t.min, max: t.max, real: Math.round(real * 10) / 10, dentro: real >= t.min && real <= t.max });
      }
    });
  }
  const larguras = linhas.map((l) => l.max / l.min);
  return { cards: casos.length, pontos: linhas.length, semFaixa, acerto: linhas.length ? linhas.filter((l) => l.dentro).length / linhas.length : null, largura: larguras.length ? percentil(larguras, 0.5) : null, linhas };
}
