import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afetados, mapaDosTestes } from "./affected.mjs";
import { quantosJuntos } from "./run.mjs";

function montar(t, arquivos) {
  const raiz = mkdtempSync(join(tmpdir(), "afetados-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  for (const [rel, texto] of Object.entries(arquivos)) { mkdirSync(dirname(join(raiz, rel)), { recursive: true }); writeFileSync(join(raiz, rel), texto); }
  return raiz;
}
const REPO = {
  "ops/a/fundo.mjs": "export const f = 1;\n",
  "ops/a/meio.mjs": 'import { f } from "./fundo.mjs";\nexport const m = f;\n',
  "ops/a/cli.mjs": 'import "./fundo.mjs";\n',
  "ops/a/solto.mjs": "export const s = 1;\n",
  "ops/a/meio.test.mjs": 'import { m } from "./meio.mjs";\n',
  "ops/a/cli.test.mjs": 'spawn("node", [join(RAIZ, "ops", "a", "cli.mjs")]);\n',
  "ops/a/varre.test.mjs": 'readdirSync("ops");\n',
  "site/public/settings.html": '<script type="module" src="settings.js"></script><link rel="stylesheet" href="settings.css">',
  "site/public/settings.js": 'import "./voz.js";\n', "site/public/voz.js": "", "site/public/settings.css": "",
  "site/server/server.mjs": "export const PAGINAS = { '/': 'team.html', '/ajustes': 'settings.html' };\n",
  "site/server/settings-layout.test.mjs": 'await p.goto(base + "/ajustes?aba=voz");\n',
};
const quais = (raiz, ...m) => afetados(raiz, m, mapaDosTestes(raiz)).testes.sort();

test("lower module reaches who imports, who launches program by name and who scans folder", (t) => {
  assert.deepEqual(quais(montar(t, REPO), "ops/a/fundo.mjs"), ["ops/a/cli.test.mjs", "ops/a/meio.test.mjs", "ops/a/varre.test.mjs"]);
});
test("unused module only reaches scanners", (t) => {
  assert.deepEqual(quais(montar(t, REPO), "ops/a/solto.mjs"), ["ops/a/varre.test.mjs"]);
});
test("screen file reaches test opening page, even by import of import", (t) => {
  const raiz = montar(t, REPO);
  for (const f of ["voz.js", "settings.css"]) assert.ok(quais(raiz, `site/public/${f}`).includes("site/server/settings-layout.test.mjs"), f);
});
test("changed test runs itself", (t) => {
  assert.ok(quais(montar(t, REPO), "ops/a/meio.test.mjs").includes("ops/a/meio.test.mjs"));
});
test("dependency, migration and test helper run all", (t) => {
  const raiz = montar(t, REPO);
  for (const f of ["package-lock.json", "ops/common/database/migrations/099.sql", "ops/tests/database-fixture.mjs"]) {
    const r = afetados(raiz, [f]); assert.equal(r.tudo, true, f); assert.equal(r.testes.length, 4, f);
  }
});
test("how many together: respects cores and free memory, and is never zero", () => {
  const gb = 1024 ** 3;
  assert.equal(quantosJuntos(12, 20 * gb), 9); assert.equal(quantosJuntos(12, 3 * gb), 3); assert.equal(quantosJuntos(1, gb / 2), 1);
});
