// The Telegram of agents working in the dashboard. The Developer (pipeline) chat and the Prospecting one run in the dashboard's Claude Code,
// not in the gateway (the same rule as ops/rotinas/no-chat.mjs). When the owner writes to one of their bots, the plugin hook
// (ops/agente/plugin/index.js) hands the message to the dashboard over this bridge, before the gateway model: the dashboard creates or touches the
// card through the same routes as the screen (site/servidor/telegram-painel.mjs) or runs the Prospecting turn with the same tools.
// Whoever is not the owner (collaborator) goes on through the gateway, as always. With the dashboard down, the bridge returns null and the gateway
// answers as before.
//
// The bridge is a dashboard loopback route (/api/canal/telegram) with a token. The dashboard writes { porta, token } in
// estado/canal-interno.json (0600) when it opens the port; the plugin reads it on every message. estado/ stays outside git and the agent does not read it.
import { randomBytes } from "node:crypto";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REVY, agenteDaEntrada, lerAgentes, pessoaDaEntrada, tipoDoAgente } from "../agente/agentes.mjs";
import { moduloLigado } from "../comum/cliente.mjs";
import { gravarAtomico } from "../comum/util.mjs";
import { lerPessoas } from "../pessoas/pessoa.mjs";
import { OPEN_SOURCE } from "../open-source/config.mjs";

export const ROTA_CANAL_TELEGRAM = "/api/canal/telegram";
export const LIMITE_CANAL = 16 * 1024;
const arquivoCanal = (raiz) => join(raiz, "estado", "canal-interno.json");

// The agent type that works on the dashboard through Telegram, with its module on: "desenvolvedor", "prospeccao", "open-source" or null.
export function tipoNoPainel(raiz, agente) {
  const tipo = tipoDoAgente(agente);
  if (tipo === "desenvolvedor") return moduloLigado("desenvolvedor", raiz) ? tipo : null;
  if (tipo === "prospeccao") return moduloLigado("prospeccao", raiz) ? tipo : null;
  // Always: the dashboard answers that it does not chat, without going through any model.
  if (tipo === OPEN_SOURCE) return tipo;
  return null;
}

// The gateway entry (`person--agent`) that goes to the dashboard: the person is the owner and the agent works in the dashboard. Otherwise null.
// Reads the registry on every call: changing the agent type or owner applies without restarting.
export function entradaDoPainel(raiz, entrada) {
  if (typeof entrada !== "string" || !entrada.includes("--")) return null;
  const pessoa = pessoaDaEntrada(entrada), agente = agenteDaEntrada(entrada);
  if (agente === REVY) return null;
  try {
    if (lerPessoas(raiz)[pessoa]?.dono !== true) return null;
    const agentes = lerAgentes(raiz);
    if (!Object.hasOwn(agentes, agente)) return null;
    const tipo = tipoNoPainel(raiz, agentes[agente]);
    return tipo ? { pessoa, agente, tipo } : null;
  } catch {
    return null;
  }
}

/** The dashboard, on opening the port: a new token on every start. `host`: the address it listens on (::1 counts; otherwise 127.0.0.1). */
export function abrirCanalInterno(raiz, porta, token = randomBytes(32).toString("base64url"), host = "127.0.0.1") {
  const arquivo = arquivoCanal(raiz);
  gravarAtomico(arquivo, JSON.stringify({ porta, token, ...(host === "::1" && { host: "::1" }) }) + "\n");
  if (process.platform !== "win32") { try { chmodSync(arquivo, 0o600); } catch { /* the file stayed; only the mode did not */ } }
  return token;
}

export function lerCanalInterno(raiz) {
  try {
    const d = JSON.parse(readFileSync(arquivoCanal(raiz), "utf8"));
    return Number.isInteger(d?.porta) && d.porta > 0 && d.porta < 65536 && typeof d.token === "string" && d.token.length >= 32 ? d : null;
  } catch {
    return null;
  }
}

const chamarPainel = async (canal, corpo, buscar, tempoMs) => {
  const r = await buscar(`http://${canal.host === "::1" ? "[::1]" : "127.0.0.1"}:${canal.porta}${ROTA_CANAL_TELEGRAM}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${canal.token}` },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(tempoMs),
  });
  return r.ok ? r.json().catch(() => null) : null;
};

/**
 * The plugin side: hands the message to the dashboard. Returns { tratada, resposta?, manterProposta? } or null (dashboard down, old
 * token, error, or the message is not for the dashboard): with null the gateway goes on as before. `proposta`: the card proposal Dev made
 * in the previous reply (ops/canal/proposta-de-card.mjs); `manterProposta`: the dashboard asked which card the "sim" means, and the
 * proposal counts for the next message. Never throws.
 */
export async function entregarAoPainel({ raiz, entrada, texto, proposta = null, buscar = fetch, tempoMs = 25_000 }) {
  const canal = lerCanalInterno(raiz);
  if (!canal || typeof texto !== "string" || !texto.trim()) return null;
  try {
    const d = await chamarPainel(canal, { entrada, texto, ...(proposta && { proposta }) }, buscar, tempoMs);
    if (d?.tratada !== true) return null;
    return { tratada: true, ...(typeof d.resposta === "string" && d.resposta.trim() && { resposta: d.resposta }), ...(d.manterProposta === true && { manterProposta: true }) };
  } catch {
    return null;
  }
}

/** The dashboard note for Dev's prompt in the loose conversation (the cards in progress). "" if the dashboard does not answer. Never throws. */
export async function contextoDoPainel({ raiz, entrada, buscar = fetch, tempoMs = 3000 }) {
  const canal = lerCanalInterno(raiz);
  if (!canal) return "";
  try {
    const d = await chamarPainel(canal, { entrada, contexto: true }, buscar, tempoMs);
    return typeof d?.nota === "string" ? d.nota : "";
  } catch {
    return "";
  }
}
