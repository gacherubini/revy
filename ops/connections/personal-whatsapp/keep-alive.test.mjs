import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gravarSituacao } from "./common.mjs";
import { manterServico, servicoVivo } from "./keep-alive.mjs";

function workspace(modulo) {
  const raiz = mkdtempSync(join(tmpdir(), "wpp-manter-"));
  mkdirSync(join(raiz, "config"));
  writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ modulos: { whatsappPessoal: modulo } }));
  return raiz;
}

test("timer only starts service with someone connected and it stopped", () => {
  const subidos = [];
  const subir = (nome) => (subidos.push(nome), true);
  const raiz = workspace(true), pasta = join(raiz, "fora");
  assert.equal(manterServico(raiz, { pasta, subir }), "ninguem");
  gravarSituacao(raiz, "caio", { final: "1234", desde: 1, situacao: "deslogada" });
  assert.equal(manterServico(raiz, { pasta, subir }), "ninguem");
  gravarSituacao(raiz, "caio", { final: "1234", desde: 1, situacao: "ligada" });
  assert.equal(manterServico(raiz, { pasta, subir, vivo: () => true }), "de-pe");
  assert.equal(manterServico(raiz, { pasta, subir }), "subiu");
  assert.deepEqual(subidos, ["whatsapp-pessoal"]);
  const desligado = workspace(false);
  gravarSituacao(desligado, "caio", { final: "1234", desde: 1, situacao: "ligada" });
  assert.equal(manterServico(desligado, { pasta, subir }), "desligado");
});

test("servico.json with this process pid counts alive; without file, no", () => {
  const pasta = mkdtempSync(join(tmpdir(), "wpp-vivo-"));
  assert.equal(servicoVivo(pasta), false);
  writeFileSync(join(pasta, "servico.json"), JSON.stringify({ porta: 1, token: "x".repeat(64), pid: process.pid }));
  assert.equal(servicoVivo(pasta), true);
});
