import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filaMultipessoa } from "./multiperson-queue.mjs";

const temporarias = [];
after(() => { for (const r of temporarias) rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); });

function raiz({ cliente, clienteTexto, pessoas, pessoasTexto } = {}) {
  const r = mkdtempSync(join(tmpdir(), "fila-multipessoa-"));
  temporarias.push(r);
  mkdirSync(join(r, "config"), { recursive: true });
  if (clienteTexto !== undefined) writeFileSync(join(r, "config", "cliente.json"), clienteTexto);
  else if (cliente !== undefined) writeFileSync(join(r, "config", "cliente.json"), JSON.stringify(cliente));
  if (pessoasTexto !== undefined) writeFileSync(join(r, "config", "pessoas.json"), pessoasTexto);
  else if (pessoas !== undefined) writeFileSync(join(r, "config", "pessoas.json"), JSON.stringify(pessoas));
  return r;
}

test("off: false even with several people", () => {
  const r = raiz({ cliente: { modulos: { pessoas: true } }, pessoas: { gustavo: { dono: true }, ana: {} } });
  assert.equal(filaMultipessoa(r), false);
});

test("on with one person only: false", () => {
  assert.equal(filaMultipessoa(raiz({ cliente: { modulos: { fila: true } }, pessoas: { gustavo: { dono: true } } })), false);
});

test("on with two people, any role: true", () => {
  assert.equal(filaMultipessoa(raiz({ cliente: { modulos: { fila: true } }, pessoas: { gustavo: { dono: true }, ana: {} } })), true);
});

test("unreadable or missing registry, or invalid cliente.json: false, without throwing", () => {
  assert.equal(filaMultipessoa(raiz({ cliente: { modulos: { fila: true } }, pessoasTexto: "{nao" })), false);
  assert.equal(filaMultipessoa(raiz({ cliente: { modulos: { fila: true } } })), false);
  assert.equal(filaMultipessoa(raiz({ clienteTexto: "{nao", pessoas: { a: {}, b: {} } })), false);
});

test("reads each call: changing cliente.json changes answer without reloading module", () => {
  const r = raiz({ cliente: { modulos: { fila: true } }, pessoas: { gustavo: { dono: true }, ana: {} } });
  assert.equal(filaMultipessoa(r), true);
  writeFileSync(join(r, "config", "cliente.json"), JSON.stringify({ modulos: {} }));
  assert.equal(filaMultipessoa(r), false);
});
