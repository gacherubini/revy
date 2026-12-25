// Merge and test release are decided by the owner's button and by nothing else: no typed "sim" in any channel, no autonomy switch,
// no other agent. Every path that decides or lists requests is here.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alvoDoSim, caminhoDaDecisao, confirmadosSemDono, conferir, daSessao, decidir, decidirPeloTexto, engineRequests, hashDaChamada, isEngineRequest, notaDosPedidosDeRotina, notaDosPedidosDelegados,
  pendentesDaPessoa, publica, registroEmMemoria, vencidosSemAviso,
} from "./approval.mjs";
import { escolhas } from "./approval-choice.mjs";

const NOW = Date.now(), KEY = "agent:dona:telegram:direct:123";
const request = (tipo, over = {}) => ({
  id: tipo === "merge" ? "aaaaaaaaaaaaaaaa" : "bbbbbbbbbbbbbbbb", tipo, agente: "dona--porteiro", chave: null, sessao: "s1", canal: null, hash: null, titulo: "Juntar a PR #64?", onde: "GitHub", detalhes: [],
  pr: { agent: "porteiro", repo: "dono/projeto", numero: 64, sha: "a".repeat(40), baseRef: "main" }, criado: NOW, expira: NOW + 3600_000, estado: "pendente", decidido: null, ...over,
});
async function registry(...list) { const r = registroEmMemoria(); for (const x of list) await r.gravar(x); return r; }
const states = async (r) => (await engineRequests(r, NOW)).map((x) => x.estado);

for (const tipo of ["merge", "tests"]) {
  test(`${tipo}: \`decidir\` without the button refuses, whoever asks`, async () => {
    const r = await registry(request(tipo));
    const id = request(tipo).id;
    for (const who of [{ agente: "dona--porteiro" }, { pessoa: "dona" }, { agente: "dona" }, { agente: "dona--porteiro", button: true }, { pessoa: "bia", button: true }]) {
      assert.ok((await decidir(r, { id, decisao: "aceitar", ...who }, NOW)).erro, JSON.stringify(who));
    }
    assert.deepEqual(await states(r), ["pendente"]);
    assert.equal((await decidir(r, { id, pessoa: "dona", decisao: "aceitar", button: true }, NOW)).aprovacao.estado, "aceito");
  });

  test(`${tipo}: a typed "sim" or "manda" decides nothing, in the main chat, an agent's bot or WhatsApp`, async () => {
    const own = request(tipo, { chave: KEY, conversa: KEY, perguntado: NOW, cron: "r1" });
    const r = await registry(own);
    for (const [agente, chave] of [["dona", KEY], ["dona--porteiro", KEY], ["dona", "agent:dona:whatsapp:direct:+5511999990000"]]) {
      for (const texto of ["sim", "manda", "yes", "pode fazer", "não", "sempre deixar", "aprova", "1"]) {
        assert.equal(await alvoDoSim(r, agente, chave, NOW, texto), null);
        const { decisao, fontes, responder } = decidirPeloTexto(r, { agente, chave, texto }, NOW);
        for (const f of fontes) assert.deepEqual(await f.candidatos(), [], `${f.origem}: ${texto}`);
        await responder({ texto, decisao, chave, fontes, escolhas: escolhas() });
      }
    }
    assert.deepEqual(await states(r), ["pendente"]);
  });

  test(`${tipo}: it doesn't get in the way of a "sim" for something else`, async () => {
    const other = { id: "cccccccccccccccc", agente: "dona", chave: KEY, hash: "h", titulo: "Você quer apagar isto?", criado: NOW, expira: NOW + 3600_000, estado: "pendente", decidido: null, tool: "github__comando", cron: "r1", avisadoAoDono: NOW - 60_000 };
    const r = await registry(request(tipo), other);
    assert.equal((await alvoDoSim(r, "dona", KEY, NOW, "sim"))?.id, other.id);
  });
}

test("a tool call of any agent neither passes on an engine request nor touches it, however much that agent acts alone", async () => {
  const chamada = { agente: "dona--porteiro", chave: null, toolName: "composio__GITHUB_MERGE_A_PULL_REQUEST", params: { pull_number: 64 } };
  const r = await registry(request("merge", { estado: "aceito", decidido: NOW, hash: null }));
  const out = await conferir(r, chamada, NOW);
  assert.equal(out.passa, false); assert.notEqual(out.aprovacao.hash, null); assert.equal(out.aprovacao.hash, hashDaChamada(chamada.toolName, chamada.params));
  assert.deepEqual(await states(r), ["aceito"]);
});

test("they show to the owner only, are answered by the engine and stay out of the notes to the models", async () => {
  const r = await registry(request("merge"), request("tests"));
  assert.equal((await pendentesDaPessoa(r, "dona", NOW)).length, 2);
  assert.deepEqual(await pendentesDaPessoa(r, "bia", NOW), []);
  assert.deepEqual(await confirmadosSemDono(r, "bia", NOW), []);
  assert.equal((await daSessao(r, "s1", NOW)).length, 2);
  assert.equal(await notaDosPedidosDeRotina(r, "dona", NOW), "");
  assert.equal(await notaDosPedidosDelegados(r, "dona", KEY, NOW), "");
  assert.deepEqual(await vencidosSemAviso(r, NOW + 7200_000), []);
  const shown = publica(request("merge"));
  assert.deepEqual([shown.caminho, shown.pr, shown.tipo], ["engine", { slug: "dono/projeto", numero: 64 }, "merge"]);
  assert.equal(caminhoDaDecisao(request("tests", { canal: "telegram", chave: KEY, cron: "r1" })), "engine");
  assert.ok(!JSON.stringify(shown).includes("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
  assert.equal(isEngineRequest({ tipo: "review" }), false);
});
