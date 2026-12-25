import { test } from "node:test";
import assert from "node:assert/strict";
import * as module from "./writer.mjs";
import { createWriter, markOf, sign, unsign } from "./writer.mjs";

const REPO = "dono/projeto", TOKEN = `github_pat_${"b".repeat(40)}`, SHA = "a".repeat(40);
function writer(answer) {
  const calls = [];
  const fetchImpl = async (url, o) => { calls.push({ url, ...o, body: JSON.parse(o.body) }); const r = answer(url, o); if (r instanceof Error) throw r; return r; };
  return { calls, w: createWriter({ repo: REPO, token: TOKEN, fetchImpl }) };
}
const ok = (body) => () => new Response(JSON.stringify(body), { status: 201 });

test("it comments, reviews always as a comment, and assigns: nothing else exists", async () => {
  assert.deepEqual(Object.keys(createWriter({ repo: REPO, token: TOKEN })).sort(), ["assign", "comment", "review"]);
  assert.deepEqual(Object.keys(module).sort(), ["createWriter", "markOf", "sign", "unsign"]);
  const { w, calls } = writer(ok({ id: 7, html_url: `https://github.com/${REPO}/issues/5#issuecomment-7`, assignees: [{ login: "Ana" }] }));
  assert.deepEqual(await w.comment(5, "oi"), { id: 7, url: `https://github.com/${REPO}/issues/5#issuecomment-7` });
  await w.review(5, { commit: SHA, body: "x", comments: [{ path: "a.js", line: 2, body: "y" }] });
  assert.equal(await w.assign(5, "ana"), true); assert.equal(await w.assign(5, "bia"), false);
  assert.deepEqual(calls.map((c) => [c.method, c.url.replace("https://api.github.com", "")]), [["POST", `/repos/${REPO}/issues/5/comments`], ["POST", `/repos/${REPO}/pulls/5/reviews`], ["POST", `/repos/${REPO}/issues/5/assignees`], ["POST", `/repos/${REPO}/issues/5/assignees`]]);
  assert.deepEqual(calls[1].body, { commit_id: SHA, event: "COMMENT", body: "x", comments: [{ path: "a.js", line: 2, side: "RIGHT", body: "y" }] });
  assert.ok(calls.every((c) => c.redirect === "manual" && c.headers.authorization === `Bearer ${TOKEN}`));
});

test("a bad number, commit or person doesn't leave", async () => {
  const { w, calls } = writer(ok({}));
  for (const run of [() => w.comment(0, "x"), () => w.comment("5/../6", "x"), () => w.review(5, { commit: "main", body: "x" }), () => w.assign(5, "a/b"), () => w.assign(5, "")]) await assert.rejects(run(), { status: 400 });
  assert.equal(calls.length, 0);
});

test("each failure says whether the message may have gone out, and none carries the key", async () => {
  const answer = (status, headers) => () => new Response("{}", { status, headers });
  for (const [a, want] of [
    [() => new Error(`Bearer ${TOKEN}`), { status: 503, unsure: true }], [answer(502), { status: 502, unsure: true }], [() => new Response("<html>", { status: 201 }), { status: 502, unsure: true }],
    [answer(422), { status: 422, unsure: false, badKey: false }], [answer(401), { status: 401, badKey: true, unsure: false }], [answer(403), { status: 403, badKey: true }], [answer(302), { status: 302, unsure: false }],
  ]) await assert.rejects(writer(a).w.comment(5, "x"), (e) => { assert.ok(!`${e.message}${e.stack}`.includes(TOKEN)); for (const [k, v] of Object.entries(want)) assert.equal(Boolean(e[k]) === Boolean(v) && (k !== "status" || e[k] === v), true, k); return true; });
  for (const a of [answer(429), answer(403, { "retry-after": "60" }), answer(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 90) })])
    await assert.rejects(writer(a).w.comment(5, "x"), (e) => e.rateLimitedUntil > Date.now() && !e.badKey);
});

test("the signature is in the language of the text, and the mark says which round wrote it", () => {
  const en = sign("Thanks!\n", 12), pt = sign("Obrigado! A issue já é sua, e você não precisa de mais nada.", 3);
  assert.match(en, /^Thanks!\n\n_Written by this project's AI assistant/); assert.match(pt, /_Escrito pelo assistente de IA/);
  assert.equal(markOf(en), 12); assert.equal(unsign(en), "Thanks!"); assert.equal(unsign(pt), "Obrigado! A issue já é sua, e você não precisa de mais nada.");
  for (const body of [null, "", "x", `${en}\nmore`, "<!-- revy-round:x -->"]) assert.equal(markOf(body), null);
});
