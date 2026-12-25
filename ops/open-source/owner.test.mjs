// What goes to GitHub with the server's own login when the owner presses a button. A fake `fetch` records it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOwner } from "./owner.mjs";

const SHA = "a".repeat(40), API = "https://api.github.com/repos/dono/projeto", TOKEN = "gho_segredo";
function owner(answer) {
  const calls = [];
  const fetchImpl = async (url, o) => {
    calls.push({ url, method: o.method, body: o.body && JSON.parse(o.body), headers: o.headers, redirect: o.redirect });
    const [status, data = {}, headers = {}] = await answer(url, o);
    return new Response(status === 204 ? null : JSON.stringify(data), { status, headers });
  };
  return { calls, gh: createOwner({ repo: "dono/projeto", token: TOKEN, fetchImpl }) };
}
const run = (id, over = {}) => ({ id, head_sha: SHA, status: "completed", conclusion: "action_required", repository: { full_name: "dono/projeto" }, ...over });

test("the merge sends the reviewed commit and asks for a merge commit", async () => {
  const b = owner(() => [200, { merged: true }]);
  await b.gh.merge(64, SHA);
  assert.deepEqual([b.calls[0].method, b.calls[0].url, b.calls[0].body], ["PUT", `${API}/pulls/64/merge`, { sha: SHA, merge_method: "merge" }]);
  assert.equal(b.calls[0].headers.authorization, `Bearer ${TOKEN}`); assert.equal(b.calls[0].redirect, "manual");
});

test("a lost, cut or 5xx answer is `unsure`; a refusal isn't; no error carries the token", async () => {
  const cases = [[() => { throw new Error(`boom ${TOKEN}`); }, true], [() => [502], true], [() => [200, { merged: false }], true], [() => [409], false], [() => [405], false]];
  for (const [answer, unsure] of cases) {
    const b = owner(answer);
    await assert.rejects(b.gh.merge(64, SHA), (e) => { assert.equal(Boolean(e.unsure), unsure); assert.ok(!`${e.message} ${e.stack} ${JSON.stringify(e)} ${e.cause}`.includes(TOKEN)); return true; });
  }
});

test("an invalid commit, number or repository never leaves", async () => {
  const b = owner(() => [200]);
  for (const p of [b.gh.merge(64, "main"), b.gh.merge(-1, SHA), b.gh.blockedRuns("x"), b.gh.approve("1/..")]) await assert.rejects(p);
  assert.equal(b.calls.length, 0);
  assert.throws(() => createOwner({ repo: "../x", token: TOKEN }));
});

test("only the runs of that commit, in that repository, waiting for approval", async () => {
  const b = owner(() => [200, { total_count: 5, workflow_runs: [run(1), run(2, { head_sha: "b".repeat(40) }), run(3, { repository: { full_name: "outro/projeto" } }), run(4, { conclusion: "failure" }), run(5, { status: "in_progress", conclusion: null })] }]);
  assert.deepEqual(await b.gh.blockedRuns(SHA), [1]);
  assert.match(b.calls[0].url, new RegExp(`/actions/runs\\?head_sha=${SHA}`));
});

test("approving a run is one POST", async () => {
  const b = owner(() => [201]);
  await b.gh.approve(7);
  assert.deepEqual([b.calls[0].method, b.calls[0].url], ["POST", `${API}/actions/runs/7/approve`]);
});
