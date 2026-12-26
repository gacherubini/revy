// Extra cases of the common module (approval-choice.mjs) the event routine uses: list order and choice bound to conversation.
// They stay outside approval-choice.test.mjs, which is an exact copy of the save-as-skill branch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarEscolhas, responderNoCanal } from "./approval-choice.mjs";

function fonte(origem, candidatos) {
  const f = { origem, feitas: [], async candidatos() { return candidatos.map((c) => ({ origem, ...c })); }, async executar(c, decisao, opcoes) { f.feitas.push({ id: c.id, decisao, ...opcoes }); } };
  return f;
}
const CHAVE = "agent:dono1:telegram:direct:5551";

test("pick from another conversation does not spend this one: number here still picks", async () => {
  const a = fonte("acao", [{ id: "a1", rotulo: "um", criado: 1 }]);
  const b = fonte("skill", [{ id: "s1", rotulo: "dois", criado: 2 }]);
  const e = criarEscolhas();
  await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, b], escolhas: e });
  assert.equal(await responderNoCanal({ texto: "1", decisao: null, chave: "outra", fontes: [a, b], escolhas: e }), null);
  assert.deepEqual([...a.feitas, ...b.feitas], []);
  assert.deepEqual(await responderNoCanal({ texto: "1", decisao: null, chave: CHAVE, fontes: [a, b], escolhas: e }), {});
  assert.deepEqual(a.feitas, [{ id: "a1", decisao: "aceitar", porEscolha: true }]);
  assert.deepEqual(b.feitas, []);
});

test("candidates tied in 'criado' sort by id, not source order; number picks list's", async () => {
  const a = fonte("acao", [{ id: "x", rotulo: "um", criado: 5 }]);
  const b = fonte("skill", [{ id: "w", rotulo: "dois", criado: 5 }]);
  const e = criarEscolhas();
  const r = await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, b], escolhas: e });
  assert.equal(r.resposta, "Tem 2 pedidos esperando:\n1. dois\n2. um\nQual? Responda 1 ou 2.");
  await responderNoCanal({ texto: "1", decisao: null, chave: CHAVE, fontes: [a, b], escolhas: e });
  assert.deepEqual(b.feitas, [{ id: "w", decisao: "aceitar", porEscolha: true }]);
  assert.deepEqual(a.feitas, []);
});

test("with 3 candidates asks number; invalid criado counts 0 and ties by id", async () => {
  const a = fonte("acao", [{ id: "z", rotulo: "Z", criado: NaN }]);
  const b = fonte("skill", [{ id: "a", rotulo: "A", criado: 0 }, { id: "c", rotulo: "C", criado: 1 }]);
  const r = await responderNoCanal({ texto: "sim", decisao: "aceitar", chave: CHAVE, fontes: [a, b], escolhas: criarEscolhas() });
  assert.equal(r.resposta, "Tem 3 pedidos esperando:\n1. A\n2. Z\n3. C\nQual? Responda com o número.");
});
