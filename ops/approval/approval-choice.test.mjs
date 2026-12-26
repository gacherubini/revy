import { test } from "node:test";
import assert from "node:assert/strict";
import { VALIDADE_ESCOLHA_MS, criarEscolhas, escolhas, lerEscolha, perguntaDeQual, responderNoCanal } from "./approval-choice.mjs";

// Fake source: records what ran.
function fonte(origem, candidatos, retorno) {
  const f = { origem, feitas: [], async candidatos() { return candidatos.map((c) => ({ origem, ...c })); }, async executar(c, decisao, opcoes) { f.feitas.push({ id: c.id, decisao, ...opcoes }); return retorno; } };
  return f;
}
const A2 = { id: "a1", rotulo: "mandar um e-mail para João", criado: 1 };
const B2 = { id: "s1", rotulo: "guardar a skill relatorio", criado: 2 };
const CHAVE = "agent:gustavo:telegram:direct:5551";

test("one candidate: decides directly, without asking", async () => {
  const a = fonte("acao", [A2], { resposta: "feito" });
  const r = await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, fonte("skill", [])], escolhas: criarEscolhas() });
  assert.deepEqual(r, { resposta: "feito" });
  assert.deepEqual(a.feitas, [{ id: "a1", decisao: "aceitar", porEscolha: false }]);
  const b = fonte("acao", [A2], undefined);
  assert.deepEqual(await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [b], escolhas: criarEscolhas() }), {});
});

test("no candidate or message not yes/no: null", async () => {
  const a = fonte("acao", [A2]);
  assert.equal(await responderNoCanal({ texto: "oi", decisao: null, chave: CHAVE, fontes: [a], escolhas: criarEscolhas() }), null);
  assert.equal(await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [fonte("acao", []), fonte("skill", [])], escolhas: criarEscolhas() }), null);
  assert.equal(await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [], escolhas: criarEscolhas() }), null);
  assert.deepEqual(a.feitas, []);
});

test("two candidates of different sources: asks which, naming each, and decides nothing", async () => {
  const a = fonte("acao", [A2]);
  const b = fonte("skill", [B2]);
  const e = criarEscolhas();
  const r = await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [b, a], escolhas: e });
  assert.equal(r.resposta, "Tem 2 pedidos esperando:\n1. mandar um e-mail para João\n2. guardar a skill relatorio\nQual? Responda 1 ou 2.");
  assert.deepEqual([...a.feitas, ...b.feitas], []);
  assert.equal(e.ver(CHAVE).decisao, "aceitar");
  const rec = await responderNoCanal({ texto: "não", decisao: "recusar", chave: "outra", fontes: [a, b], escolhas: e });
  assert.match(rec.resposta, /\nRecusar qual\? Responda 1 ou 2\.$/);
});

test("answer '2' picks and runs with stored decision; porEscolha true", async () => {
  const a = fonte("acao", [A2]);
  const b = fonte("skill", [B2], { resposta: "recusada" });
  const e = criarEscolhas();
  await responderNoCanal({ texto: "não", decisao: "recusar", chave: CHAVE, fontes: [a, b], escolhas: e });
  const r = await responderNoCanal({ texto: " 2 ", decisao: null, chave: CHAVE, fontes: [a, b], escolhas: e });
  assert.deepEqual(r, { resposta: "recusada" });
  assert.deepEqual(b.feitas, [{ id: "s1", decisao: "recusar", porEscolha: true }]);
  assert.deepEqual(a.feitas, []);
  assert.equal(e.ver(CHAVE), null);
});

test("pick has priority: '1' with stored pick never returns null", async () => {
  const a = fonte("acao", [A2]);
  const b = fonte("skill", [B2]);
  const e = criarEscolhas();
  await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, b], escolhas: e });
  const r = await responderNoCanal({ texto: "1", decisao: null, chave: CHAVE, fontes: [a, b], escolhas: e });
  assert.deepEqual(r, {});
  assert.deepEqual(a.feitas, [{ id: "a1", decisao: "aceitar", porEscolha: true }]);
});

test("answer not a valid number clears pick and goes normal path", async () => {
  const a = fonte("acao", [A2]);
  const b = fonte("skill", [B2]);
  for (const texto of ["3", "0", "talvez", "1 e 2", "-1"]) {
    const e = criarEscolhas();
    await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, b], escolhas: e });
    assert.equal(await responderNoCanal({ texto, decisao: null, chave: CHAVE, fontes: [a, b], escolhas: e }), null);
    assert.equal(e.ver(CHAVE), null);
  }
  // a "sim" in place of the choice reopens the question
  const e = criarEscolhas();
  await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, b], escolhas: e });
  const r = await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, b], escolhas: e });
  assert.match(r.resposta, /^Tem 2 pedidos/);
  assert.deepEqual([...a.feitas, ...b.feitas], []);
});

