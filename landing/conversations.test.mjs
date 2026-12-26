// The website's demo is written twice, once per language: whoever changes one file has to change the other.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as pt from "./public/js/conversations.js";
import * as en from "./public/js/conversations.en.js";

const LANGUAGES = [["Portuguese", pt], ["English", en]];
const KINDS = ["passo", "diz", "pedido", "aviso"];
const fields = (o) => Object.keys(o).sort();

test("both files export the same names and have the same agents, in the same order", () => {
  assert.deepEqual(Object.keys(en), Object.keys(pt));
  assert.deepEqual(Object.keys(en.AGENTES), Object.keys(pt.AGENTES));
  for (const id of Object.keys(pt.AGENTES)) assert.deepEqual(fields(en.AGENTES[id]), fields(pt.AGENTES[id]), id);
});

test("each agent has the same chats, with the same steps in the same order", () => {
  for (const [language, { AGENTES }] of LANGUAGES) for (const [id, { conversas }] of Object.entries(AGENTES)) for (const { pede, faz } of conversas) for (const step of faz) {
    assert.equal(KINDS.filter((k) => k in step).length, 1, `${language}, ${id}, "${pede}": a step has one kind, and this one has ${fields(step)}`);
  }
  const chats = (agent) => agent.conversas.map((c) => ({ fields: fields(c), steps: c.faz.map(fields) }));
  for (const id of Object.keys(pt.AGENTES)) assert.deepEqual(chats(en.AGENTES[id]), chats(pt.AGENTES[id]), id);
});

// The page opens the first chat whose `chaves` match what was written.
test("each suggested question finds its own chat, not an earlier one", () => {
  for (const [language, { AGENTES }] of LANGUAGES) for (const [id, { conversas }] of Object.entries(AGENTES)) conversas.forEach(({ pede }, i) => {
    assert.equal(conversas.findIndex((c) => c.chaves.test(pede)), i, `${language}, ${id}: "${pede}"`);
  });
});

test("every agent named in the people and in the routines exists", () => {
  for (const [language, { AGENTES, PESSOAS, ROTINAS }] of LANGUAGES) {
    for (const { nome, agentes } of PESSOAS) for (const id of agentes) assert.ok(Object.hasOwn(AGENTES, id), `${language}, ${nome}: ${id}`);
    for (const [, , nome, id] of ROTINAS) assert.ok(Object.hasOwn(AGENTES, id), `${language}, ${nome}: ${id}`);
  }
});
