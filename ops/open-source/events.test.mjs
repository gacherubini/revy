// What counts as "something arrived": who wrote it, when, and what was already there when the agent started.
import { test } from "node:test";
import assert from "node:assert/strict";
import { detect } from "./events.mjs";
import { PULLS_PER_CHECK } from "./github.mjs";

const T0 = Date.parse("2026-12-25T12:00:00Z"), MIN = 60_000, OWNER = "dona";
const sha = (c) => c.repeat(40);
const pull = (number, over = {}) => ({ number, title: `PR ${number}`, author: "ana", bot: false, createdAt: T0 + MIN, draft: false, headSha: sha("a"), url: `u/${number}`, ...over });
const issue = (number, over = {}) => ({ number, title: `Issue ${number}`, author: "ana", bot: false, createdAt: T0 + MIN, isPull: false, url: `u/${number}`, ...over });
const comment = (id, number, over = {}) => ({ id, number, author: "ana", bot: false, createdAt: T0 + MIN, url: `u/${number}#${id}`, ...over });

function github({ issues = [], comments = [], lineComments = [], pulls = [], reviews = {}, tests = {} } = {}) {
  const asked = [];
  const after = (list) => async ({ since }) => { asked.push(since); return list.filter((x) => x.createdAt >= since); };
  return { asked, issues: after(issues), comments: after(comments), lineComments: after(lineComments), openPulls: async () => pulls, reviews: async (n) => reviews[n] ?? [], tests: async (s) => ({ state: tests[s] ?? "absent", checks: [] }) };
}
const start = async (gh = github(), now = T0) => (await detect({ gh, saved: null, owner: OWNER, now })).next;
const later = async (saved, gh, now = T0 + 2 * MIN) => detect({ gh, saved, owner: OWNER, now });
const keys = (r) => r.events.map((e) => e.key);

test("the first reading only takes note of what is there", async () => {
  const gh = github({ issues: [issue(1, { createdAt: T0 - MIN })], pulls: [pull(2), pull(3, { draft: true })], tests: { [sha("a")]: "failed" } });
  const r = await detect({ gh, saved: null, owner: OWNER, now: T0 });
  assert.deepEqual(r.events, []);
  assert.deepEqual(r.next, { baseline: T0, cursor: T0, heads: { 2: { sha: sha("a"), tests: "failed" } } });
  assert.deepEqual((await later(r.next, gh)).events, [], "and the next one doesn't fire them");
});

test("a new issue, PR, comment, line comment and review each become an event", async () => {
  const gh = github({ issues: [issue(5), issue(6, { isPull: true })], comments: [comment(70, 5)], lineComments: [comment(80, 6)], pulls: [pull(6)], reviews: { 6: [{ ...comment(90, 6), state: "COMMENTED", empty: false }] } });
  const r = await later(await start(), gh);
  assert.deepEqual(keys(r).sort(), [`comment:70`, "issue:5", "line:80", `pr:6@${sha("a")}`, "review:90"].sort());
  assert.deepEqual(r.events.find((e) => e.key === "issue:5"), { key: "issue:5", kind: "issue", number: 5, author: "ana", title: "Issue 5", url: "u/5", at: T0 + MIN });
});

test("what happened before the start stays out, even inside the overlap", async () => {
  const gh = github({ comments: [comment(1, 5, { createdAt: T0 - 1 })] });
  assert.deepEqual((await later(await start(), gh)).events, []);
  assert.equal(gh.asked[0], T0);
});

test("the reading goes back a little, so a late item isn't lost", async () => {
  const gh = github();
  await detect({ gh, saved: { baseline: T0, cursor: T0 + 60 * MIN, heads: {} }, owner: OWNER, now: T0 + 62 * MIN });
  assert.equal(gh.asked[0], T0 + 50 * MIN);
});

test("bots and the owner don't fire; an outsider on the owner's PR does", async () => {
  const gh = github({ issues: [issue(1, { bot: true }), issue(2, { author: "Dona" })], comments: [comment(3, 9, { author: "x[bot]", bot: true }), comment(4, 9, { author: "dona" }), comment(5, 9)], pulls: [pull(9, { author: "dona" }), pull(10, { bot: true, author: "x[bot]" })] });
  assert.deepEqual(keys(await later(await start(), gh)), ["comment:5"]);
});

