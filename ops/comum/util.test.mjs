import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { dormirParado, dentroDeEstado, ehObjeto, erro, escapar, gravarAtomico, lerJson, opcao, semAcento } from "./util.mjs";

const pasta = () => mkdtempSync(join(tmpdir(), "util-"));

test("gravarAtomico writes content and leaves no temporary", () => {
  const a = join(pasta(), "x.json");
  gravarAtomico(a, "um");
  gravarAtomico(a, "dois");
  assert.equal(readFileSync(a, "utf8"), "dois");
  assert.deepEqual(readdirSync(dirname(a)), ["x.json"]);
});

// Dashboard, timer and gateway write the same file: with a single temporary, one's rename took the other's (ENOENT) or half JSON.
test("two processes writing same file lose no write nor leave broken JSON", async () => {
  const a = join(pasta(), "x.json"), UTIL = pathToFileURL(join(import.meta.dirname, "util.mjs")).href;
  gravarAtomico(a, "[]");
  const codigo = `import { gravarAtomico } from ${JSON.stringify(UTIL)}; import { readFileSync } from "node:fs";
    const [, a, n] = process.argv; let ruins = 0;
    const insistir = (f) => { for (let i = 0; ; i++) try { return f(); } catch (e) { if (i > 200 || !["EPERM", "EACCES", "EBUSY"].includes(e.code)) throw e; } };
    for (let i = 0; i < 400; i++) {
      try { insistir(() => gravarAtomico(a, JSON.stringify(Array(200 * n).fill(n)))); } catch { ruins++; }
      try { JSON.parse(insistir(() => readFileSync(a, "utf8"))); } catch { ruins++; }
    }
    console.log(ruins);`;
  const rodar = (n) => promisify(execFile)(process.execPath, ["--input-type=module", "-e", codigo, a, n]);
  const saidas = await Promise.all([rodar("1"), rodar("9")]);
  assert.deepEqual(saidas.map((s) => s.stdout.trim()), ["0", "0"]);
  assert.deepEqual(readdirSync(dirname(a)), ["x.json"]);
});

test("failing gravarAtomico removes temporary and leaves file as it was", () => {
  const d = pasta(), a = join(d, "x");
  mkdirSync(join(a, "dentro"), { recursive: true }); // a folder in place of the file: rename fails
  assert.throws(() => gravarAtomico(a, "um"));
  assert.deepEqual(readdirSync(d), ["x"]);
});

test("lerJson reads file and returns default if missing or broken", () => {
  const d = pasta(), ok = join(d, "ok.json"), ruim = join(d, "ruim.json");
  writeFileSync(ok, '{"a":1}');
  writeFileSync(ruim, "{nao");
  assert.deepEqual(lerJson(ok), { a: 1 });
  assert.equal(lerJson(join(d, "falta.json")), null);
  assert.deepEqual(lerJson(ruim, {}), {});
  assert.equal(lerJson(ruim, 7), 7);
});

test("erro carries status", () => {
  const e = erro(404, "sumiu");
  assert.ok(e instanceof Error);
  assert.equal(e.status, 404);
  assert.equal(e.message, "sumiu");
});
test("dentroDeEstado aceita apenas arquivos dentro de estado", () => {
  const raiz = pasta();
  const estado = join(raiz, "estado");

  // A file inside estado is accepted.
  assert.equal(dentroDeEstado(raiz, join(estado, "arquivo.json")), true);

  // The estado folder itself is not accepted.
  assert.equal(dentroDeEstado(raiz, estado), false);

  // Parent directory traversal is refused.
  assert.equal(dentroDeEstado(raiz, join(estado, "..")), false);
  assert.equal(dentroDeEstado(raiz, join(estado, "..", "x")), false);

  // A sibling folder is not inside estado.
  assert.equal(dentroDeEstado(raiz, join(raiz, "estado-x", "a")), false);

  // An absolute path elsewhere is refused.
  assert.equal(dentroDeEstado(raiz, join(pasta(), "fora", "arquivo.txt")), false);

  // A filename starting with two dots is still a valid filename.
  assert.equal(dentroDeEstado(raiz, join(estado, "..notes")), true);
});
test("escapar neutralizes regex metacharacters", () => {
  const texto = "a.b*c(d)[e]";
  assert.ok(new RegExp(`^${escapar(texto)}$`).test(texto));
  assert.equal(new RegExp(escapar("a.c")).test("abc"), false);
});

test("ehObjeto: plain object only", () => {
  assert.equal(ehObjeto({}), true);
  assert.equal(ehObjeto({ a: 1 }), true);
  for (const v of [null, undefined, [], "x", 1, true]) assert.equal(ehObjeto(v), false, String(v));
});

test("semAcento: lowercase and no accent", () => {
  assert.equal(semAcento("Configurações À Vista"), "configuracoes a vista");
  assert.equal(semAcento("já"), "ja");
});

test("dormirParado waits requested time", () => {
  const t0 = Date.now();
  dormirParado(30);
  assert.ok(Date.now() - t0 >= 25);
});

test("opcao reads value after --name; without it, null", () => {
  assert.equal(opcao("caso", ["node", "x.mjs", "--caso", "a"]), "a");
  assert.equal(opcao("caso", ["node", "x.mjs"]), null);
  assert.equal(opcao("caso", ["node", "x.mjs", "--caso"]), undefined);
});
