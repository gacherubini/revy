import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { agirFato, comConf, ehMemoria, fatosComConfirmacao, fatosDoArquivo, gravarFato, removerLinha, renovarLinha, vencidos } from "./memoria.mjs";

const T = Date.parse("2026-10-19T15:00:00Z");
function raiz(arquivos) {
  const r = mkdtempSync(join(tmpdir(), "memoria-"));
  for (const [c, t] of Object.entries(arquivos)) { mkdirSync(dirname(join(r, c)), { recursive: true }); writeFileSync(join(r, c), t); }
  return r;
}

test("ehMemoria: company, client and project; nothing else", () => {
  for (const ok of ["MEMORY.md", "Spaces/acme/MEMORY.md", "Projects/obra-x/MEMORY.md"]) assert.ok(ehMemoria(ok), ok);
  for (const no of ["privado/ana/MEMORY.md", "Skills/lint/MEMORY.md", "Spaces/MEMORY.md", "README.md", "Spaces/a/b/MEMORY.md"]) assert.ok(!ehMemoria(no), no);
});

test("comConf appends at end and swaps date if present", () => {
  assert.equal(comConf("- 2026-10-01: fato (via @ana)", "2026-10-19"), "- 2026-10-01: fato (via @ana) (conf. 2026-10-19)");
  assert.equal(comConf("- 2026-10-01: fato (conf. 2026-08-01)", "2026-10-19"), "- 2026-10-01: fato (conf. 2026-10-19)");
});

test("line date stays in front: dated-fact lint stays satisfied", () => {
  assert.match(comConf("- 2026-10-01: fato", "2026-10-19"), /^- \d{4}-\d{2}-\d{2}: \S/);
});

test("fact with conf. uses its date; without, uses blame; without git falls to line date", () => {
  const r = raiz({ "MEMORY.md": "# M\n\n- 2026-01-01: velho (conf. 2026-10-01)\n- 2026-02-02: sem conf\n- 2026-03-03: sem git\n" });
  const comGit = fatosComConfirmacao(r, { blame: () => [null, null, null, "2026-09-09", null] });
  assert.deepEqual(comGit.map((f) => [f.linha, f.confirmadoEm]), [[3, "2026-10-01"], [4, "2026-09-09"], [5, "2026-03-03"]]);
  const semGit = fatosComConfirmacao(r, { blame: () => null });
  assert.deepEqual(semGit.map((f) => f.confirmadoEm), ["2026-10-01", "2026-02-02", "2026-03-03"]);
});

test("expired: over 60 days, Spaces and Projects included", () => {
  const r = raiz({
    "MEMORY.md": "- 2026-01-01: antigo (conf. 2026-08-01)\n- 2026-01-01: fresco (conf. 2026-09-01)\n",
    "Spaces/acme/MEMORY.md": "- 2026-05-05: cliente antigo\n",
    "Projects/x/MEMORY.md": "- 2026-10-10: novo\n",
  });
  const v = vencidos(r, T, { blame: () => [] });
  assert.deepEqual(v.map((f) => [f.rel, f.texto.slice(0, 20)]), [["MEMORY.md", "- 2026-01-01: antigo"], ["Spaces/acme/MEMORY.md", "- 2026-05-05: client"]]);
  assert.equal(vencidos(r, T, { blame: () => [], prazoDias: 1000 }).length, 0);
});

test("renovarLinha and removerLinha touch only asked line; changed line returns null", () => {
  const c = "# M\n- 2026-01-01: a\n- 2026-01-02: b\n";
  assert.equal(renovarLinha(c, "- 2026-01-01: a", "2026-10-19"), "# M\n- 2026-01-01: a (conf. 2026-10-19)\n- 2026-01-02: b\n");
  assert.equal(removerLinha(c, "- 2026-01-02: b"), "# M\n- 2026-01-01: a\n");
  assert.equal(renovarLinha(c, "- 2026-01-09: z", "2026-10-19"), null);
  assert.equal(removerLinha(c, "- 2026-01-09: z"), null);
});

// Typed fact (piece 5): write, act and coexistence with "still valid?".
const hoje = "2026-10-29";
const C = "Projects/x/MEMORY.md";
const base = { ate: null, fonte: null, conferido: true, substituido: null, resolvido: null, autor: null, conf: null };

