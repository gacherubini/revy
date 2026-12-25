// The approval card says what the action touches. "Delete reddit post?" used to show the account and the place, never which post.
import { test } from "node:test";
import assert from "node:assert/strict";
import { perguntaDoTelegram, precisaDeSim } from "./aprovacao.mjs";

const lines = (tool, params) => precisaDeSim(tool, params).detalhes;
const item = (tool, params) => lines(tool, params).find(([label]) => label === "Item")?.[1];

test("the card of a deletion says which item goes away, in the shared and in the per-agent connection", () => {
  const post = ["Item", "https://www.reddit.com/comments/1abc"], params = { conta: "Reddit", id: "t3_1abc" };
  assert.deepEqual(lines("composio_ana--news__REDDIT_DELETE_REDDIT_POST", params), [["Conta", "Reddit"], post]);
  assert.deepEqual(lines("composio__REDDIT_DELETE_REDDIT_POST", params), [post]);
  assert.deepEqual(lines("composio__GOOGLECALENDAR_DELETE_EVENT", { calendar_id: "team", event_id: "ev9" }), [["Agenda", "team"], ["Item", "ev9"]]);
  assert.equal(item("composio__GMAIL_BATCH_DELETE_MESSAGES", { user_id: "me", message_ids: ["m1", "m2"] }), "m1, m2");
  assert.equal(item("shop__acao_remove_order", { orderId: 42 }), "42");
});

test("every item shows, whole: a long list is never cut before the yes", () => {
  const ids = Array.from({ length: 80 }, (_, i) => `message-${i}`);
  assert.equal(item("composio__GMAIL_BATCH_DELETE_MESSAGES", { message_ids: ids }), ids.join(", "));
});

test("another action shows the item only when the card would say nothing", () => {
  assert.equal(item("composio__REDDIT_ADS_PAUSE_POST", { post_id: "t3_1abc" }), "https://www.reddit.com/comments/1abc");
  assert.equal(item("composio__GMAIL_SEND_EMAIL", { recipient_email: "ana@x.com", thread_id: "t1" }), undefined);
});

test("a secret never becomes an item, and a call without ids gets no empty line", () => {
  assert.equal(item("shop__acao_delete_hook", { token_id: "s3cret", api_key: "k", id: "h1" }), "h1");
  assert.equal(item("shop__acao_delete_all", { force: true }), undefined);
});

test("the message on the channel carries the item too", () => {
  const card = precisaDeSim("composio__REDDIT_DELETE_REDDIT_POST", { conta: "Reddit", id: "t3_1abc" });
  assert.match(perguntaDoTelegram({ ...card, criado: 0, expira: 60_000 }), /reddit\.com\/comments\/1abc/);
});
