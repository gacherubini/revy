// The tools of a round: what the model can read, how it ends, and what it can't choose (thread, repository, commit).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFINITIONS, runTool, rightLines, toolNames } from "./tools.mjs";

const SHA = "a".repeat(40), BASE = "b".repeat(40);
const PATCH = "@@ -1,3 +1,4 @@\n a\n-b\n+c\n+d\n e\n@@ -20,2 +21,2 @@\n x\n-y\n+z\n\\ No newline at end of file";

function bench({ isPull = true, truncated = false, notes = {}, result = null, gh = {} } = {}) {
  const calls = [], round = { id: 1, agent: "porteiro", repo: "dono/projeto", number: 5, notes: { isPull, ...(isPull && { headSha: SHA, baseSha: BASE }), ...notes }, result };
  const store = {
    noteRound: async (_id, n) => { Object.assign(round.notes, n); },
    setResult: async (_id, r) => { if (round.result) return false; round.result = r; return true; },
  };
  const say = (name, value) => async (...args) => { calls.push([name, ...args]); return value; };
  const github = { thread: say("thread", { number: 5 }), changes: say("changes", { files: [{ path: "a.js", patch: PATCH }], truncated }), file: say("file", { text: "x" }), searchCode: say("searchCode", {}), searchThreads: say("searchThreads", {}), tests: say("tests", { state: "green" }), people: async () => ["ana", "dona"], ...gh };
  return { calls, round, run: (name, args = {}) => runTool({ round, name, args, gh: github, store }) };
}
const refused = (e) => e.status >= 400 && e.status < 500;

test("the list of tools is closed, and every one refuses extra fields", async () => {
  assert.deepEqual(DEFINITIONS.map((d) => d.name), ["read_thread", "read_changes", "read_file", "search_code", "search_threads", "read_tests", "reply", "review", "ask_owner", "nothing_to_do"]);
  assert.deepEqual(toolNames().slice(0, 2), ["mcp__github__read_thread", "mcp__github__read_changes"]);
  const good = { read_file: { path: "a", version: "base" }, search_code: { text: "a" }, search_threads: { text: "a", kind: "issues" }, reply: { text: "a" }, review: { text: "a", comments: [], verdict: "needs-changes" }, ask_owner: { question: "a" }, nothing_to_do: { reason: "a" } };
  for (const d of DEFINITIONS) {
    assert.equal(d.inputSchema.additionalProperties, false);
    for (const extra of ["repo", "sha", "commit_id", "pull_number", "event"]) await assert.rejects(bench().run(d.name, { ...good[d.name], [extra]: "x" }), refused, `${d.name} ${extra}`);
  }
  for (const name of ["merge", "approve", "constructor", "__proto__", null]) await assert.rejects(bench().run(name), refused);
  for (const args of [null, [], "x"]) await assert.rejects(bench().run("read_tests", args), refused);
});

test("reading uses the commit of the round, whatever the model says", async () => {
  const b = bench();
  await b.run("read_changes"); await b.run("read_tests"); await b.run("read_file", { path: "a.js", version: "pull_request" }); await b.run("read_file", { path: "a.js", version: "base" });
  assert.deepEqual(b.calls, [["changes", 5, SHA], ["tests", SHA, { logs: true }], ["file", "a.js", SHA], ["file", "a.js", BASE]]);
  await assert.rejects(b.run("read_file", { path: "a.js", version: "main" }), refused);
});

test("another thread of the same repository can be read, and never answered", async () => {
  const b = bench();
  await b.run("read_thread"); await b.run("read_thread", { number: 9 });
  assert.deepEqual(b.calls, [["thread", 5], ["thread", 9]]);
  await assert.rejects(b.run("reply", { text: "oi", number: 9 }), refused);
});

test("an issue has no changes, tests or review", async () => {
  const b = bench({ isPull: false });
  for (const [name, args] of [["read_changes"], ["read_tests"], ["review", { text: "a", comments: [], verdict: "needs-changes" }], ["read_file", { path: "a", version: "pull_request" }]]) await assert.rejects(b.run(name, args), refused, name);
  assert.equal(b.calls.length, 0);
});

test("a round ends once, and nothing works after it", async () => {
  const b = bench();
  await b.run("reply", { text: "  Obrigado!  " });
  assert.deepEqual(b.round.result, { action: "reply", text: "Obrigado!" });
  for (const [name, args] of [["reply", { text: "de novo" }], ["nothing_to_do", { reason: "x" }], ["read_thread"]]) await assert.rejects(b.run(name, args), (e) => e.status === 409, name);
});

test("two ends at the same time: one wins and the other is told", async () => {
  const b = bench();
  const all = await Promise.allSettled([b.run("reply", { text: "um" }), b.run("ask_owner", { question: "dois" })]);
  assert.deepEqual(all.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
});

test("`ready` needs the whole diff read in this round", async () => {
  const ready = { text: "Ship.", comments: [], verdict: "ready" };
  await assert.rejects(bench().run("review", ready), refused, "not read");
  const cut = bench({ truncated: true });
  await cut.run("read_changes");
  await assert.rejects(cut.run("review", ready), refused, "cut");
  await cut.run("review", { ...ready, verdict: "needs-changes" });
  const whole = bench();
  await whole.run("read_changes"); await whole.run("review", ready);
  assert.deepEqual(whole.round.result, { action: "review", text: "Ship.", comments: [], verdict: "ready", commit: SHA });
});

test("rightLines: the lines of the new version that GitHub accepts a comment on", () => {
  assert.deepEqual([...rightLines(PATCH)], [1, 2, 3, 4, 21, 22]);
  assert.deepEqual([...rightLines("@@ -0,0 +1 @@\n+a")], [1]); assert.deepEqual([...rightLines("")], []);
});

test("a line comment outside the diff is refused, with the line to fix", async () => {
  const review = (comments) => ({ text: "Fix a.js first.", comments, verdict: "needs-changes" });
  for (const c of [{ path: "a.js", line: 10, text: "x" }, { path: "b.js", line: 1, text: "x" }]) await assert.rejects(bench().run("review", review([c])), (e) => refused(e) && e.message.includes(`${c.path}:${c.line}`));
  for (const c of [{ path: "a.js", line: "1", text: "x" }, { path: "a.js", line: 1 }, { path: "a.js", line: 1, text: "x", side: "LEFT" }, null]) await assert.rejects(bench().run("review", review([c])), refused);
  const b = bench();
  await b.run("review", review([{ path: "a.js", line: 2, text: "[must fix] x" }]));
  assert.deepEqual(b.round.result.comments, [{ path: "a.js", line: 2, text: "[must fix] x" }]);
});

test("a new commit in the middle ends in a clear refusal, not in a review of something else", async () => {
  const b = bench({ gh: { changes: async () => { throw Object.assign(new Error("new commit"), { status: 409, newCommit: true }); } } });
  await assert.rejects(b.run("review", { text: "a", comments: [], verdict: "needs-changes" }), (e) => e.newCommit === true);
  assert.equal(b.round.result, null);
});

test("texts are limited, and hidden characters leave before anything is saved", async () => {
  for (const text of ["", "   ", 3, "x".repeat(7000)]) await assert.rejects(bench().run("reply", { text }), refused);
  await assert.rejects(bench().run("review", { text: "a", comments: Array.from({ length: 31 }, () => ({ path: "a.js", line: 1, text: "x" })), verdict: "needs-changes" }), refused);
  const b = bench();
  await b.run("ask_owner", { question: "pode\u202e isto\u200b?" });
  assert.equal(b.round.result.text, "pode isto?");
});