test("fatosDoArquivo: missing file returns []", () => {
  assert.deepEqual(fatosDoArquivo(raiz({}), C), []);
});

test("gravar creates file; new responsavel marks previous superseded", () => {
  const r = raiz({});
  mkdirSync(join(r, "Projects/x"), { recursive: true });
  const a = gravarFato(r, C, { ...base, tipo: "responsável", texto: "Ana" }, { hoje });
  assert.deepEqual(a.mexidos, [C]);
  assert.equal(a.linha, "- 2026-10-29 [responsável]: Ana");
  gravarFato(r, C, { ...base, tipo: "responsável", texto: "Bia" }, { hoje });
  gravarFato(r, C, { ...base, tipo: "decisão", texto: "usar gesso" }, { hoje });
  assert.equal(readFileSync(join(r, C), "utf8"), "- 2026-10-29 [responsável · substituído 2026-10-29]: Ana\n- 2026-10-29 [responsável]: Bia\n- 2026-10-29 [decisão]: usar gesso\n");
  assert.equal(fatosDoArquivo(r, C).length, 3);
});

test("agirFato: check, resolve, postpone and delete", () => {
  const r = raiz({});
  const l1 = "- 2026-10-01 [prazo · até 2026-10-20 · não conferido]: entregar";
  writeFileSync(join(r, "x.md"), `${l1}\n- 2026-10-01: nota\n`);
  const f = (acao, linha) => agirFato(r, "x.md", { linha, acao }, { hoje });
  const arq = () => readFileSync(join(r, "x.md"), "utf8");
  f("conferir", l1);
  assert.match(arq(), /^- 2026-10-01 \[prazo · até 2026-10-20\]: entregar\n/);
  f("adiar", "- 2026-10-01 [prazo · até 2026-10-20]: entregar");
  assert.match(arq(), /até 2026-11-05/);
  f("resolver", "- 2026-10-01 [prazo · até 2026-11-05]: entregar");
  assert.match(arq(), /^- 2026-10-01 \[prazo · até 2026-11-05 · resolvido 2026-10-29\]: entregar\n/);
  f("apagar", "- 2026-10-01: nota");
  assert.equal(arq().includes("nota"), false);
});

test("agirFato with missing line throws 409; unknown action throws 400", () => {
  const r = raiz({});
  writeFileSync(join(r, "x.md"), "- 2026-10-01: a\n");
  assert.throws(() => agirFato(r, "x.md", { linha: "- 2026-10-01: b", acao: "apagar" }, { hoje }), (e) => e.status === 409);
  assert.throws(() => agirFato(r, "x.md", { linha: "- 2026-10-01: a", acao: "voar" }, { hoje }), (e) => e.status === 400);
});

test("vencidos ignores typed fact and goes on with untyped line", () => {
  const r = raiz({ "Projects/alfa/MEMORY.md": "- 2026-01-01 [prazo · até 2026-02-01]: entregar (via coleta)\n- 2026-01-01: nota velha\n" });
  assert.deepEqual(vencidos(r, Date.parse("2026-12-04T12:00:00Z"), { blame: () => null }).map((f) => f.texto), ["- 2026-01-01: nota velha"]);
});

test("agirFato checking a note renews (conf.); on typed fact only removes não conferido", () => {
  const r = raiz({ "Projects/alfa/MEMORY.md": "- 2026-01-01: nota velha (via @ana)\n- 2026-01-02 [prazo · até 2026-02-01 · não conferido]: entregar (via coleta)\n" });
  agirFato(r, "Projects/alfa/MEMORY.md", { linha: "- 2026-01-01: nota velha (via @ana)", acao: "conferir" }, { hoje: "2026-12-04" });
  agirFato(r, "Projects/alfa/MEMORY.md", { linha: "- 2026-01-02 [prazo · até 2026-02-01 · não conferido]: entregar (via coleta)", acao: "conferir" }, { hoje: "2026-12-04" });
  assert.equal(readFileSync(join(r, "Projects/alfa/MEMORY.md"), "utf8"),
    "- 2026-01-01: nota velha (via @ana) (conf. 2026-12-04)\n- 2026-01-02 [prazo · até 2026-02-01]: entregar (via coleta)\n");
});
