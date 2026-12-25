// The MCP of a round: a thin bridge. It has the round's token and nothing else, and all it does is call the dashboard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { mcpConfig } from "./mcp.mjs";
import { TALK_DEFINITIONS } from "./talk.mjs";

test("the token goes in the environment of the config file, never in the arguments, and no key of GitHub goes along", () => {
  const { github, ...others } = mcpConfig({ round: 7, token: "SEGREDO-123", port: 4321 });
  assert.deepEqual(others, {});
  assert.ok(!JSON.stringify(github.args).includes("SEGREDO-123"));
  assert.deepEqual(Object.keys(github.env).sort(), ["OPEN_SOURCE_KIND", "OPEN_SOURCE_PORT", "OPEN_SOURCE_ROUND", "OPEN_SOURCE_TOKEN"]);
});

test("over stdio: lists the tools, calls the dashboard with the token and gives back the answer or the refusal", async (t) => {
  const asked = [];
  const server = createServer(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    asked.push([req.method, req.url, req.headers.authorization, JSON.parse(body)]);
    const ok = JSON.parse(body).name === "read_thread";
    res.writeHead(ok ? 200 : 409, { "content-type": "application/json" }).end(JSON.stringify(ok ? { result: { title: "oi" } } : { erro: "this round has already ended" }));
  }).listen(0, "127.0.0.1");
  await once(server, "listening"); t.after(() => server.close());
  const { github } = mcpConfig({ round: 7, token: "t0", port: server.address().port });
  const child = spawn(github.command, github.args, { env: github.env, stdio: ["pipe", "pipe", "inherit"] }); t.after(() => child.kill());
  let buffer = ""; const waiting = new Map();
  child.stdout.on("data", (d) => { buffer += d; for (let i; (i = buffer.indexOf("\n")) >= 0;) { const m = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1); waiting.get(m.id)(m); } });
  const ask = (id, method, params) => new Promise((done) => { waiting.set(id, done); child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); });
  assert.equal((await ask(1, "initialize", {})).result.serverInfo.name, "github");
  assert.equal((await ask(2, "tools/list")).result.tools.length, 10);
  const good = (await ask(3, "tools/call", { name: "read_thread", arguments: {} })).result;
  assert.deepEqual([good.isError, JSON.parse(good.content[0].text)], [false, { title: "oi" }]);
  const bad = (await ask(4, "tools/call", { name: "reply", arguments: { text: "a" } })).result;
  assert.equal(bad.isError, true); assert.match(bad.content[0].text, /already ended/);
  assert.deepEqual(asked[0], ["POST", "/api/open-source/round/7/tool", "Bearer t0", { name: "read_thread", args: {} }]);
  assert.ok((await ask(5, "resources/list")).error);

  const talk = mcpConfig({ kind: "talk", round: 7, token: "t0", port: server.address().port }).github;
  const other = spawn(talk.command, talk.args, { env: talk.env, stdio: ["pipe", "pipe", "inherit"] }); t.after(() => other.kill());
  const lines = createInterface({ input: other.stdout })[Symbol.asyncIterator]();
  const say = async (m) => { other.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, ...m })}\n`); return JSON.parse((await lines.next()).value); };
  assert.deepEqual((await say({ method: "tools/list" })).result.tools.map((x) => x.name), TALK_DEFINITIONS.map((d) => d.name));
  await say({ method: "tools/call", params: { name: "read_thread", arguments: { number: 1 } } });
  assert.equal(asked.at(-1)[1], "/api/open-source/talk/7/tool");
});
