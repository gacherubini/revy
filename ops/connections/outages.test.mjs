import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { comQueda, integracoesFora } from "./outages.mjs";

const novaRaiz = () => mkdtempSync(join(tmpdir(), "quedas-"));

test("single failure does not warn; second in a row does; a success clears", async () => {
  const raiz = novaRaiz();
  let modo = "cai", t = 1000;
  const chamar = comQueda(async () => { if (modo === "cai") throw new Error("rede"); return { isError: modo === "ferramenta" }; }, { raiz, nome: "composio", apps: ["gmail"], agora: () => t });
  await assert.rejects(chamar("X", {}), /rede/);
  assert.deepEqual(integracoesFora(raiz, { agora: 1000 }), []);
  t = 2000; await assert.rejects(chamar("X", {}));
  assert.deepEqual(integracoesFora(raiz, { agora: 2000 }), [{ nome: "composio", apps: ["gmail"], desde: 1000 }]);
  modo = "ok"; await chamar("X", {});
  assert.deepEqual(integracoesFora(raiz, { agora: 2000 }), []);
  modo = "cai"; t = 3000; await assert.rejects(chamar("X", {}));
  assert.deepEqual(integracoesFora(raiz, { agora: 3000 }), [], "depois do sucesso a contagem recomeça");
});

test("tool error is an answer: does not count as failure and clears", async () => {
  const raiz = novaRaiz();
  let cai = true;
  const chamar = comQueda(async () => { if (cai) throw new Error("rede"); return { isError: true }; }, { raiz, nome: "composio", apps: ["gmail"], agora: () => 1 });
  await assert.rejects(chamar("X", {}));
  await assert.rejects(chamar("X", {}));
  assert.equal(integracoesFora(raiz, { agora: 1 }).length, 1);
  cai = false; await chamar("X", {});
  assert.deepEqual(integracoesFora(raiz, { agora: 1 }), []);
});

test("two failures over 15 minutes apart are not consecutive", async () => {
  const raiz = novaRaiz();
  let t = 0;
  const chamar = comQueda(async () => { throw new Error("rede"); }, { raiz, nome: "composio", apps: ["gmail"], agora: () => t });
  await assert.rejects(chamar("X", {}));
  t = 16 * 60_000; await assert.rejects(chamar("X", {}));
  assert.deepEqual(integracoesFora(raiz, { agora: t }), []);
});

test("notice expires 15 minutes after last failure", async () => {
  const raiz = novaRaiz();
  const chamar = comQueda(async () => { throw new Error("rede"); }, { raiz, nome: "composio", apps: ["gmail"], agora: () => 0 });
  await assert.rejects(chamar("X", {}));
  await assert.rejects(chamar("X", {}));
  assert.equal(integracoesFora(raiz, { agora: 15 * 60_000 }).length, 1);
  assert.equal(integracoesFora(raiz, { agora: 15 * 60_000 + 1 }).length, 0);
});

test("missing folder or corrupted file: no outage, no error", () => {
  const raiz = novaRaiz();
  assert.deepEqual(integracoesFora(join(raiz, "nao-existe")), []);
  mkdirSync(join(raiz, "estado", "quedas"), { recursive: true });
  writeFileSync(join(raiz, "estado", "quedas", "x.json"), "{quebrado");
  assert.deepEqual(integracoesFora(raiz), []);
});
