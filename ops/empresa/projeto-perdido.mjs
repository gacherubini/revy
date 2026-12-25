// What the agent already read does not vanish when it loses a project. Here is when each agent last lost access: a conversation
// it started before that does not go on with it, and Telegram and WhatsApp ones restart (ops/canal/sessoes.mjs).
// The account comes from comparing the last seen list with the current one, so a change made by hand in the file also counts.
import { join } from "node:path";
import { ehObjeto, erro, gravarAtomico, lerJson } from "../comum/util.mjs";
import { REVY, lerAgentes } from "../agente/agentes.mjs";
import { agenteVe, lerAcesso, projetosDoAgente } from "./projetos-do-agente.mjs";

const arquivo = (raiz) => join(raiz, "estado", "projetos-perdidos.json");
const TODOS = "*", MAX_CORTADAS = 200;
export const NAO_CONTINUA = "Os projetos deste agente mudaram, e esta conversa não continua com ele. Ela fica guardada aqui; abra uma nova para seguir.";
export const SEM_RESUMO = "Este agente não vê todos os projetos, então não recebe o resumo de outra conversa. Escreva aqui o que ele precisa saber.";

// { <agent>: { via: [last seen slugs], perdidos: { <slug> | "*": when }, cortadas: [conversations] } }, only of whoever has a list.
// A project that comes back leaves perdidos.
function comparar(antes, lista, agora) {
  const via = Array.isArray(antes?.via) ? antes.via : null, perdidos = ehObjeto(antes?.perdidos) ? { ...antes.perdidos } : {};
  for (const s of via ?? [TODOS]) if (!lista.includes(s)) perdidos[s] = agora;
  for (const s of lista) delete perdidos[s];
  return { via: [...lista].sort(), perdidos, cortadas: Array.isArray(antes?.cortadas) ? antes.cortadas : [] };
}

function atualizar(raiz, agora, mudar = () => {}) {
  const acesso = lerAcesso(raiz), lido = lerJson(arquivo(raiz), {}), antes = ehObjeto(lido) ? lido : {}, depois = {};
  for (const id of Object.keys(lerAgentes(raiz))) {
    const lista = Object.hasOwn(acesso, id) ? projetosDoAgente(raiz, id) : null;
    if (lista !== null) depois[id] = comparar(antes[id], lista, agora);
  }
  mudar(depois);
  if (JSON.stringify(antes) !== JSON.stringify(depois)) gravarAtomico(arquivo(raiz), JSON.stringify(depois));
  return depois;
}
const ultima = (d) => Math.max(0, ...Object.values(d?.perdidos ?? {}).filter(Number.isFinite));

/** Notes what changed since the last look and returns { <agent>: when it lost } of whoever lost something. An unreadable rule throws. */
export function anotarPerdas(raiz, agora = Date.now()) {
  return Object.fromEntries(Object.entries(atualizar(raiz, agora)).map(([id, d]) => [id, ultima(d)]).filter(([, q]) => q > 0));
}

/** May the conversation the agent started at `desde` (ms) go on with it? Without knowing since when, or with an unreadable rule, no. */
export function conversaContinua(raiz, agente, { conversa = null, projeto = null, desde, agora = Date.now() } = {}) {
  const quem = agente || REVY;
  if (projetosDoAgente(raiz, quem) === null) return true;
  if (projeto && !agenteVe(raiz, quem, `Projects/${projeto}`)) return false;
  let d;
  try { d = atualizar(raiz, agora)[quem]; } catch { return false; }
  if (!d || d.cortadas.includes(conversa)) return false;
  return !ultima(d) || (Number.isFinite(desde) && desde > ultima(d));
}
export function exigirConversa(raiz, agente, dela) {
  if (!conversaContinua(raiz, agente, dela)) throw Object.assign(erro(409, NAO_CONTINUA), { codigo: "conversa-encerrada" });
}

/** For search: { perdeu, cortadas }. An agent conversation started up to `perdeu` (ms) may have what it no longer sees. */
export function antesDaPerda(raiz, agente, agora = Date.now()) {
  const d = atualizar(raiz, agora)[agente];
  return { perdeu: ultima(d), cortadas: d?.cortadas ?? [] };
}

/** After the turn: if the agent lost a project while it was running, the conversation may have what it read before and does not go on. */
export function turnoTerminou(raiz, agente, conversa, comecou, agora = Date.now()) {
  const quem = agente || REVY;
  try {
    if (typeof conversa !== "string" || projetosDoAgente(raiz, quem) === null) return;
    atualizar(raiz, agora, (depois) => {
      const d = depois[quem];
      if (d && ultima(d) >= comecou && !d.cortadas.includes(conversa)) d.cortadas = [...d.cortadas, conversa].slice(-MAX_CORTADAS);
    });
  } catch { /* unreadable rule: the next message already closes */ }
}

/** A summary of another conversation arrives ready from the screen, without saying where it came from: whoever has a list does not receive it. */
export function exigirSemResumo(raiz, agente, resumo) {
  if (resumo && projetosDoAgente(raiz, agente || REVY) !== null) throw erro(409, SEM_RESUMO);
}
