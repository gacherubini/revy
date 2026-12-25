import { idiomaDeTeste } from "../testes/idioma-de-teste.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { colher, colherTudo, formatar, resolver } from "./colheita.mjs";
import { registrarErro } from "../comum/erros.mjs";
import { arquivoColheitaEstado, arquivoPessoas, arquivoErros } from "../comum/caminhos.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "colheita.mjs");
const pasta = () => mkdtempSync(join(tmpdir(), "colheita-"));
const T = Date.parse("2026-10-12T15:00:00Z");
const dias = (n) => T - n * 24 * 60 * 60 * 1000;
const semLint = () => ({ categorias: [] });
const erro = (r, extra = {}) => registrarErro(r, { pessoa: "ana", origem: "tool", tipo: "brain__ler", frase: "SEGREDO-DA-FRASE", agora: T, ...extra });
const colherSem = (r, agora = T) => colher(r, { agora, lint: semLint });

test("groups by origin and type, only from 2 occurrences", () => {
  const r = pasta();
  erro(r, { agora: dias(3) });
  erro(r, { pessoa: "bia", agora: dias(1) });
  erro(r, { pessoa: "bia", agora: dias(1) + 1 });
  erro(r, { tipo: "propor" });
  const { candidatos } = colherSem(r);
  assert.equal(candidatos.length, 1);
  assert.deepEqual(candidatos[0], { chave: "erro:tool:brain__ler", fonte: "erro", origem: "tool", tipo: "brain__ler", vezes: 3, pessoas: 2, primeiro: "2026-10-09", ultimo: "2026-10-11" });
});

test("7-day window crosses two months and leaves older out", () => {
  const r = pasta();
  const agora = Date.parse("2026-11-03T15:00:00Z");
  erro(r, { agora: Date.parse("2026-10-30T12:00:00Z") });
  erro(r, { agora: Date.parse("2026-11-02T12:00:00Z") });
  erro(r, { tipo: "velho", agora: Date.parse("2026-10-20T12:00:00Z") });
  erro(r, { tipo: "velho", agora: Date.parse("2026-10-21T12:00:00Z") });
  const { candidatos } = colherSem(r, agora);
  assert.deepEqual(candidatos.map((c) => [c.chave, c.vezes, c.primeiro, c.ultimo]), [["erro:tool:brain__ler", 2, "2026-10-30", "2026-11-02"]]);
});

test("sentence never shows in output", () => {
  const r = pasta();
  erro(r); erro(r);
  const saida = JSON.stringify(colherSem(r)) + formatar(colherSem(r));
  assert.ok(!saida.includes("SEGREDO-DA-FRASE"));
  assert.match(formatar(colherSem(r)), /^1\. Erro repetido: tool\/brain__ler, 2 vezes, 1 pessoa, 2026-10-12$/m);
});

test("week without candidates gives one line", () => {
  assert.equal(formatar(colherSem(pasta())), "Colheita: nada novo esta semana.");
});

test("skills gate failure enters harvest", () => {
  const r = pasta();
  mkdirSync(join(r, "estado/evals-resultados"), { recursive: true });
  writeFileSync(join(r, "estado/evals-resultados/skills-2026-10-21.json"), JSON.stringify({
    skills: [{ nome: "fonte", estado: "falhou", itens: [{ caso: "fato da pasta", estado: "falhou" }] }],
  }));
  const c = colherSem(r);
  assert.equal(c.candidatos[0].fonte, "skill");
  assert.match(formatar(c), /Skill fonte: caso\(s\) fato da pasta falharam \(estado\/evals-resultados\/skills-2026-10-21\.json\)/);
});

test("resolver hides group and new occurrence after date brings it back", () => {
  const r = pasta();
  erro(r, { agora: dias(2) }); erro(r, { agora: dias(2) + 1 });
  resolver(r, "erro:tool:brain__ler", { agora: dias(1) });
  assert.deepEqual(colherSem(r).candidatos, []);
  assert.ok(existsSync(arquivoColheitaEstado(r)));
  erro(r, { agora: T - 2000 });
  assert.deepEqual(colherSem(r).candidatos, [], "uma só ocorrência nova não basta");
  erro(r, { agora: T - 1000 });
  const { candidatos } = colherSem(r);
  assert.equal(candidatos.length, 1);
  assert.equal(candidatos[0].vezes, 2);
});

