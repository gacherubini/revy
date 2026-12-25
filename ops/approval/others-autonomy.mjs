// An agent does not command another that acts alone (autonomy.mjs). The routine, the skill and the instruction a turned-on agent follows are orders
// to it: written by another agent, they go to the queue and wait for the owner, even in the owner's conversation. Through the question between agents it is not
// needed: the called one is bound by the most restrictive in the chain (ops/agent/delegation.mjs). Event routines and scripts already go to the queue.
// Memory, learning and log stay out: they are everyone's daily business, and what is written there is fact, not order.
import { posix } from "node:path";
import { lerAgentes, REVY } from "../agent/agents.mjs";
import { urlDoBanco } from "../common/database.mjs";
import { chaveDoAgente } from "./autonomy-database.mjs";

const ANOTACAO = /(^|\/)(MEMORY|USER|LEARNINGS|LOGS)\.md$/i;
/** Does the file tell an agent what to do? Skill, brain root document (RULES.md, AGENTS.md) and project instructions. */
export function ehOrdem(caminho) {
  const c = posix.normalize(String(caminho ?? "").replace(/\\/g, "/").trim()).replace(/^\/+/, "");
  return !ANOTACAO.test(c) && (/^skills\//i.test(c) || !c.includes("/") || /(^|\/)(INSTRUCOES|AGENTE|AGENTS|CLAUDE)\.md$/i.test(c));
}

/**
 * Is there a turned-on agent besides `quem`? `quem`: the agent writing, or null (could not tell: counts as another). `so`: looks at one
 * agent only. true, false, or null with the database down.
 */
export async function outroAgeSozinho({ raiz, banco, quem, so = null }) {
  if (!urlDoBanco({ raiz })) return false; // installation without a database: nobody can turn on
  try {
    const todos = lerAgentes(raiz), ids = (so ? [so] : Object.keys(todos)).filter((id) => id !== quem && Object.hasOwn(todos, id));
    if (!ids.length) return false;
    const lista = ids.map((id) => ({ agente: id, nascido: String(todos[id].criadoEm ?? "") })), { ligados } = await banco.estado(lista);
    return lista.some((q) => ligados.has(chaveDoAgente(q)));
  } catch { return null; }
}

/** A routine change: whose it is now, against who is asking. With the database down, waits for the owner. */
export async function rotinaDeOutroLigado({ raiz, banco, quem, rotina }) {
  if (!rotina) return false;
  const dela = rotina.agente ?? REVY;
  return dela !== quem && (await outroAgeSozinho({ raiz, banco, quem, so: dela })) !== false;
}
