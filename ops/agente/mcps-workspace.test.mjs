// config/mcps.json: MCPs the workspace declares (client code, outside engine). Fixture in temporary folder.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lerMcpsDoWorkspace } from "./mcps-workspace.mjs";
import { lerErros } from "../comum/erros.mjs";
import { precisaDeSim } from "../aprovacao/aprovacao.mjs";

function ws({ mcps, arquivos = ["mcps/x.mjs"], pessoas = { ana: { dono: true }, bia: {} } } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), "mcps-ws-"));
  mkdirSync(join(raiz, "config"), { recursive: true });
  mkdirSync(join(raiz, "mcps"), { recursive: true });
  for (const a of arquivos) writeFileSync(join(raiz, a), "// mcp\n");
  writeFileSync(join(raiz, "config", "pessoas.json"), JSON.stringify(pessoas));
  if (mcps !== undefined) writeFileSync(join(raiz, "config", "mcps.json"), typeof mcps === "string" ? mcps : JSON.stringify(mcps));
  return raiz;
}
const ENV = { A: "valor" };

test("valid MCP enters", () => {
  const raiz = ws({ mcps: { pluggy: { arquivo: "mcps/x.mjs", env: ["A"], quem: "dono" } } });
  assert.deepEqual(lerMcpsDoWorkspace(raiz, { env: ENV, registrar: () => assert.fail("não devia registrar") }),
    { pluggy: { arquivo: "mcps/x.mjs", env: ["A"], quem: "dono" } });
});

test("who can can be todos or list of existing people", () => {
  const raiz = ws({ mcps: { um: { arquivo: "mcps/x.mjs", env: [], quem: "todos" }, dois: { arquivo: "mcps/x.mjs", env: [], quem: ["bia"] } } });
  assert.deepEqual(Object.keys(lerMcpsDoWorkspace(raiz, { env: {}, registrar: () => assert.fail("não devia registrar") })), ["um", "dois"]);
});

test("without config/mcps.json, no MCP and no error", () => {
  assert.deepEqual(lerMcpsDoWorkspace(ws(), { env: ENV, registrar: () => assert.fail("não devia registrar") }), {});
});

const INVALIDOS = {
  "arquivo que não existe": { m: { arquivo: "mcps/nao-existe.mjs", env: ["A"], quem: "dono" } },
  "arquivo fora do workspace (../x.mjs)": { m: { arquivo: "../x.mjs", env: ["A"], quem: "dono" } },
  "variável faltando": { m: { arquivo: "mcps/x.mjs", env: ["A", "FALTA"], quem: "dono" } },
  "quem desconhecido": { m: { arquivo: "mcps/x.mjs", env: ["A"], quem: ["carla"] } },
  "nome reservado brain_ana": { brain_ana: { arquivo: "mcps/x.mjs", env: ["A"], quem: "dono" } },
  "nome reservado playwright": { playwright: { arquivo: "mcps/x.mjs", env: ["A"], quem: "dono" } },
};
for (const [caso, mcps] of Object.entries(INVALIDOS)) {
  test(`invalid stays out and records:${caso}`, () => {
    const erros = [];
    assert.deepEqual(lerMcpsDoWorkspace(ws({ mcps }), { env: ENV, registrar: (_, e) => erros.push(e) }), {});
    assert.equal(erros.length, 1);
    assert.equal(erros[0].tipo, "mcp-invalido");
    assert.equal(erros[0].origem, "mcps");
  });
}

test("one invalid does not take down others", () => {
  const raiz = ws({ mcps: { bom: { arquivo: "mcps/x.mjs", env: ["A"], quem: "dono" }, ruim: { arquivo: "mcps/y.mjs", env: [], quem: "dono" } } });
  assert.deepEqual(Object.keys(lerMcpsDoWorkspace(raiz, { env: ENV, registrar: () => {} })), ["bom"]);
});

test("mcps.json that is not JSON records and does not throw", () => {
  const erros = [];
  assert.deepEqual(lerMcpsDoWorkspace(ws({ mcps: "{ quebrado" }), { env: ENV, registrar: (_, e) => erros.push(e) }), {});
  assert.equal(erros.length, 1);
});

test("with real registrarErro, invalid MCP does not throw and writes to month log", () => {
  const raiz = ws({ mcps: { m: { arquivo: "mcps/nao-existe.mjs", env: [], quem: "dono" } } });
  assert.deepEqual(lerMcpsDoWorkspace(raiz, { env: {} }), {});
  assert.equal(lerErros(raiz, { origem: "mcps" }).length, 1);
});

test("workspace MCP asks no yes (read tools pass straight)", () => {
  for (const t of ["fatura_cartao", "investimentos"]) assert.equal(precisaDeSim(`pluggy__${t}`, {}), null, t);
});