test("resolver refuses a lint finding", () => {
  assert.throws(() => resolver(pasta(), "lint:a.md:x"), /lint/);
});

test("lint error findings enter, info no, and list limited", () => {
  const r = pasta();
  const lint = () => ({ categorias: [
    { id: "info", nivel: "info", achados: [{ arquivo: "i.md", linha: null, mensagem: "só info" }] },
    { id: "caminho", nivel: "erro", achados: Array.from({ length: 8 }, (_, i) => ({ arquivo: `f${i}.md`, linha: i + 1, mensagem: `quebrado ${i}` })) },
  ] });
  const res = colher(r, { agora: T, lint });
  assert.equal(res.candidatos.length, 5);
  assert.equal(res.omitidosLint, 3);
  assert.equal(res.candidatos[0].chave, "lint:f0.md:caminho");
  const texto = formatar(res);
  assert.match(texto, /^1\. Lint: f0\.md:1: quebrado 0$/m);
  assert.match(texto, /mais 3 achados do lint ficaram de fora/);
  assert.ok(!texto.includes("só info"));
});

test("broken state and invalid log line do not take down harvest", () => {
  const r = pasta();
  erro(r); erro(r);
  appendFileSync(arquivoErros(r, "2026-10"), "{cortada\n");
  writeFileSync(arquivoColheitaEstado(r), "{nao é json");
  assert.equal(colherSem(r).candidatos.length, 1);
  writeFileSync(arquivoColheitaEstado(r), JSON.stringify({ resolvidos: [1, 2] }));
  assert.equal(colherSem(r).candidatos.length, 1);
  resolver(r, "erro:tool:brain__ler", { agora: T });
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(arquivoColheitaEstado(r), "utf8")).resolvidos), ["erro:tool:brain__ler"]);
});

test("CLI: invalid input prints usage and exits with error", () => {
  const r = pasta();
  mkdirSync(dirname(arquivoPessoas(r)), { recursive: true });
  for (const args of [["resolver"], ["resolver", "1"], ["lixo"], ["resolver", "lint:x:y"]]) {
    const p = spawnSync(process.execPath, [SCRIPT, ...args, "--raiz", r], { encoding: "utf8" });
    assert.notEqual(p.status, 0, args.join(" "));
    assert.ok(p.stderr.length > 0);
  }
});

test("routine proposal in harvest carries its name; without it line came empty and drawer showed it raw", async () => {
  const c = await colherTudo(pasta(), { agora: Date.now(), pendentes: async () => [{ id: "p1", tipo: "cron", pessoa: "ana", nome: "Resumo da manhã", horario: "0 8 * * *", pedido: "Resumir" }], lint: () => ({ categorias: [] }) });
  assert.match(formatar(c), /^1\. Proposta de @ana \(rotina\): Resumo da manhã$/m);
});

test("with owner in English, week list comes in English and what person wrote stays", (t) => {
  idiomaDeTeste(t, { perfis: { rui: "en" } });
  const candidatos = [
    { fonte: "proposta", tipo: "confirmacao", alvo: "MEMORY.md", linha: "- Prefere café" }, { fonte: "proposta", tipo: "cron", pessoa: "ana", alvo: "Horta" }, { fonte: "rotina-evento", pessoa: "ana", alvo: "Horta" },
    { fonte: "sinal", tipo: "falha", vezes: 2 }, { fonte: "skill", nome: "x", casos: ["a"], arquivo: "f" }, { fonte: "erro", origem: "tool", tipo: "ler", vezes: 3, pessoas: 1, primeiro: "2026-12-01", ultimo: "2026-12-02" },
  ];
  assert.equal(formatar({ candidatos, omitidosLint: 2 }), `This week's list:
1. Still true? (MEMORY.md) Prefere café
2. Proposal from @ana (routine): Horta
3. Event routine from @ana waiting in the panel: Horta
4. This week: 2 failures logged
5. Skill x: case(s) a failed (f)
6. Repeated error: tool/ler, 3 times, 1 person, 2026-12-01 to 2026-12-02
(2 more lint findings were left out)`);
  assert.equal(formatar({ candidatos: [] }), "Weekly list: nothing new this week.");
});
