// What the owner's Telegram conversation with a dashboard agent remembers (estado/telegram-cards.json, outside git):
// - `foco[agent]`: the card being talked about now (that of the last notification sent by the bot, or the last the owner created or
//   touched there) and when. The next message goes to it (site/server/telegram-dashboard.mjs).
// - `cards[number]`: the card whose last message from the owner came from Telegram. The speeches answering the owner and the card
//   questions go there too. A message from the owner through the dashboard removes the mark: the reply stays where they wrote last.
// - `conversas[agent]`: the day's Prospecting conversation over Telegram ({ id, dia }).
// A broken file counts as empty; writing is atomic. Only the dashboard writes here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gravarAtomico } from "../common/util.mjs";

const arquivo = (raiz) => join(raiz, "estado", "telegram-cards.json");
const objeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function ler(raiz) {
  try {
    const d = JSON.parse(readFileSync(arquivo(raiz), "utf8"));
    return { foco: objeto(d?.foco) ? d.foco : {}, cards: objeto(d?.cards) ? d.cards : {}, conversas: objeto(d?.conversas) ? d.conversas : {} };
  } catch {
    return { foco: {}, cards: {}, conversas: {} };
  }
}
const gravar = (raiz, d) => gravarAtomico(arquivo(raiz), JSON.stringify(d) + "\n");
const numeroValido = (n) => Number.isSafeInteger(n) && n > 0;

/** The agent's focused card: { numero, quando } or null. */
export function lerFoco(raiz, agente) {
  const f = ler(raiz).foco[agente];
  return f && numeroValido(f.numero) && Number.isFinite(f.quando) ? { numero: f.numero, quando: f.quando } : null;
}

export function marcarFoco(raiz, agente, numero, agora = Date.now()) {
  if (typeof agente !== "string" || !agente || !numeroValido(numero)) return;
  const d = ler(raiz);
  d.foco[agente] = { numero, quando: agora };
  gravar(raiz, d);
}

/** The owner's last message to the card came from Telegram. */
export function ligarCard(raiz, numero, agora = Date.now()) {
  if (!numeroValido(numero)) return;
  const d = ler(raiz);
  d.cards[String(numero)] = { quando: agora };
  gravar(raiz, d);
}

/** The owner wrote to the card through the dashboard: replies stay on the dashboard. */
export function desligarCard(raiz, numero) {
  if (!numeroValido(numero)) return;
  const d = ler(raiz);
  if (!Object.hasOwn(d.cards, String(numero))) return;
  delete d.cards[String(numero)];
  gravar(raiz, d);
}

export const cardLigado = (raiz, numero) => numeroValido(numero) && Object.hasOwn(ler(raiz).cards, String(numero));

/** The agent's conversation of the day ({ id, dia }) over Telegram, or null if there is none for this day. */
export function conversaDoDia(raiz, agente, dia) {
  const c = ler(raiz).conversas[agente];
  return c && c.dia === dia && typeof c.id === "string" ? c.id : null;
}

export function guardarConversaDoDia(raiz, agente, dia, id) {
  const d = ler(raiz);
  d.conversas[agente] = { id, dia };
  gravar(raiz, d);
}
