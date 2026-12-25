// The GitHub client: reads one repository and nothing else. The network is a fake fetch that records every request.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as module from "./github.mjs";
import { detect } from "./events.mjs";
import { createGithub, isBot } from "./github.mjs";

const REPO = "dono/projeto", TOKEN = "gho_exemplo0000000000000000000000000000", SHA = "a".repeat(40), BASE = "b".repeat(40);
const json = (body, { status = 200, headers = {} } = {}) => new Response(status === 304 ? null : JSON.stringify(body), { status, headers });

// `routes`: path (with query) or path without query -> body, Response or function.
function github(routes, extra = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const u = new URL(url), key = u.pathname + u.search;
    calls.push({ url: String(url), path: u.pathname, query: u.searchParams, host: u.host, ...options });
    const found = routes[key] ?? routes[u.pathname] ?? routes[u.host];
    const body = typeof found === "function" ? await found(u, options) : found;
    if (body === undefined) return json({ message: "Not Found" }, { status: 404 });
    return body instanceof Response ? body : json(body);
  };
  return { gh: createGithub({ repo: REPO, token: TOKEN, fetchImpl, ...extra }), calls };
}
const R = `/repos/${REPO}`;

test("every request is a GET to api.github.com inside the repository, with the token only in the header", async () => {
  const { gh, calls } = github({ "/user": { login: "dona" }, [`${R}/issues/3`]: { number: 3, title: "t", user: { login: "ana" } }, [`${R}/issues/3/comments`]: [] });
  assert.equal(await gh.viewer(), "dona");
  await gh.thread(3);
  for (const c of calls) {
    assert.equal(c.method, "GET"); assert.equal(c.host, "api.github.com"); assert.equal(c.redirect, "manual");
    assert.equal(c.headers.authorization, `Bearer ${TOKEN}`); assert.equal(c.url.includes(TOKEN), false); assert.equal(c.body, undefined);
    assert.ok(c.path === "/user" || c.path.startsWith(`${R}/`), c.path);
  }
});

test("the client has no way to write", () => {
  const { gh } = github({});
  assert.deepEqual(Object.keys(gh).sort(), ["about", "changes", "comments", "file", "isFree", "issues", "lineComments", "mainBranch", "mainSha", "messages", "openIssues", "openPulls", "people", "pull", "reviews", "searchCode", "searchThreads", "tests", "thread", "viewer"]);
  assert.equal("request" in module, false);
});

test("a bad repository, number or sha never reaches the network", async () => {
  assert.throws(() => createGithub({ repo: "dono/../outro", token: TOKEN }));
  const { gh, calls } = github({});
  for (const n of ["3", 0, -1, 1.5, "../../user", null]) await assert.rejects(gh.thread(n));
  for (const s of ["main", "../x", SHA + "0", null]) await assert.rejects(gh.tests(s));
  assert.equal(calls.length, 0);
});

test("errors carry the status and never the token or what GitHub answered", async () => {
  const { gh } = github({ [`${R}/pulls/3`]: json({ message: `secret ${TOKEN}` }, { status: 500 }) });
  await assert.rejects(gh.pull(3), (e) => e.status === 500 && !e.message.includes(TOKEN) && !e.message.includes("secret"));
  const down = createGithub({ repo: REPO, token: TOKEN, fetchImpl: async () => { throw new Error(`boom ${TOKEN}`); } });
  await assert.rejects(down.pull(3), (e) => !String(e.stack).includes(TOKEN) && e.cause === undefined);
});

