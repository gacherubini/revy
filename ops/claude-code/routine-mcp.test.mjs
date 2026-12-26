import { test } from "node:test";
import assert from "node:assert/strict";
import { configMcpRotina } from "./routine-mcp.mjs";

test("configMcpRotina builds server with agent in environment", () => {
  const c = configMcpRotina({ raiz: "/r", motor: "/m", pessoa: "gustavo", agente: "prospeccao", node: "node" });
  assert.equal(c.rotina.command, "node");
  assert.match(c.rotina.args[0].replace(/\\/g, "/"), /\/m\/ops\/company\/brain-mcp\.mjs$/);
  assert.deepEqual(c.rotina.env, { BRAIN_PESSOA: "gustavo", BRAIN_RAIZ: "/r", BRAIN_MCP_SO: "rotina", BRAIN_MCP_AGENTE: "prospeccao" });
});

test("without agent, it is Revy", () => {
  const c = configMcpRotina({ raiz: "/r", motor: "/m", pessoa: "gustavo", node: "node" });
  assert.equal(c.rotina.env.BRAIN_MCP_AGENTE, "revy");
});
