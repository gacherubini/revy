import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { limparCache, pastaDoCache } from "./compile-cache.mjs";

function montar(t, { version = "2026.9.6" } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), "cache-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const pacote = join(raiz, "openclaw"), temporaria = join(raiz, "tmp");
  mkdirSync(pacote);
  mkdirSync(temporaria);
  writeFileSync(join(pacote, "package.json"), JSON.stringify({ name: "openclaw", version }));
  return { pacote, temporaria };
}
const encher = (pasta) => { mkdirSync(join(pasta, "v24-x64"), { recursive: true }); writeFileSync(join(pasta, "v24-x64", "a1b2"), "x"); };

test("deletes only this installation's cache", (t) => {
  const { pacote, temporaria } = montar(t);
  const minha = pastaDoCache(pacote, { temporaria });
  const { mtimeMs, size } = statSync(join(pacote, "package.json"));
  assert.equal(minha, join(temporaria, "node-compile-cache", "openclaw", "2026.9.6", `${Math.trunc(mtimeMs)}-${size}`));
  const deOutraInstalacao = join(minha, "..", "1-2"), deOutroPrograma = join(temporaria, "node-compile-cache", "v24-x64");
  for (const p of [minha, deOutraInstalacao, deOutroPrograma]) encher(p);
  assert.equal(limparCache(pacote, { temporaria }), true);
  assert.equal(existsSync(minha), false);
  assert.equal(existsSync(deOutraInstalacao), true);
  assert.equal(existsSync(deOutroPrograma), true);
  assert.equal(limparCache(pacote, { temporaria }), false);
});

test("a version that is not a version never becomes a path", (t) => {
  const { pacote, temporaria } = montar(t, { version: "../../.." });
  assert.throws(() => limparCache(pacote, { temporaria }), /versão do OpenClaw ilegível/);
});
