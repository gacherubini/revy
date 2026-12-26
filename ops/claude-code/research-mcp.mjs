// Web search MCP for the dashboard chat's Claude Code (goes in --mcp-config): web_search and web_fetch of the same free
// provider as the gateway, for every agent and every model (ops/connections/web-research.mjs). The card stage, the prospecting run and the
// review routine do not carry it. The env is built from scratch: BRAIN_RAIZ only says where the .env is whose values never go out in a query.
import { join } from "node:path";
import { raizDoMotor } from "../common/roots.mjs";

export function configMcpPesquisa({ raiz, motor = raizDoMotor(), node = process.execPath }) {
  return { pesquisa: { command: node, args: [join(motor, "ops", "connections", "web-research-mcp.mjs")], env: { BRAIN_RAIZ: raiz } } };
}
