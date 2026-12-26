#!/usr/bin/env node
// The MCP of a round, or of a talk with the owner (`kind`), over stdio (one JSON message per line). It has no key of GitHub and no database: each tools/call becomes a
// POST to the dashboard on this machine, with the token of the round. The token comes from the `env` of the --mcp-config (a 0600
// file written by the runner), never from the arguments.
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { aCadaLinha } from "../common/lines.mjs";
import { raizDoMotor } from "../common/roots.mjs";
import { TALK_DEFINITIONS } from "./talk.mjs";
import { DEFINITIONS, SERVER } from "./tools.mjs";

export function mcpConfig({ kind = "round", round, token, port, engine = raizDoMotor(), node = process.execPath }) {
  return { [SERVER]: { command: node, args: [join(engine, "ops", "open-source", "mcp.mjs")], env: { OPEN_SOURCE_KIND: kind, OPEN_SOURCE_ROUND: String(round), OPEN_SOURCE_TOKEN: token, OPEN_SOURCE_PORT: String(port) } } };
}

async function callDashboard(env, name, args) {
  const r = await fetch(`http://127.0.0.1:${env.OPEN_SOURCE_PORT}/api/open-source/${env.OPEN_SOURCE_KIND === "talk" ? "talk" : "round"}/${env.OPEN_SOURCE_ROUND}/tool`, {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${env.OPEN_SOURCE_TOKEN}` }, body: JSON.stringify({ name, args }), signal: AbortSignal.timeout(180_000),
  });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(body?.erro ?? `the dashboard answered ${r.status}`);
  return body.result;
}

function serve(env, { input = process.stdin, output = process.stdout } = {}) {
  const send = (message) => output.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  aCadaLinha(input, async (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.id === undefined) return;
    if (m.method === "initialize") return send({ id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: SERVER, version: "1.0.0" } } });
    if (m.method === "ping") return send({ id: m.id, result: {} });
    if (m.method === "tools/list") return send({ id: m.id, result: { tools: env.OPEN_SOURCE_KIND === "talk" ? TALK_DEFINITIONS : DEFINITIONS } });
    if (m.method !== "tools/call") return send({ id: m.id, error: { code: -32601, message: "unknown method" } });
    let result;
    try { result = { content: [{ type: "text", text: JSON.stringify(await callDashboard(env, m.params?.name, m.params?.arguments ?? {})) }], isError: false }; } catch (e) { result = { content: [{ type: "text", text: `Error: ${e.message}` }], isError: true }; }
    send({ id: m.id, result });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) serve(process.env);
