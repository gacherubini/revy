import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { contarDoDia, lerErros, registrarErro, resumir } from "./erros.mjs";
import { arquivoPessoas, arquivoErros } from "./caminhos.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "erros.mjs");
const pasta = () => mkdtempSync(join(tmpdir(), "erros-"));
const linhas = (r, mes) => readFileSync(join(r, `estado/erros-${mes}.log`), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const T = Date.parse("2026-10-12T15:00:00Z");
const base = (extra = {}) => ({ pessoa: "ana", origem: "tool", tipo: "ler", frase: "fora do alcance", agora: T, ...extra });

test("writes line with right fields in São Paulo month file", () => {
  const r = pasta();
  // 01/11 02:00 UTC is still 31/10 in São Paulo.
  const agora = Date.parse("2026-11-01T02:00:00Z");
  assert.equal(registrarErro(r, base({ agora })), true);
  assert.equal(existsSync(arquivoErros(r, "2026-11")), false);
  assert.deepEqual(linhas(r, "2026-10"), [{ quando: "2026-11-01T02:00:00.000Z", pessoa: "ana", origem: "tool", tipo: "ler", frase: "fora do alcance" }]);
});

test("person can be null; invalid origin and person throw", () => {
  const r = pasta();
  assert.equal(registrarErro(r, base({ pessoa: null, origem: "timer" })), true);
  assert.equal(linhas(r, "2026-10")[0].pessoa, null);
  assert.throws(() => registrarErro(r, base({ origem: "gateway" })), /origem/);
  assert.throws(() => registrarErro(r, base({ origem: undefined })), /origem/);
  for (const p of ["Ana", "1a", "a b", "../x", ""]) assert.throws(() => registrarErro(r, base({ pessoa: p })), /pessoa/);
});

test("type is normalized: lowercase, only [a-z0-9_.-], 40 characters, empty becomes outro", () => {
  const r = pasta();
  registrarErro(r, base({ tipo: "Propor_Skill" }));
  registrarErro(r, base({ tipo: "a b/c" }));
  registrarErro(r, base({ tipo: "x".repeat(60) }));
  registrarErro(r, base({ tipo: "  " }));
  registrarErro(r, base({ tipo: undefined }));
  assert.deepEqual(linhas(r, "2026-10").map((l) => l.tipo), ["propor_skill", "a-b-c", "x".repeat(40), "outro", "outro"]);
});

test("sentence becomes one line, no control chars, no repeated space, up to 200 characters", () => {
  const r = pasta();
  registrarErro(r, base({ frase: "a\nb\r\nc  \u001b[31md\u009be\u202ef  g" }));
  registrarErro(r, base({ frase: "y".repeat(300) }));
  const [a, b] = linhas(r, "2026-10");
  assert.equal(a.frase, "a b c [31mdef g");
  assert.equal(b.frase.length, 200);
  assert.doesNotMatch(readFileSync(arquivoErros(r, "2026-10"), "utf8"), /[\u001b\u009b\u202e]/);
});

test("sentence looking like secret is omitted", () => {
  const r = pasta();
  const token = "gh" + "p_" + "a1B2".repeat(9);
  registrarErro(r, base({ frase: `falhou com ${token}` }));
  const bruto = readFileSync(arquivoErros(r, "2026-10"), "utf8");
  assert.equal(linhas(r, "2026-10")[0].frase, "(omitida: parecia conter segredo)");
  assert.doesNotMatch(bruto, /a1B2/);
});

test("unico does not repeat same São Paulo day and repeats next day", () => {
  const r = pasta();
  assert.equal(registrarErro(r, base({ unico: true })), true);
  assert.equal(registrarErro(r, base({ unico: true, agora: T + 3600_000 })), false);
  assert.equal(registrarErro(r, base({ unico: true, frase: "outra" })), true);
  assert.equal(registrarErro(r, base({ unico: true, pessoa: null })), true);
  assert.equal(registrarErro(r, base({ unico: true, agora: T + 24 * 3600_000 })), true);
  assert.equal(registrarErro(r, base({ agora: T + 7200_000 })), true); // without unico, writes
  assert.equal(linhas(r, "2026-10").length, 5);
});

test("write failure returns false without throwing", () => {
  const r = pasta();
  writeFileSync(join(r, "estado"), "sou um arquivo");
  assert.equal(registrarErro(r, base()), false);
  assert.equal(registrarErro(r, base({ unico: true })), false);
});

test("lerErros filters, ignores broken line and missing file gives []", () => {
  const r = pasta();
  assert.deepEqual(lerErros(r, { mes: "2026-10" }), []);
  registrarErro(r, base());
  registrarErro(r, base({ pessoa: "bia", origem: "cron", tipo: "cron" }));
  mkdirSync(dirname(arquivoPessoas(r)), { recursive: true });
  writeFileSync(arquivoErros(r, "2026-10"), readFileSync(arquivoErros(r, "2026-10"), "utf8") + "{quebrada\n");
  assert.equal(lerErros(r, { mes: "2026-10" }).length, 2);
  assert.deepEqual(lerErros(r, { mes: "2026-10", pessoa: "bia" }).map((e) => e.origem), ["cron"]);
  assert.deepEqual(lerErros(r, { mes: "2026-10", origem: "tool" }).map((e) => e.pessoa), ["ana"]);
  assert.deepEqual(lerErros(r, { mes: "2026-09" }), []);
});

test("contarDoDia counts by person, origin and type on São Paulo day", () => {
  const r = pasta();
  for (let i = 0; i < 3; i++) registrarErro(r, base({ origem: "agente", tipo: "nao-atendido" }));
  registrarErro(r, base({ origem: "agente", tipo: "nao-atendido", pessoa: "bia" }));
  registrarErro(r, base({ origem: "agente", tipo: "nao-atendido", agora: T + 24 * 3600_000 }));
  assert.equal(contarDoDia(r, { pessoa: "ana", origem: "agente", tipo: "nao-atendido", agora: T }), 3);
});

test("resumir counts by origin, type and person and lists repeated", () => {
  const e = (extra) => ({ pessoa: "ana", origem: "tool", tipo: "ler", frase: "f1", ...extra });
  const res = resumir([e(), e(), e({ pessoa: null, origem: "timer", tipo: "sync", frase: "f2" }), e({ frase: "f3", pessoa: "bia" })]);
  assert.equal(res.total, 4);
  assert.deepEqual(res.porOrigem, { tool: 3, timer: 1 });
  assert.deepEqual(res.porTipo, { ler: 3, sync: 1 });
  assert.deepEqual(res.porPessoa, { ana: 2, bia: 1, "(ninguém)": 1 });
  assert.deepEqual(res.repetidos, [{ frase: "f1", vezes: 2 }]);
  assert.equal(resumir([]).total, 0);
});

test("CLI: list with filters and summary", () => {
  const r = pasta();
  registrarErro(r, base({ agora: Date.now() }));
  registrarErro(r, base({ agora: Date.now(), pessoa: "bia", origem: "cron", tipo: "cron", frase: "c1: falhou" }));
  const rodar = (...a) => spawnSync("node", [SCRIPT, ...a, "--raiz", r], { encoding: "utf8" });
  const todos = rodar("listar");
  assert.equal(todos.status, 0, todos.stderr);
  assert.equal(todos.stdout.trim().split("\n").length, 2);
  const so = rodar("listar", "--pessoa", "bia", "--origem", "cron");
  assert.match(so.stdout, /bia\s+cron\s+cron\s+c1: falhou/);
  assert.equal(so.stdout.trim().split("\n").length, 1);
  assert.equal(JSON.parse(rodar("resumo").stdout).total, 2);
  assert.equal(rodar("listar", "--mes", "2020-01").stdout, "");
  assert.equal(rodar("nada").status, 1);
});

 test("lines with invalid fields or date do not erase valid count", () => {
  const r = pasta();
  for (let i = 0; i < 20; i++) registrarErro(r, base({ origem: "agente", tipo: "nao-atendido" }));
  const arquivo = arquivoErros(r, "2026-10");
  const invalidos = [{ ...base(), quando: "inválida", origem: "agente", tipo: "nao-atendido" }, null, [], { quando: new Date(T).toISOString(), pessoa: "ana", origem: "agente", tipo: "nao-atendido", frase: 42 }];
  writeFileSync(arquivo, readFileSync(arquivo, "utf8") + invalidos.map(JSON.stringify).join("\n") + "\n");
  assert.equal(contarDoDia(r, { pessoa: "ana", origem: "agente", tipo: "nao-atendido", agora: T }), 20);
  assert.equal(lerErros(r, { mes: "2026-10" }).length, 20);
 });
 test("real read failure does not become zero count", () => {
  const r = pasta();
  mkdirSync(arquivoErros(r, "2026-10"), { recursive: true });
  assert.throws(() => contarDoDia(r, { pessoa: "ana", origem: "agente", tipo: "nao-atendido", agora: T }));
 });
 test("resumir counts inherited keys as data", () => {
  const res = resumir([{ origem: "tool", tipo: "constructor", pessoa: "constructor", frase: "__proto__" }, { origem: "tool", tipo: "constructor", pessoa: "constructor", frase: "__proto__" }]);
  assert.equal(res.porTipo.constructor, 2);
  assert.equal(res.porPessoa.constructor, 2);
  assert.deepEqual(res.repetidos, [{ frase: "__proto__", vezes: 2 }]);
 });
