// "Which one?": a stray "yes"/"no" in the chat decides by itself when there is only one open request; with two or more
// (from different sources: action request, skill proposal, later the event routine review) the bot asks
// which, in a numbered list, and the answer "1"/"2" chooses. The choice is valid for 10 minutes.
//
// Interface (contract shared with the event routine; do not change names):
//   Candidato = { id: string, origem: string, rotulo: string, criado: number }
//   Fonte     = { origem: string,
//                 candidatos(): Promise<Candidato[]>,   // this source's open requests, all with the same `origem`
//                 executar(c, decisao: "aceitar"|"recusar", { porEscolha: boolean }): Promise<{ resposta?: string } | undefined> }
//   criarEscolhas({ agora }) -> { guardar(chave, { decisao, candidatos }), ver(chave), tirar(chave), notar(chave, texto), nota(chave) }
//   escolhas()               -> the single process instance (globalThis[Symbol.for("brain.escolhas-do-sim")])
//   perguntaDeQual(candidatos, decisao) -> question text
//   lerEscolha(texto, guardada)         -> Candidato | null
//   responderNoCanal({ texto, decisao, chave, fontes, escolhas })
//       -> null (the message is not this module's) | {} (decided; the model goes on) | { resposta } (answer this, without the model)
//
// The sources filter by person (they only return requests of whoever is talking) and recheck the request when deciding
// (`executar` does not trust what was saved: the request may have changed or been decided another way).
// `chave` is the conversation. `decisao` is what the message says ("aceitar"/"recusar") or null if it is not yes/no.
// Fail closed: if a source fails to list, the error goes up and nothing is decided (listing only the others could
// make a "yes" apply to one request when there are two).

// The text goes out in the language of whoever is talking (tratarMensagem, channel-approval.mjs). `rotulo` stays in Portuguese and is translated only here.
import { tx, txFrase } from "../common/text.mjs";

export const VALIDADE_ESCOLHA_MS = 10 * 60 * 1000;

export function criarEscolhas({ agora = Date.now } = {}) {
  const guardadas = new Map();
  const notas = new Map();
  const viva = (mapa, chave) => {
    const g = mapa.get(chave);
    if (!g) return null;
    if (g.ate < agora()) { mapa.delete(chave); return null; }
    return g;
  };
  return {
    guardar(chave, { decisao, candidatos }) {
      guardadas.set(chave, { decisao, candidatos, ate: agora() + VALIDADE_ESCOLHA_MS });
    },
    ver(chave) { return viva(guardadas, chave); },
    tirar(chave) { guardadas.delete(chave); },
    notar(chave, texto) { notas.set(chave, { texto, ate: agora() + VALIDADE_ESCOLHA_MS }); },
    // Reads and erases.
    nota(chave) {
      const n = viva(notas, chave);
      notas.delete(chave);
      return n ? n.texto : null;
    },
  };
}

// OpenClaw calls register() more than once in the same process (same reason as reply-swap.mjs): one instance per process.
const CHAVE_GLOBAL = Symbol.for("brain.escolhas-do-sim");
export const escolhas = () => (globalThis[CHAVE_GLOBAL] ??= criarEscolhas());

// The label comes from text built by the model or from a PR title: it becomes a single line, without control/bidi, so as not to forge the list.
export const limpo = (r) => String(r ?? "").replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120);

export function perguntaDeQual(candidatos, decisao) {
  const lista = candidatos.map((c, i) => `${i + 1}. ${limpo(txFrase(c.rotulo))}`).join("\n");
  const como = tx(candidatos.length === 2 ? "Responda 1 ou 2." : "Responda com o número.");
  return `${tx`Tem ${candidatos.length} pedidos esperando:`}\n${lista}\n${tx(decisao === "recusar" ? "Recusar qual?" : "Qual?")} ${como}`;
}

// Only an integer inside the list; any other text chooses nothing.
export function lerEscolha(texto, guardada) {
  if (!guardada) return null;
  const t = String(texto ?? "").trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= guardada.candidatos.length ? guardada.candidatos[n - 1] : null;
}

export async function responderNoCanal({ texto, decisao, chave, fontes, escolhas: esc }) {
  const fonteDe = (origem) => fontes.find((f) => f.origem === origem);
  // (1) Saved choice: the answer to it takes priority and the choice is spent either way.
  const guardada = esc.ver(chave);
  if (guardada) {
    esc.tirar(chave);
    const c = lerEscolha(texto, guardada);
    if (c) {
      const f = fonteDe(c.origem);
      // Source that vanished (module turned off midway): the number decides nothing blindly and does not go to the harvest.
      if (!f) return { resposta: tx("Esse pedido não está mais esperando.") };
      return (await f.executar(c, guardada.decisao, { porEscolha: true })) ?? {};
    }
    // A "no" after "Which?" gives up: nothing is done and the question is not repeated.
    if (decisao === "recusar") return { resposta: tx("Certo, não fiz nada.") };
  }
  // (2) It is not yes/no.
  if (!decisao) return null;
  // (3) All open requests, oldest to newest (tie: by id; an invalid `criado` counts as 0).
  const todos = [];
  for (const f of fontes) todos.push(...(await f.candidatos()));
  const t = (c) => (Number.isFinite(c.criado) ? c.criado : 0);
  todos.sort((a, b) => t(a) - t(b) || String(a.id).localeCompare(String(b.id)));
  // (4)
  if (todos.length === 0) return null;
  if (todos.length === 1) {
    const f = fonteDe(todos[0].origem);
    if (!f) return null;
    return (await f.executar(todos[0], decisao, { porEscolha: false })) ?? {};
  }
  esc.guardar(chave, { decisao, candidatos: todos });
  return { resposta: perguntaDeQual(todos, decisao) };
}
