// Prospecting MCP for the dashboard's Claude Code (goes in --mcp-config): the same brain-mcp as the gateway, only with the four
// prospeccao_* tools (BRAIN_MCP_SO) and with Claude as the default sending model. The env is built from scratch: nothing from the brain .env
// passes beyond what the prospecting client reads (ops/connections/prospecting.mjs). PATH and HOME Claude Code already gives the MCP process.
import { join } from "node:path";
import { raizDoMotor } from "../common/roots.mjs";

const DO_CLIENTE = ["PROSPECCAO_TOKEN", "PROSPECCAO_PORTA"];

export function configMcpProspeccao({ raiz, motor = raizDoMotor(), pessoa, env = process.env, node = process.execPath }) {
  const doCliente = Object.fromEntries(DO_CLIENTE.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));
  return { prospeccao: {
    command: node,
    args: [join(motor, "ops", "company", "brain-mcp.mjs")],
    env: { BRAIN_PESSOA: pessoa, BRAIN_RAIZ: raiz, BRAIN_MCP_SO: "prospeccao", BRAIN_MCP_MODELO_PROSPECCAO: "claude", ...doCliente },
  } };
}
