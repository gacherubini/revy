// Which account the action goes out from: { id, apelido }, or null when there is no way to know. It serves "Always allow", which is per account, and the
// usage log. Reads only what is on disk; the one who checks the account with Composio is the adapter (ops/connections/composio-mcp.mjs).
import { contasDoDono, nomearContas } from "../connections/composio-mcp.mjs";
import { lerIntegracoesAtivas } from "../connections/integrations.mjs";
import { agenteDaEntrada, pessoaDaEntrada } from "../agent/agents.mjs";
import { donoDe, lerPessoas } from "../people/person.mjs";

const semRede = async () => { throw new Error("sem rede"); };

// The app of a Composio tool: the one in the installation list, or the start of the name.
function appDe(raiz, tool) {
  const kits = Object.entries(lerIntegracoesAtivas(raiz).composio?.toolkits ?? {});
  return kits.find(([, ts]) => ts.some((t) => t.toLowerCase() === tool.toLowerCase()))?.[0] ?? tool.split("_")[0].toLowerCase();
}

export const contaDaAcao = (raiz) => async ({ entrada, toolName, params }) => {
  const [, servidor, tool] = /^(.+?)__(.+)$/.exec(String(toolName ?? "")) ?? [];
  if (!servidor || servidor === "playwright") return null;
  // Account outside Composio: each server is a single account, without the entry in the name.
  if (!/^composio(_|$)/i.test(servidor)) return { id: servidor.toLowerCase().replace(new RegExp(`_${entrada}$`, "i"), ""), apelido: "" };
  const dono = donoDe(lerPessoas(raiz)), app = appDe(raiz, tool), pedida = params?.conta;
  if (!dono) return null;
  const permitidas = await contasDoDono({ raiz, pessoa: dono, agente: agenteDaEntrada(entrada), falante: pessoaDaEntrada(entrada), apps: [app], chamar: semRede })(app);
  if (permitidas === null) return pedida === undefined ? { id: "unica", apelido: "" } : null;
  const nomeadas = nomearContas(permitidas);
  if (pedida === undefined) return nomeadas.length === 1 ? nomeadas[0] : null;
  return typeof pedida === "string" ? nomeadas.find((c) => c.apelido.toLowerCase() === pedida.trim().toLowerCase() || c.id === pedida) ?? null : null;
};
