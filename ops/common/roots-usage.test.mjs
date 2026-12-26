// Static guard of the two roots rule (ops/common/roots.mjs): reads or writes data → raizDoWorkspace();
// finds code (ops/, site/) → raizDoMotor(). Each finding comes as file:line, so the failure already says where to change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { raizDoMotor } from "./roots.mjs";

const MOTOR = raizDoMotor();
const IGNORAR = new Set(["node_modules", ".git"]);

function arquivos(pasta) {
  const lista = [];
  for (const e of readdirSync(pasta, { withFileTypes: true })) {
    if (IGNORAR.has(e.name)) continue;
    const caminho = join(pasta, e.name);
    if (e.isDirectory()) lista.push(...arquivos(caminho));
    else if (/\.(mjs|js)$/.test(e.name) && !/\.test\.mjs$/.test(e.name) && e.name !== "roots.mjs") lista.push(caminho);
  }
  return lista;
}

// Removes comments (/* */ and // at line start or after space; "https://" and "Skills/*/x" stay) keeping
// lines, so line numbers stay right.
function semComentarios(texto) {
  return texto
    .replace(/(^|\s)\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ""))
    .split("\n")
    .map((linha) => linha.replace(/(^|\s)\/\/.*$/, "$1"))
    .join("\n");
}

const TODOS = ["ops", "site"].flatMap((p) => arquivos(join(MOTOR, p)));

export function achadosForaDe(fora, regex) {
  const achados = [];
  for (const arquivo of TODOS) {
    const rel = relative(MOTOR, arquivo).split(sep).join("/");
    if (fora.includes(rel)) continue;
    semComentarios(readFileSync(arquivo, "utf8")).split("\n").forEach((linha, i) => {
      if (regex.test(linha)) achados.push(`${rel}:${i + 1}`);
    });
  }
  return achados;
}
const achados = (regex) => achadosForaDe([], regex);

test("nobody climbs folders to find the root", () => {
  assert.deepEqual(achados(/["']\.\.["']\s*,\s*["']\.\.["']|["']\.\.\/\.\.["']|process\.argv\[1\][^\n]{0,40}\.\./), []);
});

test("no code path built from data root", () => {
  assert.deepEqual(achados(/\b(raiz|RAIZ)\b[^;\n]{0,40}["'`](ops|site)[\/"'`]/), []);
});

test("no data written inside ops/", () => {
  assert.deepEqual(achadosForaDe([], /["'`]ops\/evals\/(casos-aprendizado|resultados)/), []);
});

test("no spawn with script relative to cwd", () => {
  assert.deepEqual(achadosForaDe(["ops/operations/deploy.mjs"], /(spawn|spawnSync|execFile|fork)\([^)]*["'`](ops|site)\//), []);
});
