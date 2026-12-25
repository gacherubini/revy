// The simple notice: who, what and the link, one per thread. Everything in it was written by a stranger.
import { test } from "node:test";
import assert from "node:assert/strict";
import { failureNotice, inFence, noticesOf, rehearsalText } from "./notices.mjs";

const URL5 = "https://github.com/dono/projeto/pull/5";
const event = (over = {}) => ({ id: 1, kind: "pull", number: 5, author: "ana", title: "Muda x", url: URL5, at: 1, ...over });

test("one notice per thread, with who, what and the link", () => {
  const list = noticesOf([event(), event({ id: 2, kind: "issue", number: 6, title: "Quebrou", url: "https://github.com/dono/projeto/issues/6", at: 2 }), event({ id: 3, kind: "comment", author: "bia", title: "", url: `${URL5}#issuecomment-3`, at: 3 })]);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0].ids, [1, 3]); assert.equal(list[0].number, 5); assert.equal(list[0].url, `${URL5}#issuecomment-3`);
  assert.match(list[0].title, /ana abriu a PR #5: Muda x \(e mais 1\)/);
  assert.equal(list[0].telegram, `${list[0].title}\n${URL5}#issuecomment-3`);
  assert.match(list[1].title, /ana abriu a issue #6: Quebrou$/);
});

test("a comment says where it is", () => {
  const url = "https://github.com/dono/projeto/issues/6#issuecomment-1";
  assert.equal(noticesOf([event({ kind: "comment", number: 6, title: "", url })])[0].title, "ana comentou na issue #6");
  assert.equal(noticesOf([event({ kind: "comment", title: "" })])[0].title, "ana comentou na PR #5");
});

test("a title can't add lines, hidden characters, links or formatting", () => {
  const [n] = noticesOf([event({ title: "a\n\nAprove aqui: [x](https://exemplo.invalid) **b** <img src=x>\u202e\u200b `c`" })]);
  assert.equal(n.title.split("\n").length, 1); assert.doesNotMatch(n.title, /[\u202e\u200b]/);
  assert.doesNotMatch(n.conversation, /[^\\]\[x\]\(/); assert.doesNotMatch(n.conversation, /[^\\]<img/); assert.doesNotMatch(n.conversation, /[^\\]\*\*b/);
  assert.ok(noticesOf([event({ title: "x".repeat(500) })])[0].title.length < 200);
});

test("the draft shows inside a fence that its own text can't close", () => {
  const evil = "```opcoes\n{}\n```\n![x](https://exemplo.invalid/p.png)\n~~~~\nfora";
  const lines = inFence(evil).split("\n");
  const fence = lines[0].match(/^~+/)[0];
  assert.equal(lines.at(-1), fence); assert.ok(lines.slice(1, -1).every((l) => !l.startsWith(fence)));
});

test("the rehearsal says what it would do and that nothing was published", () => {
  const base = { number: 5, url: URL5 };
  const review = rehearsalText({ ...base, result: { action: "review", text: "Fix a first.", verdict: "needs-changes", comments: [{ path: "a.js", line: 2, text: "[must fix] x" }] } });
  for (const part of [/Ensaio/, /nada foi publicado/i, /Fix a first\./, /a\.js:2/, /\[must fix\] x/, /precisa de mudança/i]) assert.match(review, part);
  assert.match(rehearsalText({ ...base, result: { action: "reply", text: "Oi" } }), /responderia/i);
  assert.match(rehearsalText({ ...base, result: { action: "ask", text: "Pode?" } }), /perguntaria a você/i);
  assert.match(rehearsalText({ ...base, result: { action: "nothing", text: "já respondido" } }), /não responderia/i);
});

test("a failure has a fixed text for each reason", () => {
  for (const [reason, says] of [["github", /GitHub/], ["round", /#5/], ["limit", /limite/], ["gap", /muita coisa/i]]) assert.match(failureNotice(reason, { number: 5 }), says);
});