test("a draft waits until it is ready, and new commits are told apart from a new PR", async () => {
  const first = await start(github({ pulls: [pull(7, { draft: true, createdAt: T0 - MIN })] }));
  const ready = await later(first, github({ pulls: [pull(7, { createdAt: T0 - MIN })] }));
  assert.deepEqual(ready.events.map((e) => [e.key, e.kind]), [[`pr:7@${sha("a")}`, "pull"]]);
  const pushed = await later(ready.next, github({ pulls: [pull(7, { headSha: sha("b") })] }), T0 + 4 * MIN);
  assert.deepEqual(pushed.events.map((e) => [e.key, e.kind, e.at]), [[`pr:7@${sha("b")}`, "commits", T0 + 4 * MIN]]);
  assert.deepEqual((await later(pushed.next, github({ pulls: [pull(7, { headSha: sha("b") })] }), T0 + 6 * MIN)).events, []);
});

test("a PR that goes back to draft and returns with the same commit fires nothing", async () => {
  const seen = await start(github({ pulls: [pull(7)] }));
  const draft = await later(seen, github({ pulls: [pull(7, { draft: true })] }));
  assert.deepEqual((await later(draft.next, github({ pulls: [pull(7)] }))).events, []);
});

test("only failing tests fire, once they turn failed, and not on the owner's PR", async () => {
  const s = sha("a"), seen = await start(github({ pulls: [pull(7), pull(8, { author: "dona", headSha: sha("c") })], tests: { [s]: "running" } }));
  assert.deepEqual((await later(seen, github({ pulls: [pull(7)], tests: { [s]: "waiting" } }))).events, []);
  assert.deepEqual((await later(seen, github({ pulls: [pull(7)], tests: { [s]: "green" } }))).events, []);
  const failed = await later(seen, github({ pulls: [pull(7), pull(8, { author: "dona", headSha: sha("c") })], tests: { [s]: "failed", [sha("c")]: "failed" } }));
  assert.deepEqual(failed.events.map((e) => [e.key, e.kind]), [[`tests:7@${s}:failed`, "tests"]]);
  assert.deepEqual((await later(failed.next, github({ pulls: [pull(7)], tests: { [s]: "failed" } }))).events, []);
});

test("the owner's own reply or review says which threads are already handled", async () => {
  const gh = github({ comments: [comment(1, 5), comment(2, 5, { author: "dona", createdAt: T0 + 2 * MIN })], pulls: [pull(6)], reviews: { 6: [{ ...comment(3, 6, { author: "dona", createdAt: T0 + 3 * MIN }), state: "APPROVED", empty: true }] } });
  assert.deepEqual((await later(await start(), gh, T0 + 4 * MIN)).answered, { 5: T0 + 2 * MIN, 6: T0 + 3 * MIN });
});

test("a review with no text is only the shell of its line comments, unless it approves or asks for changes", async () => {
  const r = (id, state, empty) => ({ ...comment(id, 6), state, empty });
  const gh = github({ pulls: [pull(6)], reviews: { 6: [r(1, "COMMENTED", true), r(2, "APPROVED", true), r(3, "COMMENTED", false)] } });
  assert.deepEqual(keys(await later(await start(github({ pulls: [pull(6)] })), gh)), ["review:2", "review:3"]);
});

test("a failed read moves nothing", async () => {
  const gh = { ...github({ issues: [issue(5)] }), lineComments: async () => { throw new Error("down"); } };
  await assert.rejects(later(await start(), gh));
});

test("only the pull requests that moved last are looked at closely; a new one still fires, wherever it is", async () => {
  const many = (n, over = {}) => Array.from({ length: n }, (_, i) => pull(i + 1, { headSha: (i + 1).toString(16).padStart(40, "0"), updatedAt: T0 + i, createdAt: T0 - MIN, ...over }));
  const looked = { reviews: new Set(), tests: new Set() };
  const spy = (pulls, state = "failed") => ({ ...github({ pulls }), reviews: async (n) => { looked.reviews.add(n); return []; }, tests: async (s) => { looked.tests.add(s); return { state, checks: [] }; } });
  const first = await start(spy(many(100)));
  assert.equal(looked.tests.size, PULLS_PER_CHECK); assert.equal(Object.keys(first.heads).length, 100);
  assert.deepEqual(first.heads[1], { sha: sha("0").slice(1) + "1", tests: null });
  const next = await later(first, spy([...many(100), pull(200, { updatedAt: T0 - 1 })]));
  assert.deepEqual(keys(next), [`pr:200@${sha("a")}`]);
  assert.ok(looked.reviews.size <= PULLS_PER_CHECK); assert.ok(looked.reviews.has(100)); assert.ok(!looked.reviews.has(1));
  // One that wasn't looked at before moves up with old failing tests: that isn't news.
  const up = many(100); up[0].updatedAt = T0 + 999;
  assert.deepEqual((await later(next.next, spy(up), T0 + 4 * MIN)).events, []);
});
