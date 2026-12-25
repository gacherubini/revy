// Which agent the routine proposed by the conversation will run on. The brain MCP is a single one for Revy and all the person's agents
// and does not know who called; the gateway knows. The agent comes from the context (before_tool_call hook), never from what the model writes.
import { REVY, agenteDaEntrada, pessoaDaEntrada } from "../agente/agentes.mjs";

const PROPOR_CRON_RE = /^brain_[a-z0-9-]+__propor_cron$/;
// These also say who writes (ops/aprovacao/autonomia-dos-outros.mjs), but without the context they go on: who writes stays unknown.
const ESCREVE_RE = /^brain_[a-z0-9-]+__propor(_edicao|_skill)?$/;

// before_tool_call hook: erases the model's `entrada` and `agente` and puts the context entry. Without it the tool is barred, not guessed.
export function paramsComEntradaDaRotina({ toolName, params }, ctx) {
  if (ESCREVE_RE.test(toolName ?? "")) return { params: { ...params, entrada: typeof ctx?.agentId === "string" && ctx.agentId ? ctx.agentId : null } };
  if (!PROPOR_CRON_RE.test(toolName ?? "")) return undefined;
  const { entrada: _a, agente: _b, ...resto } = params ?? {};
  if (typeof ctx?.agentId === "string" && ctx.agentId) return { params: { ...resto, entrada: ctx.agentId } };
  return { block: true, blockReason: "Não consegui identificar o agente desta conversa, então não criei a rotina." };
}

// In the brain MCP process: who is writing, or null when it cannot be known.
export function quemEscreve({ pessoa, env, entrada }) {
  if (!env?.BRAIN_MCP_AGENTE && !entrada) return null;
  try { return agenteDaProposta({ pessoa, env, entrada }) ?? REVY; } catch { return null; }
}

// In the brain MCP process: the agent the routine runs on (undefined = Revy). The environment (Claude Code) beats the entry.
export function agenteDaProposta({ pessoa, env, entrada }) {
  const doAmbiente = env?.BRAIN_MCP_AGENTE;
  if (typeof doAmbiente === "string" && doAmbiente) return doAmbiente === REVY ? undefined : doAmbiente;
  if (!entrada) return undefined;
  if (pessoaDaEntrada(entrada) !== pessoa) throw new Error("rotina de outra pessoa");
  const agente = agenteDaEntrada(entrada);
  return agente === REVY ? undefined : agente;
}
