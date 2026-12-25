// Pause and resume an agent's prospecting from outside the agent chat: Revy's scheduled routine calls this through the tools
// prospeccao_pausar and prospeccao_retomar. Local effect (a prospeccao_controle row), without "yes". Paused = no opening
// or reminder goes out; replies to whoever is already talking continue (the dispatch holds them).
import { lerAgentes, tipoDoAgente } from "../agente/agentes.mjs";
import { erro } from "../comum/util.mjs";
import { mudarControle } from "./controle.mjs";

/** `agente` is the id of a prospecting agent. Returns `{ agente, pausado }`; a non-prospecting id is 404. */
export async function pausarAgente({ banco, raiz, agente, pausado }) {
  const agentes = lerAgentes(raiz);
  if (typeof agente !== "string" || !Object.hasOwn(agentes, agente) || tipoDoAgente(agentes[agente]) !== "prospeccao") {
    throw erro(404, "Esse agente não existe ou não é de prospecção.");
  }
  await mudarControle(banco, agente, (c) => ({ ...c, pausado: pausado === true }));
  return { agente, pausado: pausado === true };
}
