// When the service wakes the agent to answer leads. Pure functions over `controle.despertador` (one per agent):
// `agora` comes from outside. Ported from the old lib/despertador.mjs; the pending key is the conversation jid.
// The `...NoBanco` functions at the end read and write this state in `prospeccao_controle` (mudarControle locks the row).
import { mudarControle } from "./controle.mjs";

export const MAX_TENTATIVAS = 2;
/** Silence that gathers a burst and still answers fast (goal: reply within 2 min). */
export const SILENCIO_MS = 15_000;

/** `modelo` comes from the agent block (default DeepSeek); without it replies do not turn on. */
export function novoDespertador() {
  return { pendentes: {}, rodando: null, trava: null, ligado: false, modelo: null };
}

/** The column is born `{}` and may lack a field: fill it without losing what exists. */
export function lerDespertador(guardado) {
  const base = novoDespertador();
  const g = guardado && typeof guardado === "object" && !Array.isArray(guardado) ? guardado : {};
  return { ...base, ...g, pendentes: g.pendentes ?? base.pendentes };
}

/** Replies switch: off wakes nobody; on turning on, the accumulated ones come in. `modelo` (if it comes) is who answers; without it the current one stays. */
export function ligar(d, ligado, modelo) {
  d.ligado = Boolean(ligado);
  if (modelo !== undefined) d.modelo = modelo;
}

/** A lead message arrived: (re)starts counting the silence. */
export function chegou(d, jid, agora) {
  const p = (d.pendentes[jid] ??= { ultima: 0, tentativas: 0 });
  p.ultima = agora.getTime();
}

/**
 * Someone already replied (the owner from the phone, the agent, the routine by hand). With `ts` (ms of the reply),
 * it only leaves the queue if they did not write after that.
 */
export function respondida(d, jid, ts = Infinity) {
  if (d.pendentes[jid] && d.pendentes[jid].ultima <= ts) delete d.pendentes[jid];
}

/** jids ready for the agent: on, silence fulfilled, no agent running or lock. No hours. */
export function prontas(d, agora, { silencioMs = SILENCIO_MS } = {}) {
  const t = agora.getTime();
  if (!d.ligado || d.rodando || (d.trava && d.trava.ate > t)) return [];
  return Object.entries(d.pendentes).filter(([, p]) => t - p.ultima >= silencioMs).map(([jid]) => jid);
}

export function comecou(d, jids, agora, rodada = null) {
  d.rodando = { jids, desde: agora.getTime(), rodada };
}

/**
 * End of the run. ok → those who sent nothing after the start leave the pending ones (returned in
 * `respondidas`). Failure → adds an attempt; whoever reached 2 leaves and returns in `desistiu` (becomes a notice).
 */
export function terminou(d, { ok }) {
  const { jids = [], desde = 0 } = d.rodando ?? {};
  d.rodando = null;
  const desistiu = [];
  const respondidas = [];
  for (const jid of jids) {
    const p = d.pendentes[jid];
    if (!p) continue;
    if (ok) {
      if (p.ultima <= desde) {
        delete d.pendentes[jid];
        respondidas.push(jid);
      }
      continue;
    }
    p.tentativas++;
    if (p.tentativas >= MAX_TENTATIVAS) {
      delete d.pendentes[jid];
      desistiu.push(jid);
    }
  }
  return { desistiu, respondidas };
}

/** The owner stopped everything mid-round: nobody leaves the pending ones and no attempt counts. */
export function abandonou(d) {
  d.rodando = null;
}

/**
 * The owner will answer by hand: holds the agent for `minutos` (renews on each call).
 * Never shortens: a 30 min lock in the middle of a request (600 min) does not release the agent early.
 * With the agent mid-round, refuses: answering together would give two replies.
 */
export function travar(d, agora, minutos = 30) {
  if (d.rodando) return { ok: false, erro: "agente-rodando" };
  const ate = Math.max(d.trava?.ate ?? 0, agora.getTime() + minutos * 60_000);
  d.trava = { ate };
  return { ok: true, ate };
}

/** Releases the lock. Internal use (end of the request); release by hand goes through `soltarNaMao`. */
export function soltar(d) {
  d.trava = null;
}

/** Release by hand: only releases the manual pause; the request no longer holds the lock. */
export function soltarNaMao(d) {
  soltar(d);
  return { ok: true };
}

// ---------- in the database ----------

/** Changes the agent's alarm clock in a transaction (locks the control row). `fn(d, tx)` (tx = the transaction, to write together) may return a value, which comes back from here. */
export async function mudarDespertador(banco, agente, fn) {
  let saida;
  await mudarControle(banco, agente, async (c, tx) => {
    const d = lerDespertador(c.despertador);
    saida = await fn(d, tx);
    return { ...c, despertador: d };
  });
  return saida;
}

/** The lead conversation jid (the first), or null. */
export async function jidDoLead(banco, agente, lead) {
  const { rows: [c] } = await banco.consultar("select jid from prospeccao_conversas where agente = $1 and lead = $2 order by id limit 1", [agente, lead]);
  return c?.jid ?? null;
}

/** A lead message arrived (by conversation or, without it, by lead). Returns whether it went in. */
export async function chegouNoBanco(banco, { agente, conversa = null, lead = null, agora = Date.now() }) {
  let jid = null;
  if (conversa !== null && conversa !== undefined) {
    const { rows: [c] } = await banco.consultar("select jid from prospeccao_conversas where id = $1 and agente = $2", [conversa, agente]);
    jid = c?.jid ?? null;
  }
  if (!jid && lead !== null && lead !== undefined) jid = await jidDoLead(banco, agente, lead);
  if (!jid) return false;
  await mudarDespertador(banco, agente, (d) => chegou(d, jid, new Date(agora)));
  return true;
}

/** Someone replied to the lead (with the reply `ts`: only leaves if they did not write after). */
export async function respondidaNoBanco(banco, { agente, lead, jid = null, ts = Infinity }) {
  const alvo = jid ?? await jidDoLead(banco, agente, lead);
  if (!alvo) return false;
  await mudarDespertador(banco, agente, (d) => respondida(d, alvo, ts));
  return true;
}
