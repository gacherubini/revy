// The plan's deliveries: Product writes them in "## Entregas" in spec.md, numbered and with the pipeline marks
// (`(Critérios: 1-5)`, `(Área: x)`, `(Lote: n)`, `(Mecânico)`; in English, those of linguaDe); Dev walks through them batch by batch, and when a batch's
// check passes the server saves the "entregas" event ({ de, ate, commit }: indexes from 0, `ate` excluded). The card API
// sends the list with each one's state. A spec without "## Entregas" (old card or the "## Tickets" one) has no list: null, and the
// screen does not show the panel. The exception is the quick card, which does not go through Plan: the whole request is a single delivery (see
// entregaDaRapida). Nothing here invents state: done only with the event, doing only with the card in Dev.
import { CONFERENCIAS, SECAO_ENTREGAS, criteriosDoSpec, lerTickets, loteAtual, numeradosDaSecao } from "./stages.mjs";
import { nivelDo } from "./level.mjs";

const MARCA = /\(\s*(?:crit[ée]rios?|criteria|[áa]rea|lote|batch|mec[âa]nic[oa]|mechanical)\b[^)]*\)/gi;

// "1, 2, 5-7" → [1, 2, 5, 6, 7]. A reversed or too big range (more than 50) stays out.
function numerosDe(texto) {
  const lista = [];
  for (const parte of String(texto).split(/[,;]|\s+(?:e|and)\s+/)) {
    const m = /^\s*C?(\d+)\s*(?:[-–—a]\s*C?(\d+))?\s*$/i.exec(parte);
    if (!m) continue;
    const de = Number(m[1]), ate = m[2] ? Number(m[2]) : de;
    if (ate < de || ate - de > 50) continue;
    for (let n = de; n <= ate; n++) if (!lista.includes(n)) lista.push(n);
  }
  return lista;
}

// The criteria of the `(Critérios: 1, 2, 5-7)` mark; [] without it.
export function criteriosDaEntrega(texto) {
  const m = /\(\s*(?:crit[ée]rios?|criteria)\s*:\s*([^)]*)\)/i.exec(String(texto ?? ""));
  return m ? numerosDe(m[1]) : [];
}

// The title the owner reads: the first line, without the marks or Markdown bold/code, up to 140 characters.
export function tituloDaEntrega(texto) {
  const linha = String(texto ?? "").split("\n")[0].replace(MARCA, "").replace(/[*`_]+/g, "").replace(/\s+/g, " ").trim().replace(/[.:;,]+$/, "");
  return linha.length > 140 ? `${linha.slice(0, 139).trimEnd()}…` : linha;
}

// The spec deliveries: [{ numero, titulo, criterios }]. Only the "## Entregas" section; without it, [].
export function lerEntregas(textoSpec) {
  return numeradosDaSecao(textoSpec, SECAO_ENTREGAS).map((i) => ({ numero: i.numero, titulo: tituloDaEntrega(i.texto) || `Entrega ${i.numero}`, criterios: criteriosDaEntrega(i.texto) }));
}

// What the "entregas" events say: index → commit of the first time the delivery passed the check.
function feitasDosEventos(eventos) {
  const feitas = new Map();
  for (const e of eventos ?? []) {
    if (e?.tipo !== "entregas") continue;
    const { de, ate, commit } = e.dados ?? {};
    if (!Number.isInteger(de) || !Number.isInteger(ate) || de < 0 || ate <= de) continue;
    for (let i = de; i < ate; i++) if (!feitas.has(i)) feitas.set(i, typeof commit === "string" && /^[0-9a-f]{7,40}$/i.test(commit) ? commit : null);
  }
  return feitas;
}

const NO_DEV = ["fazendo", "na-fila"];
// States of a card that has not passed Do yet (with the stage before QA and Review).
const ANTES_DO_FIM = ["grill", "spec-para-aprovar", "na-fila", "fazendo", "travou"];

// The quick card (or one born quick that the server raised, for touching a sensitive file) has no Plan, so it has no
// "## Entregas": the whole request becomes a single delivery, with the spec title ("# ...") or the card's, and all criteria.
// Do saves the same event { de: 0, ate: 1, commit } when the check passes. Without the event and already after Do, the card is
// from before that saving: no list, so as not to show "0 of 1" on a card already done. Otherwise, null.
function entregaDaRapida({ spec, eventos, card }) {
  const foiRapida = nivelDo(card) === "rapida" || (eventos ?? []).some((e) => e?.tipo === "nivel" && e.dados?.de === "rapida");
  if (!foiRapida || !String(spec ?? "").trim() || lerTickets(spec).length) return null;
  const comEvento = (eventos ?? []).some((e) => e?.tipo === "entregas");
  const antesDoFim = !CONFERENCIAS.includes(card?.etapa) && ANTES_DO_FIM.includes(card?.estado);
  if (!comEvento && !antesDoFim) return null;
  const cabeca = /^#[ \t]+(.+)$/m.exec(String(spec))?.[1] ?? "";
  const titulo = [cabeca, card?.titulo].map(tituloDaEntrega).find((t) => t && !/^spec do card\b/i.test(t)) || "O pedido";
  return { numero: 1, titulo, criterios: criteriosDoSpec(spec).map((c) => c.numero) };
}

// The list for the card API, or null without "## Entregas" (except the quick card). `card`: { etapa, estado, subcard, nivel, titulo };
// `juntos`: how many deliveries Dev does in one loop (freios.ticketsJuntos). Doing: those of the current batch, only with the card in Dev and moving.
export function entregasDoCard({ spec, eventos, card, juntos = 1 } = {}) {
  const brutas = numeradosDaSecao(spec, SECAO_ENTREGAS);
  const unica = brutas.length ? null : entregaDaRapida({ spec, eventos, card });
  if (!brutas.length && !unica) return null;
  const lista = unica ? [unica] : lerEntregas(spec);
  const feitas = feitasDosEventos(eventos);
  const noDev = card?.etapa === "dev" && NO_DEV.includes(card?.estado);
  const inicio = !unica && Number.isInteger(card?.subcard) ? card.subcard : 0;
  const lote = noDev ? loteAtual(unica ? [unica.titulo] : brutas.map((b) => b.texto), inicio, juntos) : null;
  const itens = lista.map((e, i) => {
    if (feitas.has(i)) return { ...e, estado: "feita", commit: feitas.get(i) };
    if (lote && i >= lote.inicio && i < lote.fim) return { ...e, estado: "fazendo", commit: null };
    return { ...e, estado: "falta", commit: null };
  });
  return { total: itens.length, feitas: itens.filter((e) => e.estado === "feita").length, itens };
}
