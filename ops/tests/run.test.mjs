import { test } from "node:test";
import assert from "node:assert/strict";
import { ligarBanco, URL_RAPIDA } from "./run.mjs";

function semBancoExterno(t) {
  const anterior = process.env.BRAIN_DB_URL_TESTE;
  delete process.env.BRAIN_DB_URL_TESTE;
  t.after(() => {
    if (anterior === undefined) delete process.env.BRAIN_DB_URL_TESTE;
    else process.env.BRAIN_DB_URL_TESTE = anterior;
  });
}

for (const [caso, falha, motivo] of [
  ["porta ocupada", { status: 1, stderr: "  porta ocupada\r\nmais detalhes" }, "porta ocupada"],
  ["Docker ausente", { status: null, error: new Error("spawnSync docker ENOENT") }, "spawnSync docker ENOENT"],
  ["sem diagnóstico", { status: 1, stderr: "  \n" }, ""],
]) {
  test(`pula os testes de banco e explica a falha: ${caso}`, async (t) => {
    semBancoExterno(t);
    const log = t.mock.method(console, "log", () => {});
    const url = await ligarBanco((acao) => acao === "inspect" ? { stdout: "false" } : falha);
    assert.equal(url, null);
    const mensagem = log.mock.calls.flatMap((c) => c.arguments).join(" ");
    assert.match(mensagem, /tests that need a database will be skipped/i);
    assert.ok(mensagem.endsWith(motivo || "skipped."));
    assert.doesNotMatch(mensagem, /mais detalhes|undefined|null/);
  });
}

test("usa o banco configurado sem chamar Docker", async (t) => {
  semBancoExterno(t);
  process.env.BRAIN_DB_URL_TESTE = "banco-externo";
  assert.equal(await ligarBanco(() => assert.fail("Docker chamado")), "banco-externo");
});

test("aguarda o banco após iniciar o contêiner", async (t) => {
  semBancoExterno(t);
  const acoes = [];
  const url = await ligarBanco((acao) => {
    acoes.push(acao);
    return { status: 0, stdout: "false" };
  });
  assert.deepEqual(acoes, ["inspect", "run", "exec"]);
  assert.equal(url, URL_RAPIDA);
});
