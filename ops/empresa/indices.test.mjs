import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { indexar, tirarDoIndice } from "./indices.mjs";

function pasta(t, arquivos) {
  const raiz = mkdtempSync(join(tmpdir(), "indices-")); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const [rel, texto] of Object.entries(arquivos)) { mkdirSync(dirname(join(raiz, rel)), { recursive: true }); writeFileSync(join(raiz, rel), texto); }
  return { raiz, ler: (rel) => readFileSync(join(raiz, rel), "utf8") };
}

test("indexar: adds only missing line, at end, with file line break; repeating changes nothing", (t) => {
  const { raiz, ler } = pasta(t, { "Projects/_indice.md": "- [Obra](obra/INSTRUCOES.md): a casa\n", "Projects/obra/_indice.md": "# Obra\r\n\r\n- `a.md` — o que a Ana escreveu", "Projects/obra/a.md": "", "Projects/obra/b.md": "" });
  assert.deepEqual(indexar(raiz, ["Projects/obra/b.md"]), ["Projects/obra/_indice.md"]);
  assert.equal(ler("Projects/obra/_indice.md"), "# Obra\r\n\r\n- `a.md` — o que a Ana escreveu\r\n- `b.md`\r\n");
  assert.deepEqual(indexar(raiz, ["Projects/obra/b.md", "Projects/obra/a.md"]), []);
});

test("indexar: folder without index is born with all it has; dated, hidden and line-breaking name stay out", (t) => {
  const { raiz, ler } = pasta(t, { "Spaces/_indice.md": "# Spaces\n", "Spaces/acme/MEMORY.md": "", "Spaces/acme/atas/x.md": "", "Spaces/acme/2026-12-01-nota.md": "", "Spaces/acme/.gitkeep": "", "Spaces/acme/_rascunho.md": "", "Spaces/acme/a`b.md": "" });
  assert.deepEqual(indexar(raiz, ["Spaces/acme/MEMORY.md"], { nota: "criado por proposta de @ana" }), ["Spaces/_indice.md", "Spaces/acme/_indice.md"]);
  assert.equal(ler("Spaces/_indice.md"), "# Spaces\n- `acme/`\n");
  assert.equal(ler("Spaces/acme/_indice.md"), "# acme\n\n- `MEMORY.md` — criado por proposta de @ana\n- `atas/`\n");
});

test("indexar: project enters by link, which filtrarLinks hides; outside indexed folders, nothing", (t) => {
  const { raiz, ler } = pasta(t, { "Projects/horta/x.md": "", "Skills/a/SKILL.md": "", "nota.md": "" });
  assert.deepEqual(indexar(raiz, ["Projects/horta/x.md", "Skills/a/SKILL.md", "nota.md"]), ["Projects/_indice.md", "Projects/horta/_indice.md"]);
  assert.equal(ler("Projects/_indice.md"), "# Projects\n\n- [horta](horta/INSTRUCOES.md)\n"); assert.equal(existsSync(join(raiz, "Skills/_indice.md")), false);
});

test("indexar: `pode` leaves index as is, and linked folder not followed", (t) => {
  const { raiz } = pasta(t, { "Projects/_indice.md": "# P\n", "Projects/obra/x.md": "", "fora/y.md": "" });
  assert.deepEqual(indexar(raiz, ["Projects/obra/x.md"], { pode: (i) => i !== "Projects/_indice.md" }), ["Projects/obra/_indice.md"]);
  try { symlinkSync(join(raiz, "fora"), join(raiz, "Projects/obra/atalho"), "junction"); } catch { return; }
  indexar(raiz, ["Projects/obra/atalho/y.md"]);
  assert.equal(existsSync(join(raiz, "fora/_indice.md")), false);
  // Index not a common file (a link, here to a folder) stays as is.
  rmSync(join(raiz, "Projects/obra/_indice.md")); symlinkSync(join(raiz, "fora"), join(raiz, "Projects/obra/_indice.md"), "junction");
  assert.deepEqual(indexar(raiz, ["Projects/obra/x.md"], { pode: (i) => i !== "Projects/_indice.md" }), []);
});

test("tirarDoIndice: only item line leaves", (t) => {
  const { raiz, ler } = pasta(t, { "Projects/obra/esteira/_indice.md": "# esteira\n\n- `7-a/`\n- `17-a/` — nota\n" });
  assert.equal(tirarDoIndice(raiz, "Projects/obra/esteira/7-a"), "Projects/obra/esteira/_indice.md");
  assert.equal(ler("Projects/obra/esteira/_indice.md"), "# esteira\n\n- `17-a/` — nota\n");
  assert.equal(tirarDoIndice(raiz, "Projects/obra/esteira/7-a"), null); assert.equal(tirarDoIndice(raiz, "Projects/nada/x"), null);
});
