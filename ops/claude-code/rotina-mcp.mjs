// Routines MCP for the dashboard's Claude Code (goes in --mcp-config): the same brain-mcp as the gateway, only with the tools
// `propor_cron` and `crons` (BRAIN_MCP_SO). Which agent the conversation belongs to goes in the process environment (BRAIN_MCP_AGENTE), which the
// model does not control: the routine is born running on that agent. Revy is "revy". The env is built from scratch: nothing from .env gets in.
import { join } from "node:path";
import { raizDoMotor } from "../comum/raizes.mjs";
import { REVY } from "../agente/agentes.mjs";

export function configMcpRotina({ raiz, motor = raizDoMotor(), pessoa, agente = REVY, node = process.execPath }) {
  return { rotina: {
    command: node,
    args: [join(motor, "ops", "empresa", "brain-mcp.mjs")],
    env: { BRAIN_PESSOA: pessoa, BRAIN_RAIZ: raiz, BRAIN_MCP_SO: "rotina", BRAIN_MCP_AGENTE: agente || REVY },
  } };
}
