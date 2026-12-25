// Team MCP for the dashboard chat's Claude Code (goes in --mcp-config): the same brain-mcp as the gateway, only with the
// `perguntar_ao_agente` tool (BRAIN_MCP_SO). Who asks and from where go in the process environment, which the model does not control:
// BRAIN_MCP_CHAVE is the conversation key (agent:<entrada>:explicit:<conversa>, the same shape as the dashboard conversation in the
// gateway), and it is what tells the delegation who is waiting and where the called agent's "yes" lands. Revy is "revy".
// Chat only: the card stage does not carry this MCP. The env is built from scratch: nothing from the brain .env gets in.
import { join } from "node:path";
import { raizDoMotor } from "../comum/raizes.mjs";
import { idDaEntrada, REVY } from "../agente/agentes.mjs";

export function configMcpEquipe({ raiz, motor = raizDoMotor(), pessoa, agente = REVY, conversa, node = process.execPath }) {
  const entrada = idDaEntrada(pessoa, agente || REVY);
  return { equipe: {
    command: node,
    args: [join(motor, "ops", "empresa", "brain-mcp.mjs")],
    env: { BRAIN_PESSOA: pessoa, BRAIN_RAIZ: raiz, BRAIN_MCP_SO: "equipe", BRAIN_MCP_AGENTE: agente || REVY, BRAIN_MCP_CHAVE: `agent:${entrada}:explicit:${String(conversa).toLowerCase()}` },
  } };
}
