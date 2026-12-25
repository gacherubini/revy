// The command that puts an existing thread in the queue, to rehearse on conversations from before the agent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enqueue } from "./enqueue.mjs";

const agents = { porteiro: { nome: "Porteiro", openSource: { repo: "dono/projeto", account: "conta1", state: "rehearsal" } }, vendas: { nome: "Vendas" }, parado: { nome: "Parado", openSource: { repo: "dono/projeto", account: "conta1", state: "stopped" } } };
const bench = () => { const saved = []; return { saved, options: { agents, store: { enqueue: async (x) => { saved.push(x); } }, createClient: ({ repo }) => ({ thread: async (n) => ({ number: n, isPull: true, title: `${repo} ${n}`, author: "ana" }) }) } }; };

test("queues the thread with who opened it and the link", async () => {
  const { saved, options } = bench();
  await enqueue({ ...options, agent: "porteiro", numbers: ["64", "80"] });
  assert.deepEqual(saved.map((s) => [s.agent, s.repo, s.event.number, s.event.kind, s.event.author, s.event.url]), [64, 80].map((n) => ["porteiro", "dono/projeto", n, "pull", "ana", `https://github.com/dono/projeto/pull/${n}`]));
});

test("another type of agent, a stopped one or a bad number queue nothing", async () => {
  const { saved, options } = bench();
  for (const [agent, numbers] of [["vendas", ["1"]], ["parado", ["1"]], ["sumiu", ["1"]], ["porteiro", ["1", "x"]], ["porteiro", []], ["porteiro", ["0"]]]) await assert.rejects(enqueue({ ...options, agent, numbers }));
  assert.equal(saved.length, 0);
});
