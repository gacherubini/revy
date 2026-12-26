// Trace of every turn (request of 19 Dec 2026): a reply stored without steps (routine turned conversation, pipeline stage,
// Prospecting running alone) and a turn still running also open the Trace. Source is the same as the live card: the events
// the engine writes per conversation (ops/agent/steps.mjs), read back by /api/agente/turnos. Here, without `document`.
import { tx } from './language.mjs';
import { juntar, novoPassos, passoParaGravar } from './steps.mjs';
import { traceParaGravar } from './trace.mjs';
import { rotuloDaEtapa } from './pipeline-conversation.mjs';

const ehTool = (p) => p && !p.texto && !p.divisor && !p.comentario && !p.reinicio && typeof p.rotulo === 'string';
// Screen only: a failed step takes the end of output, which explains the failure in the Trace.
function doEstado(estado, duracao, extra = {}) {
  const passos = estado.passos.filter((p) => p.texto || p.reinicio || ehTool(p)).map((p) => (p.texto ? { texto: p.texto, ok: true } : p.reinicio ? { reinicio: p.reinicio, ok: true } : passoParaGravar(p, estado.t0, { erro: true })));
  const trace = traceParaGravar(estado);
  // The turn's approval requests: with them the step waiting for the "yes" does not count as error (steps.mjs, decisaoDoPasso).
  const aprovacoes = Array.isArray(estado.aprovacoes) ? estado.aprovacoes : [];
  return { passos, ...(trace && { trace }), ...(aprovacoes.length && { aprovacoes }), ...(Number.isFinite(duracao) && duracao >= 0 && { duracao: Math.round(duracao) }), ...extra };
}
const etapaDe = (eventos) => eventos.find((e) => e?.tipo === 'etapa' && typeof e.etapa === 'string')?.etapa;

// Finished turn ({ desde, fim, eventos }) in the format of a stored message (passos, trace, duracao) + the stage, if a card's.
export function turnoGravavel({ desde, fim, eventos }) {
  const estado = juntar(novoPassos(), eventos);
  const etapa = etapaDe(eventos);
  return doEstado(estado, estado.resumo?.ms ?? fim - desde, { desde, fim, ...(etapa && { etapa }) });
}

// Finished turn cut by the messages the owner sent mid-way (the `lida` step, as the card records: pipeline.mjs and
// claude-code.mjs, rodarEtapa). `partes`: what it did before reading each message, { id, passos, desde, duracao, etapa }, in
// order; `resto`: the turn after the last read, in turnoGravavel format. null without any read. The screen puts each part
// right above the message closing it and the rest on the speech the turn got (conversation.js, completarTraces).
export function turnoCortado({ desde, fim, eventos }) {
  const estado = juntar(novoPassos(), eventos);
  const cortes = (estado.cortes ?? []).filter((c) => typeof c.id === 'string' && Number.isInteger(c.n));
  if (!cortes.length) return null;
  const etapa = etapaDe(eventos), comEtapa = etapa ? { etapa } : {};
  const partes = [];
  let de = 0;
  for (const c of cortes) {
    const trecho = estado.passos.slice(de, c.n), feitos = trecho.filter((p) => Number.isFinite(p.desde));
    const ini = feitos.length ? Math.min(...feitos.map((p) => p.desde)) : undefined;
    const ate = feitos.length ? Math.max(...feitos.map((p) => p.desde + (Number.isFinite(p.ms) ? p.ms : 0))) : undefined;
    const { passos } = doEstado({ ...estado, passos: trecho, modelos: [], resumo: null, aprovacoes: [] }, undefined);
    partes.push({ id: c.id, passos, ...(ini !== undefined && { desde: ini, duracao: Math.max(0, ate - ini) }), ...comEtapa });
    de = c.n;
  }
  const resto = doEstado({ ...estado, passos: estado.passos.slice(de) }, estado.resumo?.ms ?? fim - desde, { desde, fim, ...comEtapa });
  return { partes, resto };
}

// A turn still running: the open step enters with time up to `agora`, and duration runs to now. `estado` is the live
// card's (steps.mjs, juntar) and is not touched: times go in copies.
export function mensagemAoVivo(estado, agora = Date.now()) {
  const ate = (x) => (Number.isFinite(x.ms) || !Number.isFinite(x.desde) ? x : { ...x, ms: Math.max(0, agora - x.desde) });
  const copia = { ...estado, passos: estado.passos.map((p) => (ehTool(p) && p.ok === undefined ? ate(p) : p)), modelos: (estado.modelos ?? []).map(ate) };
  const etapa = [...estado.passos].reverse().find((p) => p.divisor)?.etapa;
  // With the wait measured (turn sent from this screen), duration counts from send, like the card clock.
  return doEstado(copia, Number.isFinite(estado.t0) ? agora - estado.t0 + (traceParaGravar(estado)?.espera ?? 0) : undefined, { aoVivo: true, ...(etapa && { etapa }) });
}

// Which turn goes with which reply (Map message index → turn index). A stepless reply said during the turn
// or up to 15 min after its end counts; the pair closest to end wins first, and each side enters once. So the last speech of a
// pipeline stage takes the stage Trace, and a routine reply that of the turn that wrote it.
const DEPOIS_MS = 15 * 60_000;
export function casarTurnos(mensagens, turnos) {
  const pares = [];
  for (const [i, m] of (mensagens ?? []).entries()) {
    if (m?.role !== 'assistant' || (Array.isArray(m.passos) && m.passos.length) || !Number.isFinite(m.quando)) continue;
    for (const [j, t] of (turnos ?? []).entries()) {
      if (!Number.isFinite(t?.fim) || !Number.isFinite(t.desde)) continue;
      if (m.quando >= t.desde && m.quando <= t.fim + DEPOIS_MS) pares.push([Math.abs(m.quando - t.fim), i, j]);
    }
  }
  pares.sort((a, b) => a[0] - b[0]);
  const msgs = new Set(), usados = new Set(), par = new Map();
  for (const [, i, j] of pares) { if (msgs.has(i) || usados.has(j)) continue; msgs.add(i); usados.add(j); par.set(i, j); }
  return new Map([...par].sort((a, b) => a[0] - b[0]));
}

export const rotuloDoTurno = (t) => (t?.etapa ? rotuloDaEtapa(t.etapa) : tx('Resposta'));
