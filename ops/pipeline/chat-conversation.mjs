// The tasks of a Developer chat conversation and the notices that come back to it, ready for the screen. None of this wakes the model
// or is written in the conversation: it comes from the card and its event log, so a restart neither repeats nor loses a notice.
// One notice per fact: task created, question, plan to approve, PR ready, the one that entered main and what got stuck. Returned by review is not a notice:
// it only shows in the task stage. Pure functions.
import { emAndamento } from "./progress.mjs";

// Who does each stage, as the owner sees the team.
export const PAPEIS = Object.freeze({
  pm: "PM", designer: "Designer", dev: "Dev", reviewer: "Reviewer", seguranca: "Segurança", qa: "QA",
});
const DA_ETAPA = { grill: "pm", produto: "pm", aprovacao: "pm", design: "designer", dev: "dev", pr: "dev", review: "reviewer", seguranca: "seguranca", qa: "qa" };
const papel = (etapa) => { const id = DA_ETAPA[etapa]; return id ? { id, nome: PAPEIS[id] } : null; };
const FORA = ["feito", "cancelado", "pr-pronta", "conferir"];

// Who has the task now: one, or two with Review and Security together. Ready or closed, nobody.
export function papeisDe(card, eventos = []) {
  if (FORA.includes(card.estado)) return [];
  const etapas = emAndamento(card, eventos).filter(Boolean);
  const lista = (etapas.length ? etapas : [card.etapa ?? "grill"]).map(papel).filter(Boolean);
  return lista.filter((p, i) => lista.findIndex((x) => x.id === p.id) === i);
}

// What the task expects from the owner now, or null. `pergunta`: the open one. `decidir`: there is a finding in disagreement. `comentarios`: there is a third party comment.
export function acaoDe(card, { pergunta = null, parado = false, decidir = false, comentarios = false } = {}) {
  if (pergunta) return { tipo: "responder", pergunta };
  if (card.estado === "spec-para-aprovar") return { tipo: "aprovar" };
  if (card.estado === "travou") return { tipo: decidir ? "decidir" : "retomar", ...(parado && { parado: true }) };
  if (card.estado === "conferir") return { tipo: "conferir" };
  if (card.estado === "pr-pronta") return { tipo: comentarios ? "comentario" : "pr", ...(card.pr && { pr: card.pr }) };
  return null;
}

// What makes the task stop and wait for the owner, and what gets it moving again.
const PARA = ["fato", "pergunta"], ANDA = ["resposta", "pergunta-expirou", "aprovado", "retomado", "volta", "etapa"];
// Since when the task has been like this, so the conversation puts its request and the progress line in time order: when it asked what it
// expects from the owner (`acao`), or when it got moving again. Changing stage alone does not change the time.
export function desdeQuando(card, eventos, { acao = null, avisos = [] } = {}) {
  const ultimo = (...tipos) => eventos.findLast((e) => tipos.includes(e.tipo))?.quando;
  if (acao?.tipo === "responder") return avisos.findLast((a) => a.tipo === "duvida" && a.aberto)?.quando ?? card.atualizado ?? null;
  if (acao) return (acao.tipo === "comentario" ? ultimo("comentario-terceiro") : acao.tipo === "conferir" ? ultimo("entrou", "main") : ultimo("fato")) ?? card.atualizado ?? null;
  const parou = eventos.findLastIndex((e) => PARA.includes(e.tipo));
  return (parou < 0 ? null : eventos.slice(parou + 1).find((e) => ANDA.includes(e.tipo))?.quando ?? card.atualizado) ?? card.criado ?? null;
}

const DO_FATO = { "spec-para-aprovar": "plano", "pr-pronta": "pr-pronta", travou: "travou" };
const textoDasPerguntas = (e) => JSON.stringify((e.dados?.perguntas ?? []).map((p) => p?.question));

// A card's notices, from oldest to newest. `aberto`: still waiting for the owner. `fechado`: when they answered the question or approved the
// plan. `id` does not change between two reads: the screen does not repeat.
export function avisosDoCard(card, eventos, { pergunta = null, limpar = (t) => t } = {}) {
  const base = { numero: card.numero, titulo: card.titulo };
  const avisos = [{ ...base, id: `criada-${card.numero}`, tipo: "criada", quando: card.criado ?? null, aberto: false }];
  let etapa = null, naMain = null;
  const ultimoFato = eventos.findLast((e) => e.tipo === "fato");
  const respostas = new Map(eventos.filter((e) => e.tipo === "resposta").map((e) => [e.dados?.id, { ...e.dados, quando: e.quando }]));
  for (const e of eventos) {
    if (e.tipo === "etapa") etapa = e.dados?.etapa ?? etapa;
    if (e.tipo === "pergunta" && e.dados?.perguntas?.length) {
      // The dashboard restarted and the agent asked the same again: it is the same question, with the id that receives the answer now.
      const antes = avisos.findLast((a) => a.tipo === "duvida");
      const resposta = respostas.get(e.dados.id);
      const dela = { pergunta: { id: e.dados.id, perguntas: e.dados.perguntas }, aberto: pergunta?.id === e.dados.id, ...(resposta?.respostas && { respostas: resposta.respostas, fechado: resposta.quando }) };
      if (antes && !antes.respostas && antes.chave === textoDasPerguntas(e)) Object.assign(antes, dela);
      else avisos.push({ ...base, id: `duvida-${e.dados.id}`, tipo: "duvida", quando: e.quando, papel: papel(etapa ?? "grill"), chave: textoDasPerguntas(e), ...dela });
    }
    if (e.tipo === "aprovado") { const plano = avisos.findLast((a) => a.tipo === "plano"); if (plano) Object.assign(plano, { aprovado: true, fechado: e.quando }); }
    if (e.tipo === "volta" && e.dados?.soLeves) avisos.push({ ...base, id: `resolver-${e.id}`, tipo: "resolver", quando: e.quando, aberto: false });
    // One per merge, whether from the button, the conversation or GitHub. Send to main saves both events; the old task only has `main`.
    if ((e.tipo === "main" || e.tipo === "entrou") && !naMain) {
      naMain = { ...base, id: `main-${e.id}`, tipo: "na-main", quando: e.quando, aberto: false, pr: avisos.findLast((a) => a.pr)?.pr ?? card.pr ?? null };
      avisos.push(naMain);
    }
    if (e.tipo === "no-ar" && naMain) naMain.noAr = true;
    if (e.tipo === "fato" && e.dados?.estado === "pr-pronta") naMain = null; // another PR, another merge
    const tipo = e.tipo === "fato" ? DO_FATO[e.dados?.estado] : null;
    if (tipo) {
      avisos.push({ ...base, id: `fato-${e.id}`, tipo, quando: e.quando, aberto: e === ultimoFato && card.estado === e.dados.estado,
        ...(tipo === "travou" && { papel: papel(etapa), motivo: limpar(e.dados.motivo ?? "") }), ...(tipo === "pr-pronta" && { pr: e.dados.pr ?? null }) });
    }
  }
  return avisos.map(({ chave: _, ...a }) => a);
}