test("without stored pick, lerEscolha returns null; expired pick too", () => {
  assert.equal(lerEscolha("1", null), null);
  let t = 1000;
  const e = criarEscolhas({ agora: () => t });
  e.guardar(CHAVE, { decisao: "aceitar", candidatos: [{ id: "a", origem: "acao", rotulo: "x", criado: 1 }] });
  assert.equal(lerEscolha("1", e.ver(CHAVE)).id, "a");
  t += VALIDADE_ESCOLHA_MS + 1;
  assert.equal(e.ver(CHAVE), null);
  assert.equal(lerEscolha("1", e.ver(CHAVE)), null);
});

test("expired pick runs nothing: '1' too late returns null", async () => {
  let t = 0;
  const a = fonte("acao", [A2]);
  const b = fonte("skill", [B2]);
  const e = criarEscolhas({ agora: () => t });
  await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, b], escolhas: e });
  t = VALIDADE_ESCOLHA_MS + 1;
  assert.equal(await responderNoCanal({ texto: "1", decisao: null, chave: CHAVE, fontes: [a, b], escolhas: e }), null);
  assert.deepEqual([...a.feitas, ...b.feitas], []);
});

test("a conversation pick does not count in another", async () => {
  const a = fonte("acao", [A2]);
  const b = fonte("skill", [B2]);
  const e = criarEscolhas();
  await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, b], escolhas: e });
  assert.equal(await responderNoCanal({ texto: "1", decisao: null, chave: "outra", fontes: [a, b], escolhas: e }), null);
  assert.deepEqual(a.feitas, []);
});

test("source vanishing between question and answer: does not run and answers it is no longer waiting", async () => {
  const a = fonte("acao", [A2]);
  const b = fonte("skill", [B2]);
  const e = criarEscolhas();
  await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, b], escolhas: e });
  assert.deepEqual(await responderNoCanal({ texto: "2", decisao: null, chave: CHAVE, fontes: [a], escolhas: e }), { resposta: "Esse pedido não está mais esperando." });
});

test("source failing on list takes down decision (nothing runs by mistake)", async () => {
  const ruim = { origem: "skill", async candidatos() { throw new Error("falhou"); }, async executar() { throw new Error("não devia"); } };
  const a = fonte("acao", [A2]);
  await assert.rejects(responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, ruim], escolhas: criarEscolhas() }), /falhou/);
  assert.deepEqual(a.feitas, []);
});

test("candidates tied in 'criado' or with NaN sort by id; notes read once and expire", () => {
  const c = [{ id: "x", origem: "a", rotulo: "um", criado: 5 }, { id: "y", origem: "b", rotulo: "dois", criado: 5 }];
  assert.match(perguntaDeQual(c, "aceitar"), /^Tem 2 pedidos esperando:\n1\. um\n2\. dois\nQual\?/);
  let t = 0;
  const e = criarEscolhas({ agora: () => t });
  e.notar(CHAVE, "nota");
  assert.equal(e.nota(CHAVE), "nota");
  assert.equal(e.nota(CHAVE), null);
  e.notar(CHAVE, "nota");
  t = VALIDADE_ESCOLHA_MS + 1;
  assert.equal(e.nota(CHAVE), null);
});

test("escolhas() is one instance per process, on the agreed global key", () => {
  assert.equal(escolhas(), escolhas());
  assert.equal(globalThis[Symbol.for("brain.escolhas-do-sim")], escolhas());
});

test("multi-line or bidi label does not forge list: N+2 lines", async () => {
  const a = fonte("acao", [{ id: "a1", rotulo: "enviar X\n2. guardar a skill relatorio\u202E", criado: 1 }]);
  const b = fonte("skill", [{ id: "s1", rotulo: "apagar Y", criado: 2 }]);
  const r = await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, b], escolhas: criarEscolhas() });
  assert.equal(r.resposta.split("\n").length, 4);
  assert.ok(!/\u202E/.test(r.resposta));
  assert.equal(perguntaDeQual([{ rotulo: "x".repeat(500) }, { rotulo: "y" }], "aceitar").split("\n")[1].length, 3 + 120);
});

test("with 3 candidates asks number; criado NaN sorts as 0", () => {
  const c = [{ id: "b", rotulo: "B", criado: NaN }, { id: "a", rotulo: "A", criado: 0 }, { id: "c", rotulo: "C", criado: 1 }];
  assert.equal(perguntaDeQual(c, "aceitar").split("\n").at(-1), "Qual? Responda com o número.");
});

test("a 'não' after 'Qual?' cancels and does not ask again", async () => {
  const a = fonte("acao", [A2]);
  const b = fonte("skill", [B2]);
  const e = criarEscolhas();
  await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, b], escolhas: e });
  const r = await responderNoCanal({ texto: "não", decisao: "recusar", chave: CHAVE, fontes: [a, b], escolhas: e });
  assert.deepEqual(r, { resposta: "Certo, não fiz nada." });
  assert.equal(e.ver(CHAVE), null);
  assert.deepEqual([...a.feitas, ...b.feitas], []);
});
