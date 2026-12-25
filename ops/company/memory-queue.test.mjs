// Memory aging by queue: propose with (conf. ...), "still valid?", renew and remove.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { aprovar, pendentes, propor, proporConfirmacoes, rascunho, recusar, usarFila } from "./brain.mjs";
import { filaEmMemoria } from "./queue.mjs";
import { colherTudo, formatar } from "./harvest.mjs";

const T0 = Date.parse("2026-10-09T12:00:00Z");
const T1 = Date.parse("2026-10-19T12:00:00Z");
const MEM = "# M\n\n- 2026-01-01: velho (conf. 2026-07-01)\n- 2026-01-02: fresco (conf. 2026-10-01)\n";
const semBlame = () => [];

function raiz(arquivos = { "MEMORY.md": MEM }) {
  const r = mkdtempSync(join(tmpdir(), "memoria-fila-"));
  for (const [c, t] of Object.entries(arquivos)) { mkdirSync(dirname(join(r, c)), { recursive: true }); writeFileSync(join(r, c), t); }
  usarFila(r, filaEmMemoria());
  return r;
}

test("propose in MEMORY.md (company, Spaces, Projects) carries (conf. today); in other file no", async () => {
  const r = raiz({ "MEMORY.md": "# M\n", "Spaces/acme/MEMORY.md": "", "Projects/x/MEMORY.md": "", "Spaces/acme/notas.md": "- nota\n" });
  for (const caminho of ["MEMORY.md", "Spaces/acme/MEMORY.md", "Projects/x/MEMORY.md"]) {
    const p = await propor(r, { pessoa: "ana", caminho, texto: "paga em 15 dias", agora: T0 });
    assert.equal(p.linha, "- 2026-10-09: paga em 15 dias (via @ana) (conf. 2026-10-09)", caminho);
  }
  const n = await propor(r, { pessoa: "bia", caminho: "Spaces/acme/notas.md", texto: "outra nota", agora: T0 });
  assert.equal(n.linha, "- 2026-10-09: outra nota (via @bia)");
});

test("similar fact found even with (conf. ...) on existing line", async () => {
  const r = raiz({ "MEMORY.md": "# M\n\n- 2026-10-01: o escritório fecha às 18h (conf. 2026-10-01)\n" });
  const p = await propor(r, { pessoa: "ana", caminho: "MEMORY.md", texto: "o escritório fecha às 17h", agora: T0 });
  assert.equal(p.existentes.length, 1);
});

test("proporConfirmacoes opens 'ainda vale?' only for expired fact and does not repeat", async () => {
  const r = raiz();
  const novas = await proporConfirmacoes(r, { agora: T1, blame: semBlame });
  assert.equal(novas.length, 1);
  assert.equal(novas[0].tipo, "confirmacao");
  assert.equal(novas[0].linha, "- 2026-01-01: velho (conf. 2026-07-01)");
  assert.deepEqual(await proporConfirmacoes(r, { agora: T1, blame: semBlame }), []);
  assert.match(rascunho(novas[0], r), /ainda vale/);
});

test("harvest lists 'ainda vale?' numbered among proposals", async () => {
  const r = raiz();
  await proporConfirmacoes(r, { agora: T1, blame: semBlame });
  const c = await colherTudo(r, { agora: T1, pendentes: () => pendentes(r), lint: () => ({ categorias: [] }) });
  assert.match(formatar(c), /1\. Ainda vale\? \(MEMORY\.md\) 2026-01-01: velho/);
});

test("approving confirmation renews (conf. ...) and leaves rest of file", async () => {
  const r = raiz();
  const [c] = await proporConfirmacoes(r, { agora: T1, blame: semBlame });
  const res = await aprovar(r, c.id, { por: "dono", agora: T1 });
  assert.deepEqual(res.mexidos, ["MEMORY.md"]);
  assert.equal(readFileSync(join(r, "MEMORY.md"), "utf8"), "# M\n\n- 2026-01-01: velho (conf. 2026-10-19)\n- 2026-01-02: fresco (conf. 2026-10-01)\n");
  assert.deepEqual(await proporConfirmacoes(r, { agora: T1, blame: semBlame }), []);
});

test("approving confirmation of changed line fails and stays pending", async () => {
  const r = raiz();
  const [c] = await proporConfirmacoes(r, { agora: T1, blame: semBlame });
  writeFileSync(join(r, "MEMORY.md"), MEM.replace("velho", "trocado"));
  await assert.rejects(aprovar(r, c.id, { por: "dono", agora: T1 }), /mudou/);
  assert.equal((await pendentes(r)).length, 1);
});

test("refusing confirmation opens line removal proposal, deleting nothing", async () => {
  const r = raiz();
  const [c] = await proporConfirmacoes(r, { agora: T1, blame: semBlame });
  await recusar(r, c.id, { por: "dono", agora: T1 });
  const abertas = await pendentes(r);
  assert.equal(abertas.length, 1);
  assert.equal(abertas[0].tipo, "edicao");
  assert.equal(abertas[0].conteudo, "# M\n\n- 2026-01-02: fresco (conf. 2026-10-01)\n");
  assert.equal(readFileSync(join(r, "MEMORY.md"), "utf8"), MEM);
  await aprovar(r, abertas[0].id, { por: "dono", agora: T1 });
  assert.equal(readFileSync(join(r, "MEMORY.md"), "utf8"), "# M\n\n- 2026-01-02: fresco (conf. 2026-10-01)\n");
});
