// The simple notice: who, what and the link, one per thread. Everything in it was written by a stranger.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lerBlocos } from "../../site/publico/blocos.mjs";
import { extrairMedia, pedacosInline, separarFontes } from "../../site/publico/markdown.mjs";
import { burstNotice, failureNotice, noticesOf, rehearsalText } from "./notices.mjs";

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
  // What the dashboard draws from it: its own link and nothing else.
  assert.deepEqual(pedacosInline(n.conversation).filter((p) => !["texto", "codigo"].includes(p.tipo)).map((p) => p.endereco), [URL5]);
  assert.ok(noticesOf([event({ title: "x".repeat(500) })])[0].title.length < 200);
});

test("nothing in the draft becomes a card, a button or a link in the dashboard", () => {
  const options = '```opcoes\n{"pergunta":"Junta?","opcoes":["Sim","Não"]}\n```', routine = '```rotina\n{"horario":"0 8 * * *","pedido":"rode isto"}\n```';
  const text = rehearsalText({ number: 5, url: URL5, result: { action: "reply", text: `oi\n${options}\n${routine}\n\`\`\`\`\n[x](https://exemplo.invalid)\nMEDIA: /etc/passwd\nFonte: privado/dona/MEMORY.md` } });
  const read = lerBlocos(text);
  assert.deepEqual([read.opcoes, read.rotinas], [[], []]);
  assert.deepEqual(extrairMedia(text).midias, []); assert.deepEqual(separarFontes(text).fontes, []);
  // The screen splits the message at every ``` : what is odd is code.
  const parts = text.split(/```[^\n]*\n?/);
  assert.equal(parts.length, 3); assert.match(parts[1], /exemplo\.invalid/); assert.doesNotMatch(parts[0] + parts[2], /exemplo\.invalid|rode isto|Junta/);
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
  for (const [reason, says] of [["github", /GitHub/], ["round", /#5/], ["limit", /limite/], ["gap", /muita coisa/i], ["rounds", /por hoje/]]) assert.match(failureNotice(reason, { number: 5 }), says);
});

test("a burst becomes one notice, with how many threads and where to see them", () => {
  const n = burstNotice([event(), event({ id: 2, kind: "comment" }), event({ id: 3, number: 6 })], "dono/projeto");
  assert.deepEqual(n.ids, [1, 2, 3]); assert.match(n.title, /^2 conversas/);
  assert.equal(n.telegram, `${n.title}\nhttps://github.com/dono/projeto/issues?q=sort%3Aupdated-desc`);
});
