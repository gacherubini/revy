// Who may talk to the open source agent: the owner, in the dashboard, by its own path (talk.mjs). It reads text written by strangers,
// so that text can't reach an agent that has tools, and the owner's memory can't reach it: every other path is refused here.
import { lerAgentes, tipoDoAgente } from "../agente/agentes.mjs";
import { erro } from "../comum/util.mjs";
import { NO_CHAT, OPEN_SOURCE } from "./config.mjs";

export const isOpenSource = (agent) => tipoDoAgente(agent) === OPEN_SOURCE;

/** An unreadable registry says no: whoever asks fails on its own reading right after. */
export function isOpenSourceId(raiz, id) {
  try { const agents = lerAgentes(raiz); return typeof id === "string" && Object.hasOwn(agents, id) && isOpenSource(agents[id]); } catch { return false; }
}

export function refuseChat(raiz, id) {
  if (isOpenSourceId(raiz, id)) throw erro(409, NO_CHAT);
}
