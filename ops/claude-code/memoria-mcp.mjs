// "Learns with you" MCP for the dashboard's Claude Code (goes in --mcp-config): the same brain-mcp as the gateway, only with the
// `aprender` tool (BRAIN_MCP_SO). Which agent the conversation belongs to goes in the process environment (BRAIN_MCP_AGENTE), which the model does not
// control; Revy is "revy". The env is built from scratch: nothing from the brain .env gets in.
import { join } from "node:path";
import { raizDoMotor } from "../comum/raizes.mjs";
import { REVY } from "../agente/agentes.mjs";

export function configMcpMemoria({ raiz, motor = raizDoMotor(), pessoa, agente = REVY, node = process.execPath }) {
  return { memoria: {
    command: node,
    args: [join(motor, "ops", "empresa", "brain-mcp.mjs")],
    env: { BRAIN_PESSOA: pessoa, BRAIN_RAIZ: raiz, BRAIN_MCP_SO: "aprender", BRAIN_MCP_AGENTE: agente || REVY },
  } };
}
