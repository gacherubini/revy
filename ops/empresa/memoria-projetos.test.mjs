import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoriaProjetosLigada, coletaFontesLigada } from "./memoria-projetos.mjs";

const temporarias = [];
after(() => { for (const r of temporarias) rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); });

function raiz({ modulos } = {}) {
  const r = mkdtempSync(join(tmpdir(), "memoria-projetos-"));
  temporarias.push(r);
  mkdirSync(join(r, "config"), { recursive: true });
  writeFileSync(join(r, "config", "cliente.json"), JSON.stringify({ modulos }));
  return r;
}

test("memoriaProjetosLigada follows modulos each call; unreadable cliente.json is false", () => {
  const r = raiz({ modulos: { memoriaProjetos: true } });
  assert.equal(memoriaProjetosLigada(r), true);
  writeFileSync(join(r, "config", "cliente.json"), "{nao");
  assert.equal(memoriaProjetosLigada(r), false);
});
test("coletaFontesLigada asks coletaFontes, memoriaProjetos and pessoas", () => {
  assert.equal(coletaFontesLigada(raiz({ modulos: { coletaFontes: true } })), false);
  assert.equal(coletaFontesLigada(raiz({ modulos: { memoriaProjetos: true } })), false);
  assert.equal(coletaFontesLigada(raiz({ modulos: { memoriaProjetos: true, coletaFontes: true } })), false);
  assert.equal(coletaFontesLigada(raiz({ modulos: { pessoas: true, memoriaProjetos: true, coletaFontes: true } })), true);
});