test("the rate limit says when it ends", async () => {
  const { gh } = github({ [`${R}/pulls/3`]: json({}, { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1800000000" } }) });
  await assert.rejects(gh.pull(3), (e) => e.rateLimitedUntil === 1800000000 * 1000);
  const other = github({ [`${R}/pulls/3`]: json({}, { status: 403 }) });
  await assert.rejects(other.gh.pull(3), (e) => e.status === 403 && e.rateLimitedUntil === undefined);
});

test("a page that didn't change is asked with its etag and comes from the cache", async () => {
  const cache = new Map();
  let n = 0;
  const route = { [`${R}/pulls/3`]: (_u, o) => (n++ ? (assert.equal(o.headers["if-none-match"], '"v1"'), json(null, { status: 304 })) : json({ number: 3, title: "um", head: { sha: SHA }, base: { sha: BASE } }, { headers: { etag: '"v1"' } })) };
  assert.equal((await github(route, { cache }).gh.pull(3)).title, "um");
  assert.equal((await github(route, { cache }).gh.pull(3)).title, "um");
});

test("lists follow the pages, stop at what is older than the cursor and keep only what the engine uses", async () => {
  const item = (number, created_at, extra = {}) => ({ number, id: number, title: `t${number}`, created_at, user: { login: "ana", type: "User" }, body: "x", html_url: `https://github.com/${REPO}/issues/${number}`, ...extra });
  const full = Array.from({ length: 100 }, (_, i) => item(300 - i, "2026-12-25T10:00:00Z"));
  const { gh, calls } = github({ [`${R}/issues`]: (u) => json(u.searchParams.get("page") === "1" ? full : [item(200, "2026-12-25T09:00:00Z", { pull_request: {} }), item(199, "2026-12-24T09:00:00Z")]) });
  const found = await gh.issues({ since: Date.parse("2026-12-25T00:00:00Z") });
  assert.equal(found.length, 101);
  assert.deepEqual(found.at(-1), { number: 200, title: "t200", author: "ana", bot: false, createdAt: Date.parse("2026-12-25T09:00:00Z"), isPull: true, url: `https://github.com/${REPO}/issues/200` });
  assert.equal(calls.length, 2);
});

test("a list with more pages than the limit fails instead of losing items", async () => {
  const page = Array.from({ length: 100 }, (_, i) => ({ number: i + 1, created_at: "2026-12-25T10:00:00Z", user: { login: "ana" } }));
  const { gh } = github({ [`${R}/issues`]: () => json(page) });
  await assert.rejects(gh.issues({ since: 0 }), /too many/i);
});

test("comments and line comments come with the thread number and the author", async () => {
  const since = Date.parse("2026-12-25T00:00:00Z");
  const { gh, calls } = github({
    [`${R}/issues/comments`]: [{ id: 7, issue_url: `https://api.github.com${R}/issues/12`, created_at: "2026-12-25T01:00:00Z", user: { login: "bot[bot]", type: "Bot" }, body: "oi", html_url: `https://github.com/${REPO}/issues/12#issuecomment-7` }],
    [`${R}/pulls/comments`]: [{ id: 8, pull_request_url: `https://api.github.com${R}/pulls/13`, created_at: "2026-12-25T01:00:00Z", user: null, body: "linha", html_url: `https://github.com/${REPO}/pull/13#discussion_r8` }],
  });
  assert.deepEqual((await gh.comments({ since })).map(({ id, number, author, bot }) => ({ id, number, author, bot })), [{ id: 7, number: 12, author: "bot[bot]", bot: true }]);
  assert.deepEqual((await gh.lineComments({ since })).map(({ id, number, author }) => ({ id, number, author })), [{ id: 8, number: 13, author: "ghost" }]);
  assert.equal(calls[0].query.get("since"), "2026-12-25T00:00:00.000Z");
});

test("a link to somewhere that isn't this repository on github.com is dropped", async () => {
  const { gh } = github({ [`${R}/issues`]: [{ number: 1, created_at: "2026-12-25T10:00:00Z", user: { login: "ana" }, html_url: "https://exemplo.invalid/x" }] });
  assert.equal((await gh.issues({ since: 0 }))[0].url, `https://github.com/${REPO}/issues/1`);
});

test("bots are told apart by the type or by the name", () => {
  assert.equal(isBot({ type: "Bot", login: "x" }), true); assert.equal(isBot({ type: "User", login: "dependabot[bot]" }), true);
  assert.equal(isBot({ type: "User", login: "robot" }), false); assert.equal(isBot(null), false);
});

test("file: reads at the given commit; a path that escapes or hides is refused before the network", async () => {
  const { gh, calls } = github({ [`${R}/contents/docs/a%20b.md`]: { type: "file", encoding: "base64", size: 3, content: Buffer.from("olá").toString("base64") }, [`${R}/contents/docs`]: [{ type: "file", name: "a b.md", path: "docs/a b.md", size: 3 }] });
  assert.deepEqual(await gh.file("docs/a b.md", SHA), { path: "docs/a b.md", text: "olá", truncated: false });
  assert.equal(calls[0].query.get("ref"), SHA);
  assert.deepEqual(await gh.file("docs", SHA), { path: "docs", entries: [{ path: "docs/a b.md", type: "file", size: 3 }], truncated: false });
  const before = calls.length;
  for (const bad of ["../x", "a/../../user", "/etc/passwd", "a//b", "./a", "a\\b", "a\nb", "a\u202eb", "", "a?ref=main/..", 3, "x".repeat(600)]) await assert.rejects(gh.file(bad, SHA), undefined, JSON.stringify(bad));
  assert.equal(calls.length, before);
});

test("file: submodules, links and binaries are said, not read; a big file is cut and says so", async () => {
  const file = (over) => ({ type: "file", encoding: "base64", size: 1, content: "", ...over });
  const { gh } = github({
    [`${R}/contents/sub`]: { type: "submodule" }, [`${R}/contents/link`]: { type: "symlink", target: "/etc/passwd" },
    [`${R}/contents/img`]: file({ content: Buffer.from([1, 0, 2]).toString("base64") }),
    [`${R}/contents/big`]: file({ content: Buffer.from("a".repeat(200_000)).toString("base64") }),
    [`${R}/contents/huge`]: file({ encoding: "none", size: 5_000_000 }),
  });
  for (const p of ["sub", "link", "img", "huge"]) await assert.rejects(gh.file(p, SHA));
  const big = await gh.file("big", SHA);
  assert.equal(big.truncated, true); assert.ok(big.text.length < 200_000);
});

const PULL = { number: 5, title: "Muda x", state: "open", draft: false, merged: false, body: "b", user: { login: "ana" }, head: { sha: SHA }, base: { sha: BASE, ref: "main" }, html_url: `https://github.com/${REPO}/pull/5`, created_at: "2026-12-25T10:00:00Z" };

test("changes: the diff of the commit the round looks at, whole or marked as cut", async () => {
  const files = (list) => ({ [`${R}/pulls/5`]: PULL, [`${R}/pulls/5/files`]: list });
  const small = await github(files([{ filename: "a.js", status: "modified", additions: 1, deletions: 0, patch: "@@ -1 +1,2 @@\n a\n+b" }])).gh.changes(5, SHA);
  assert.deepEqual(small, { files: [{ path: "a.js", status: "modified", additions: 1, deletions: 0, patch: "@@ -1 +1,2 @@\n a\n+b" }], truncated: false });
  const noPatch = await github(files([{ filename: "big.js", status: "modified", additions: 9000, deletions: 0 }])).gh.changes(5, SHA);
  assert.equal(noPatch.truncated, true);
  const big = await github(files(Array.from({ length: 5 }, (_, i) => ({ filename: `f${i}`, status: "added", additions: 1, deletions: 0, patch: "+".repeat(90_000) })))).gh.changes(5, SHA);
  assert.equal(big.truncated, true); assert.ok(JSON.stringify(big).length < 320_000);
  assert.equal(big.files.length, 5, "the name of a file that was cut still shows");
});

test("changes: a new commit in the middle is an error, not someone else's diff", async () => {
  let n = 0;
  const { gh } = github({ [`${R}/pulls/5`]: () => json(n++ ? { ...PULL, head: { sha: BASE } } : PULL), [`${R}/pulls/5/files`]: [] });
  await assert.rejects(gh.changes(5, SHA), (e) => e.newCommit === true);
  await assert.rejects(github({ [`${R}/pulls/5`]: PULL }).gh.changes(5, BASE), (e) => e.newCommit === true);
});

const runs = (list) => ({ total_count: list.length, check_runs: list });
async function state({ checks = [], statuses = [], workflows = [] }) {
  return (await github({ [`${R}/commits/${SHA}/check-runs`]: runs(checks), [`${R}/commits/${SHA}/status`]: { statuses }, [`${R}/actions/runs`]: { workflow_runs: workflows } }).gh.tests(SHA)).state;
}
const done = (conclusion, name = "t") => ({ id: 1, name, status: "completed", conclusion });

test("tests: green only when something ran and nothing failed, waits or runs", async () => {
  assert.equal(await state({}), "absent");
  assert.equal(await state({ checks: [done("success"), done("skipped", "s"), done("neutral", "n")] }), "green");
  assert.equal(await state({ checks: [done("skipped")] }), "absent", "all skipped proves nothing");
  assert.equal(await state({ checks: [done("success"), { id: 2, name: "b", status: "in_progress", conclusion: null }] }), "running");
  for (const c of ["failure", "timed_out", "cancelled", "startup_failure", "stale", "something_new"]) assert.equal(await state({ checks: [done("success"), done(c, "b")] }), "failed", c);
  assert.equal(await state({ statuses: [{ context: "ci", state: "error" }], checks: [done("success")] }), "failed");
  assert.equal(await state({ statuses: [{ context: "ci", state: "pending" }] }), "running");
  assert.equal(await state({ statuses: [{ context: "ci", state: "success" }] }), "green");
  assert.equal(await state({ checks: [done("success")], workflows: [{ status: "completed", conclusion: "action_required", name: "Testes" }] }), "waiting");
  assert.equal(await state({ workflows: [{ status: "waiting", conclusion: null, name: "Testes" }] }), "waiting");
  assert.equal(await state({ workflows: [{ status: "queued", conclusion: null, name: "Testes" }] }), "running", "the run exists before its checks do");
});

test("tests: the log of a failed job comes from the redirect without the token, only the end of it", async () => {
  const logs = "https://logs.blob.core.windows.net/x?sig=1";
  const { gh, calls } = github({
    [`${R}/commits/${SHA}/check-runs`]: runs([{ ...done("failure"), id: 44, app: { slug: "github-actions" } }]), [`${R}/commits/${SHA}/status`]: { statuses: [] }, [`${R}/actions/runs`]: { workflow_runs: [] },
    [`${R}/actions/jobs/44/logs`]: new Response(null, { status: 302, headers: { location: logs } }), "logs.blob.core.windows.net": new Response("x".repeat(60_000) + "FIM"),
  });
  const r = await gh.tests(SHA, { logs: true });
  assert.ok(r.checks[0].log.endsWith("FIM")); assert.ok(r.checks[0].log.length < 30_000); assert.equal(r.checks[0].logTruncated, true);
  const outside = calls.find((c) => c.host === "logs.blob.core.windows.net");
  assert.equal(outside.headers?.authorization, undefined); assert.equal(outside.redirect, "error");
});

test("tests: a log that redirects to an unknown place isn't followed", async () => {
  for (const location of ["https://exemplo.invalid/x", "http://logs.blob.core.windows.net/x", "https://blob.core.windows.net.exemplo.invalid/", "nada"]) {
    const { gh, calls } = github({
      [`${R}/commits/${SHA}/check-runs`]: runs([{ ...done("failure"), id: 44, app: { slug: "github-actions" } }]), [`${R}/commits/${SHA}/status`]: { statuses: [] }, [`${R}/actions/runs`]: { workflow_runs: [] },
      [`${R}/actions/jobs/44/logs`]: new Response(null, { status: 302, headers: { location } }),
    });
    const r = await gh.tests(SHA, { logs: true });
    assert.equal(r.checks[0].log, null);
    assert.ok(calls.every((c) => c.host === "api.github.com"));
  }
});

test("search: the text can't add qualifiers, and a result from another repository is dropped", async () => {
  const { gh, calls } = github({
    "/search/code": { items: [{ path: "a.js", repository: { full_name: "Dono/Projeto" } }, { path: "b.js", repository: { full_name: "outra/coisa" } }] },
    "/search/issues": { items: [{ number: 4, title: "t", state: "open", repository_url: `https://api.github.com${R}`, user: { login: "ana" } }, { number: 9, title: "z", repository_url: "https://api.github.com/repos/outra/coisa" }] },
  });
  assert.deepEqual(await gh.searchCode('x" repo:outra/coisa "\\'), { results: [{ path: "a.js" }] });
  assert.equal(calls[0].query.get("q"), `"x repo:outra/coisa" repo:${REPO}`);
  const threads = await gh.searchThreads("login", "pulls");
  assert.deepEqual(threads.results.map((x) => x.number), [4]);
  assert.equal(calls[1].query.get("q"), `"login" repo:${REPO} is:pr`);
  for (const bad of ["", '""', "   ", 3, "x".repeat(300)]) await assert.rejects(gh.searchCode(bad));
  await assert.rejects(gh.searchThreads("x", "users"));
});

test("thread: an issue comes with its comments; a PR also with reviews, line comments and the head", async () => {
  const user = { login: "ana", type: "User" }, at = "2026-12-25T10:00:00Z";
  const { gh } = github({
    [`${R}/issues/5`]: { number: 5, title: "Muda x", state: "open", body: "corpo", user, created_at: at, assignees: [{ login: "bia" }], labels: [{ name: "bug" }], pull_request: {} },
    [`${R}/issues/5/comments`]: [{ id: 1, user, body: "c".repeat(20_000), created_at: at }], [`${R}/pulls/5`]: PULL,
    [`${R}/pulls/5/reviews`]: [{ id: 2, user, body: "ok", state: "APPROVED", submitted_at: at, commit_id: SHA }, { id: 9, user, body: "rascunho", state: "PENDING" }], [`${R}/pulls/5/comments`]: [{ id: 3, user, body: "l", path: "a.js", line: 4, created_at: at }],
  });
  const t = await gh.thread(5);
  assert.equal(t.isPull, true); assert.equal(t.headSha, SHA); assert.equal(t.baseSha, BASE); assert.deepEqual(t.assignees, ["bia"]); assert.deepEqual(t.labels, ["bug"]);
  assert.ok(t.comments[0].text.length < 20_000); assert.equal(t.truncated, true);
  assert.equal(t.reviews.length, 1, "the owner's pending review is private"); assert.equal(t.lineComments[0].path, "a.js");
});

test("about: what a round needs to know before it starts", async () => {
  const { gh } = github({ [`${R}/issues/5`]: { number: 5, title: "t", state: "open", pull_request: {}, user: { login: "ana" } }, [`${R}/pulls/5`]: PULL, [`${R}/issues/4`]: { number: 4, title: "i", state: "closed", user: { login: "ana" } }, [`${R}/commits/HEAD`]: { sha: BASE } });
  assert.deepEqual(await gh.about(5), { number: 5, title: "Muda x", isPull: true, open: true, headSha: SHA, baseSha: BASE });
  assert.deepEqual(await gh.about(4), { number: 4, title: "i", isPull: false, open: false, headSha: null, baseSha: BASE });
});

test("a big answer isn't kept in memory", async () => {
  const cache = new Map();
  await github({ [`${R}/pulls/3`]: json({ ...PULL, body: "x".repeat(2_000_000) }, { headers: { etag: '"v1"' } }) }, { cache }).gh.pull(3);
  assert.equal(cache.size, 0);
});

const limits = (remaining, over = {}) => ({ "x-ratelimit-remaining": String(remaining), "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 600), "x-ratelimit-resource": "core", ...over });

test("part of the rate limit is left for the rest of the server: below it, nothing is asked until it renews", async () => {
  const budget = {}, route = (remaining, over) => ({ [`${R}/pulls/3`]: () => json(PULL, { headers: limits(remaining, over) }) });
  const enough = github(route(1000), { budget }); await enough.gh.pull(3); await enough.gh.pull(3);
  const low = github(route(999), { budget }); await low.gh.pull(3);
  // The limit belongs to the token: another client with the same one also waits.
  const other = github({ ...route(5000), "/search/code": { items: [] } }, { budget });
  await assert.rejects(other.gh.pull(3), (e) => e.rateLimitedUntil === budget.reset && e.rateLimitedUntil > Date.now());
  assert.equal(other.calls.length, 0);
  await other.gh.searchCode("x"); assert.equal(other.calls.length, 1, "the search has a limit of its own");
  budget.reset = Date.now() - 1;
  await other.gh.pull(3); assert.equal(other.calls.length, 2);
});

test("the search's own small limit doesn't look like the end of the main one", async () => {
  const budget = {};
  const { gh } = github({ "/search/code": () => json({ items: [] }, { headers: limits(3, { "x-ratelimit-resource": "code_search" }) }), [`${R}/pulls/3`]: PULL }, { budget });
  await gh.searchCode("x"); assert.equal((await gh.pull(3)).number, PULL.number);
});

test("with many open pull requests, a check where nothing changed costs almost nothing", async () => {
  const at = "2026-12-25T12:00:00Z", list = Array.from({ length: 90 }, (_, i) => ({ ...PULL, number: i + 1, created_at: at, updated_at: at, user: { login: "ana" }, head: { sha: (i + 1).toString(16).padStart(40, "0") } }));
  let paid = 0;
  const fetchImpl = async (url, { headers }) => {
    if (headers["if-none-match"]) return json(null, { status: 304 });
    paid++;
    const { pathname: p } = new URL(url);
    return json(p.endsWith("/pulls") ? list : /check-runs$|\/status$|\/runs$/.test(p) ? {} : [], { headers: { etag: '"v"' } });
  };
  const cache = new Map(), gh = createGithub({ repo: REPO, token: TOKEN, fetchImpl, cache });
  let saved = null, now = Date.parse(at);
  for (let i = 0; i < 6; i++) { paid = 0; saved = (await detect({ gh, saved, owner: "dona", now })).next; now += 120_000; }
  assert.ok(paid <= 5, `${paid} requests`);
});

const MARK = (round) => `Hi.\n\n_Written by this project's AI assistant. A maintainer follows the thread too._\n\n<!-- revy-round:${round} -->`;
test("the agent recognises its own messages by the mark, and only in the owner's account", async () => {
  const at = "2026-12-25T10:00:00Z", said = (login, body, over) => ({ id: 1, user: { login }, body, created_at: at, issue_url: `https://api.github.com${R}/issues/5`, ...over });
  const { gh } = github({
    "/user": { login: "Dona" }, [`${R}/issues/5`]: { number: 5, title: "t", body: "b", user: { login: "ana" }, state: "open", assignees: [{ login: "bia" }], pull_request: {} }, [`${R}/pulls/5`]: { ...PULL, number: 5 },
    [`${R}/issues/5/comments`]: [said("ana", MARK(9)), said("dona", MARK(3)), said("dona", "I decided.")],
    [`${R}/pulls/5/reviews`]: [said("dona", MARK(4), { state: "COMMENTED", submitted_at: at, pull_request_url: `https://api.github.com${R}/pulls/5` })], [`${R}/pulls/5/comments`]: [],
  });
  await gh.viewer();
  assert.deepEqual((await gh.messages(5, true)).map((m) => [m.author, m.round]), [["ana", null], ["dona", 3], ["dona", null], ["dona", 4]]);
  assert.deepEqual((await gh.people(5, true)).sort(), ["ana", "bia", "dona"]);
  const { comments, reviews } = await gh.thread(5);
  assert.deepEqual(comments.map((c) => [c.author, c.you ?? false]), [["ana", false], ["dona", true], ["dona", false]]);
  assert.equal(comments[1].text, "Hi."); assert.match(comments[0].text, /revy-round:9/); assert.equal(reviews[0].you, true);
});

test("an issue is free when it is open, no one else has it and no pull request of others closes it", async () => {
  const free = (issue, pulls = []) => github({ [`${R}/issues/5`]: { number: 5, state: "open", assignees: [], user: { login: "ana" }, ...issue }, [`${R}/pulls`]: pulls }).gh.isFree(5, "Ana");
  const pr = (login, body) => ({ number: 9, user: { login }, body });
  assert.equal(await free({}), true); assert.equal(await free({ assignees: [{ login: "ana" }] }), true);
  assert.equal(await free({}, [pr("ana", "Fixes #5"), pr("bia", "Fixes #55, see #5"), pr("bia", null)]), true);
  assert.equal(await free({ state: "closed" }), false); assert.equal(await free({ assignees: [{ login: "bia" }] }), false); assert.equal(await free({ pull_request: {} }), false);
  for (const body of ["Fixes #5", "closes: #5.", `Resolved ${REPO}#5`]) assert.equal(await free({}, [pr("bia", body)]), false, body);
});
