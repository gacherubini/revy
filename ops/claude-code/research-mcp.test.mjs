import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { criarFluxo } from "./stream.mjs";
import { configMcpPesquisa } from "./research-mcp.mjs";
import { configuracaoDaConferencia, configuracaoDaSessao, configuracaoDoAgenteProspeccao, configuracaoDoChatDeTarefas, configuracaoDoPlano, configuracaoRestrita } from "./permissions.mjs";

const TOOLS = ["mcp__pesquisa__web_search", "mcp__pesquisa__web_fetch"];

test("configMcpPesquisa: only root in environment, and server exists", () => {
  const { pesquisa } = configMcpPesquisa({ raiz: "/srv/brain", node: "/usr/bin/node" });
  assert.equal(pesquisa.command, "/usr/bin/node");
  assert.deepEqual(pesquisa.env, { BRAIN_RAIZ: "/srv/brain" });
  assert.ok(pesquisa.args[0].endsWith(join("ops", "connections", "web-research-mcp.mjs")) && existsSync(pesquisa.args[0]));
});

test("permissions: session with search releases two tools, also in read-only chat; without it and in offline sessions, none", () => {
  const chat = { node: "node", script: "h", reposDir: "/r" };
  for (const s of [configuracaoDaSessao({ ...chat, escrita: true, pesquisa: true }), configuracaoDoChatDeTarefas({ ...chat, raiz: "/b", pesquisa: true })]) {
    assert.ok(TOOLS.every((x) => s.permissions.allow.includes(x)));
    assert.ok(!s.permissions.deny.some((x) => x === "mcp__*" || x.startsWith("mcp__pesquisa")));
  }
  assert.ok(!configuracaoDaSessao({ ...chat, escrita: true }).permissions.allow.some((x) => x.includes("pesquisa")));
  for (const s of [configuracaoDaConferencia({ node: "node" }), configuracaoDoPlano({ node: "node", hook: "h", pasta: "/p", raiz: "/b" })]) for (const x of ["mcp__*", "WebSearch", "WebFetch"]) assert.ok(s.permissions.deny.includes(x), x);
  assert.deepEqual(configuracaoRestrita(["mcp__rodada__x"]).permissions.allow, ["mcp__rodada__x"]);
});

test("Prospecting without real Claude: native search leaves allow and enters deny", () => {
  const base = { pastaDoAgente: "/b/p", raiz: "/b", node: "node", script: "h", reposDir: "/r", pesquisa: true };
  const claude = configuracaoDoAgenteProspeccao(base).permissions, outro = configuracaoDoAgenteProspeccao({ ...base, webNativa: false }).permissions;
  for (const x of ["WebSearch", "WebFetch"]) { assert.ok(claude.allow.includes(x) && !claude.deny.includes(x)); assert.ok(!outro.allow.includes(x) && outro.deny.includes(x)); }
  for (const p of [claude, outro]) assert.ok(TOOLS.every((x) => p.allow.includes(x)));
});

test("steps say same as gateway ones, with what was asked", () => {
  const f = criarFluxo({ cwd: "/w" });
  const uso = (id, name, input) => f.linha(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } })).find((e) => e.tipo === "passo");
  const busca = uso("a", TOOLS[0], { objective: "preço do café", search_queries: ["café"] }), pagina = uso("b", TOOLS[1], { url: "https://exemplo.com/a" });
  assert.deepEqual([busca.rotulo, busca.detalhe], ["Pesquisando na web", "preço do café"]);
  assert.deepEqual([pagina.rotulo, pagina.detalhe], ["Lendo uma página", "https://exemplo.com/a"]);
});
