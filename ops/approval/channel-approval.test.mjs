import { test } from "node:test";
import assert from "node:assert/strict";
import { criarEscolhas } from "./approval-choice.mjs";
import { tratarMensagem } from "./channel-approval.mjs";
import { respostaDeTexto } from "./approval.mjs";

const fonte = (origem, ids, feitos) => ({
  origem,
  candidatos: async () => ids.map((id, i) => ({ id, origem, rotulo: `${origem} ${id}`, criado: i + 1 })),
  executar: async (c, decisao, o) => { feitos.push([origem, c.id, decisao, o.porEscolha]); return origem === "skill" ? { resposta: `skill ${decisao}` } : undefined; },
});
const base = (extra = {}) => {
  const feitos = [], chamadas = [];
  const b = { feitos, chamadas, args: { canal: "telegram", chave: "k", escolhas: criarEscolhas(), fontes: [fonte("aprovacao", ["a1"], feitos)],
    pedeTextoInteiro: (t) => t === "texto inteiro", textoDaSkill: async () => "SKILL.md", ...extra } };
  b.ultimo = "";
  // The real harvest only answers numbers.
  b.args.colheita ??= async () => { chamadas.push("colheita"); return /^[\d, ]+$/.test(b.ultimo) ? { handled: true, reply: { text: "colhi" } } : undefined; };
  return b;
};
const msg = (b, texto) => { b.ultimo = texto; return tratarMensagem({ ...b.args, texto, decisao: respostaDeTexto(texto) }); };

test("one request only: yes decides and model goes on", async () => {
  const b = base();
  assert.equal(await msg(b, "sim"), undefined);
  assert.deepEqual(b.feitos, [["aprovacao", "a1", "aceitar", false]]);
});

test("two requests: asks which, numbered list", async () => {
  const b = base(); b.args.fontes.push(fonte("skill", ["s1"], b.feitos));
  assert.match((await msg(b, "sim")).reply.text, /Qual\?/);
  assert.deepEqual(b.feitos, []);
});

test("1 after Qual? picks oldest and does not go to harvest", async () => {
  const b = base(); b.args.fontes.push(fonte("skill", ["s1"], b.feitos));
  await msg(b, "sim");
  assert.equal(await msg(b, "1"), undefined);
  assert.deepEqual(b.feitos, [["aprovacao", "a1", "aceitar", true]]);
  assert.deepEqual(b.chamadas, []);
});

test("two requests and 2 picks skill, which answers by source text", async () => {
  const b = base(); b.args.fontes.push(fonte("skill", ["s1"], b.feitos));
  await msg(b, "sim");
  assert.equal((await msg(b, "2")).reply.text, "skill aceitar");
});

test("no request and with number: goes to harvest; with yes and no request: model goes on", async () => {
  const b = base({ fontes: [] });
  assert.equal((await msg(b, "1, 3")).reply.text, "colhi");
  assert.equal(await msg(b, "sim"), undefined);
  assert.deepEqual(b.chamadas, ["colheita"]);
});

test("WhatsApp uses no harvest or whole text", async () => {
  const b = base({ canal: "whatsapp" });
  assert.equal(await msg(b, "1, 3"), undefined);
  assert.equal(await msg(b, "texto inteiro"), undefined);
});

test("whole text returns SKILL.md and spends stored Qual?: 1 after does not pick", async () => {
  const b = base(); b.args.fontes.push(fonte("skill", ["s1"], b.feitos));
  await msg(b, "sim");
  assert.equal((await msg(b, "texto inteiro")).reply.text, "SKILL.md");
  assert.equal((await msg(b, "1")).reply.text, "colhi");
  assert.deepEqual(b.feitos, []);
});

test("whole text without pending skill, or module off, goes as normal message", async () => {
  assert.equal(await msg(base({ textoDaSkill: async () => null }), "texto inteiro"), undefined);
  assert.equal(await msg(base({ textoDaSkill: null }), "texto inteiro"), undefined);
});

test("a no after Qual? gives up without deciding", async () => {
  const b = base(); b.args.fontes.push(fonte("skill", ["s1"], b.feitos));
  await msg(b, "sim");
  assert.equal((await msg(b, "não")).reply.text, "Certo, não fiz nada.");
  assert.deepEqual(b.feitos, []);
});

test("source failing on list: error rises and nothing decided", async () => {
  const b = base(); b.args.fontes.push({ origem: "skill", candidatos: async () => { throw new Error("banco"); }, executar: async () => {} });
  await assert.rejects(msg(b, "sim"), /banco/);
  assert.deepEqual(b.feitos, []);
});

test("since: offer filters all sources; yes goes to model and old request stays open", async () => {
  const b = base(); b.args.fontes.push(fonte("skill", ["s1"], b.feitos)); // created 1 on each source
  b.args.desde = 5;
  assert.equal(await msg(b, "sim"), undefined);
  assert.equal(await msg(b, "não"), undefined);
  assert.deepEqual(b.feitos, []);
  assert.deepEqual(b.chamadas, []);
});

test("since: request created after offer, or without mark, decides normally", async () => {
  const b = base({ fontes: [] }); b.args.fontes.push(fonte("skill", ["s1"], b.feitos));
  b.args.desde = 1; // created 1 is not less than 1
  assert.equal((await msg(b, "sim")).reply.text, "skill aceitar");
  const c = base(); c.args.fontes.push(fonte("skill", ["s1"], c.feitos));
  assert.match((await msg(c, "sim")).reply.text, /Qual\?/);
});
