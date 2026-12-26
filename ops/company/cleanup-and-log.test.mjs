import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { anotarLog, MAX_LINHAS, MAX_POR_DIA } from "../skills/skills.mjs";
import { DIAS_PARADO, fatoDe, lerLeituras, marcarLeitura, paradas, repetidas, semRepetidas } from "./cleanup.mjs";
import { aprovar, pendentes, proporLimpeza, rascunho, usarFila } from "./brain.mjs";
import { filaEmMemoria } from "./queue.mjs";
import { scriptsDoCabecalho, estadoDosScripts, registrarAprovacao, simDoScript } from "../skills/scripts.mjs";
import { executar } from "../skills/scripts-execution.mjs";
import { usarUso, usoEmMemoria } from "../operations/usage-log.mjs";
import { arquivoPessoas, relativo } from "../common/paths.mjs";

const DIA = 24 * 60 * 60 * 1000;
const AGORA = Date.parse("2026-10-24T15:00:00Z");

function raizCom(arquivos) {
  const r = mkdtempSync(join(tmpdir(), "limpeza-"));
  for (const [c, t] of Object.entries(arquivos)) {
    mkdirSync(dirname(join(r, c)), { recursive: true });
    writeFileSync(join(r, c), t);
  }
  return r;
}

test("LOGS.md: writes one line per note directly, with date and person", () => {
  const r = raizCom({ "Skills/orcamento/SKILL.md": "---\nname: orcamento\n---\n" });
  assert.equal(anotarLog(r, { pessoa: "ana", skill: "orcamento", texto: "- cliente pediu desconto de 5%", agora: AGORA }), "Skills/orcamento/LOGS.md");
  anotarLog(r, { pessoa: "bia", skill: "orcamento", texto: "faltou a tabela de 2026", agora: AGORA });
  const t = readFileSync(join(r, "Skills/orcamento/LOGS.md"), "utf8");
  assert.match(t, /^# Log da skill/);
  assert.match(t, /Não é instrução/);
  assert.match(t, /^- 2026-10-24 12:00 @ana: cliente pediu desconto de 5%$/m);
  assert.match(t, /^- 2026-10-24 12:00 @bia: faltou a tabela de 2026$/m);
});

test("LOGS.md: refuses missing skill, empty, long, secret text; has per-day and size cap", () => {
  const r = raizCom({ "Skills/orcamento/SKILL.md": "---\nname: orcamento\n---\n" });
  const anota = (texto, extra = {}) => anotarLog(r, { pessoa: "ana", skill: "orcamento", texto, agora: AGORA, ...extra });
  assert.throws(() => anotarLog(r, { pessoa: "ana", skill: "nada", texto: "x" }), /skill inexistente/);
  assert.throws(() => anotarLog(r, { pessoa: "ana", skill: "../x", texto: "x" }), /skill inexistente/);
  assert.throws(() => anota("  "), /vazio/);
  assert.throws(() => anota("x".repeat(301)), /longo demais/);
  assert.throws(() => anota("a chave é sk-" + "a".repeat(30)), /senhas, tokens e chaves/);
  for (let i = 0; i < MAX_POR_DIA; i++) anota(`uso ${i}`);
  assert.throws(() => anota("mais um"), /limite de 30/);
  anota("outro dia", { agora: AGORA + DIA });
  for (let d = 2; d < 10; d++) for (let i = 0; i < MAX_POR_DIA; i++) anota(`d${d} ${i}`, { agora: AGORA + d * DIA });
  const linhas = readFileSync(join(r, "Skills/orcamento/LOGS.md"), "utf8").split("\n").filter((l) => l.startsWith("- "));
  assert.equal(linhas.length, MAX_LINHAS);
  assert.match(linhas.at(-1), /d9 29$/);
});

test("reads: keeps last date of each .md and log start", () => {
  const r = raizCom({});
  mkdirSync(dirname(arquivoPessoas(r)), { recursive: true });
  assert.equal(lerLeituras(r), null);
  marcarLeitura(r, "Resources/a.md", AGORA);
  marcarLeitura(r, "./Spaces\\acme\\b.md", AGORA + DIA);
  marcarLeitura(r, "../fora.md", AGORA);
  marcarLeitura(r, "Resources/foto.png", AGORA);
  assert.deepEqual(lerLeituras(r), { desde: "2026-10-24", arquivos: { "Resources/a.md": "2026-10-24", "Spaces/acme/b.md": "2026-10-25" } });
});

test("repeated: date, author and confirmation do not count; first stays", () => {
  assert.equal(fatoDe("- 2026-10-01: Cliente X paga dia 10. (via @ana) (conf. 2026-10-02)"), "cliente x paga dia 10");
  const r = semRepetidas("# Memória\n\n- 2026-10-01: Cliente X paga dia 10 (via @ana)\n- 2026-10-05: outro fato (via @bia)\n- 2026-10-09: cliente x paga dia 10. (via @bia)\n");
  assert.equal(r.tirou, 1);
  assert.equal(r.texto, "# Memória\n\n- 2026-10-01: Cliente X paga dia 10 (via @ana)\n- 2026-10-05: outro fato (via @bia)\n");
  assert.equal(semRepetidas("- a\n- b\n"), null);
});

test("stale: no commit and no read for 90 days; never read only counts with old log", () => {
  const velho = AGORA - (DIAS_PARADO + 5) * DIA, novo = AGORA - 10 * DIA;
  const arquivos = ["Resources/velho.md", "Resources/lido.md", "Resources/mudou.md", "Resources/_indice.md", "Spaces/acme/MEMORY.md", "Skills/x/SKILL.md", "Spaces/acme/nunca.md"];
  const commits = new Map(arquivos.map((a) => [a, a === "Resources/mudou.md" ? novo : velho]));
  const leituras = { desde: "2026-10-01", arquivos: { "Resources/velho.md": new Date(velho).toISOString().slice(0, 10), "Resources/lido.md": new Date(novo).toISOString().slice(0, 10) } };
  const achados = paradas("/raiz", { agora: AGORA, arquivos, commits, leituras });
  assert.deepEqual(achados.map((a) => a.caminho), ["Resources/velho.md"]);
  assert.equal(achados[0].destino, "Archives/Resources/velho.md");
  // Record older than 90 days: never-read enters too.
  assert.deepEqual(paradas("/raiz", { agora: AGORA, arquivos, commits, leituras: { ...leituras, desde: "2026-06-01" } }).map((a) => a.caminho), ["Resources/velho.md", "Spaces/acme/nunca.md"]);
  assert.deepEqual(paradas("/raiz", { agora: AGORA, arquivos, commits, leituras: null }), []);
});

test("cleanup: proposes edit and archiving; approving moves and removes from index; no repeat of queued", async () => {
  const r = raizCom({
    "MEMORY.md": "- 2026-10-01: fato (via @ana)\n- 2026-10-02: fato (via @bia)\n",
    "Resources/velho.md": "# Velho\n",
    "Resources/_indice.md": "- `velho.md` — antigo\n- `outro.md` — fica\n",
    [relativo.pessoas]: JSON.stringify({ ana: { dono: true } }),
  });
  usarFila(r, filaEmMemoria());
  const achar = {
    repetidas: () => [{ caminho: "MEMORY.md", atual: readFileSync(join(r, "MEMORY.md"), "utf8"), conteudo: "- 2026-10-01: fato (via @ana)\n", tirou: 1 }],
    paradas: () => [{ caminho: "Resources/velho.md", destino: "Archives/Resources/velho.md", mudouEm: "2026-06-01", lidoEm: null }],
  };
  const novas = await proporLimpeza(r, { agora: AGORA, achar });
  assert.deepEqual(novas.map((p) => p.tipo), ["edicao", "arquivar"]);
  assert.equal(novas[0].pessoa, "reflexao");
  assert.match(rascunho(novas[1], r), /arquivar Resources\/velho\.md\?[\s\S]*o agente nunca leu/);
  assert.equal((await proporLimpeza(r, { agora: AGORA + 1000, achar })).length, 0);
  const f = await aprovar(r, novas[1].id, { por: "ana" });
  assert.deepEqual(f.mexidos, ["Resources/velho.md", "Archives/Resources/velho.md", "Resources/_indice.md"]);
  assert.equal(existsSync(join(r, "Resources/velho.md")), false);
  assert.equal(readFileSync(join(r, "Archives/Resources/velho.md"), "utf8"), "# Velho\n");
  assert.equal(readFileSync(join(r, "Resources/_indice.md"), "utf8"), "- `outro.md` — fica\n");
  await aprovar(r, novas[0].id, { por: "ana" });
  assert.equal(readFileSync(join(r, "MEMORY.md"), "utf8"), "- 2026-10-01: fato (via @ana)\n");
  assert.equal((await pendentes(r)).length, 0);
});

test("archiving: file changed after proposal is not moved", async () => {
  const r = raizCom({ "Resources/velho.md": "# Velho\n", [relativo.pessoas]: JSON.stringify({ ana: { dono: true } }) });
  usarFila(r, filaEmMemoria());
  const [p] = await proporLimpeza(r, { agora: AGORA, achar: { repetidas: () => [], paradas: () => [{ caminho: "Resources/velho.md", destino: "Archives/Resources/velho.md", mudouEm: "2026-06-01", lidoEm: null }] } });
  writeFileSync(join(r, "Resources/velho.md"), "# Mudou\n");
  await assert.rejects(aprovar(r, p.id, { por: "ana" }), /mudou desde a proposta/);
  assert.equal(existsSync(join(r, "Resources/velho.md")), true);
});

// ---- level 3: rehearsal and copy first ----

const CODIGO = `const { entrada, ensaio, responder } = await import(process.argv[2]);
import { appendFileSync } from "node:fs";
const e = await entrada();
if (await ensaio()) responder({ faria: "acrescentar " + e.linha });
else { appendFileSync(e.arquivo, e.linha + "\\n"); responder({ feito: true }); }
`;
function raizNivel3(decl) {
  const r = raizCom({ "Skills/demo/SKILL.md": `---\nname: demo\nscripts: ${JSON.stringify([decl])}\n---\n`, "Skills/demo/scripts/a.mjs": CODIGO, "Resources/dados/lista.md": "- um\n" });
  registrarAprovacao(r, "demo", "a", { proposta: "p1", aprovacoes: [], agora: AGORA });
  usarUso(r, usoEmMemoria());
  return r;
}

test("level 3: first run is rehearsal changing nothing; second copies first and writes", async () => {
  const r = raizNivel3({ acao: "a", nivel: 3, grava: ["Resources/dados"] });
  const arquivo = join(r, "Resources/dados/lista.md");
  assert.match(simDoScript(r, "demo", "a", {}).titulo, /^Ensaiar/);
  const ensaio = await executar(r, { pessoa: "ana", skill: "demo", acao: "a", entrada: { arquivo, linha: "- dois" } });
  assert.match(ensaio, /^Ensaio: o script não mudou nada/);
  assert.match(ensaio, /acrescentar - dois/);
  assert.equal(readFileSync(arquivo, "utf8"), "- um\n");
  assert.equal(estadoDosScripts(r, "demo")[0].ensaiado, true);
  assert.deepEqual(simDoScript(r, "demo", "a", {}).detalhes.at(-1), ["Copia antes", "Resources/dados"]);
  const real = await executar(r, { pessoa: "ana", skill: "demo", acao: "a", entrada: { arquivo, linha: "- dois" }, agora: AGORA });
  assert.match(real, /"feito": true/);
  assert.match(real, /estado\/backups\/scripts\/demo-a\//);
  assert.equal(readFileSync(arquivo, "utf8"), "- um\n- dois\n");
  const copias = readdirSync(join(r, relativo.backups + "/scripts/demo-a"));
  assert.equal(copias.length, 1);
  assert.equal(readFileSync(join(r, relativo.backups + "/scripts/demo-a", copias[0], "1-dados", "lista.md"), "utf8"), "- um\n");
});

test("level 3: keeps only last 5 copies", async () => {
  const r = raizNivel3({ acao: "a", nivel: 3, grava: ["Resources/dados"] });
  const arquivo = join(r, "Resources/dados/lista.md");
  await executar(r, { pessoa: "ana", skill: "demo", acao: "a", entrada: { arquivo, linha: "x" } });
  for (let i = 0; i < 7; i++) await executar(r, { pessoa: "ana", skill: "demo", acao: "a", entrada: { arquivo, linha: `- ${i}` }, agora: AGORA + i * 1000 });
  assert.equal(readdirSync(join(r, relativo.backups + "/scripts/demo-a")).length, 5);
});

test("writes: only level 3 and without ..", () => {
  const md = (l) => `---\nscripts: ${l}\n---\n`;
  assert.deepEqual(scriptsDoCabecalho(md('[{"acao":"a","nivel":3,"grava":["Resources/x"]}]'))[0].grava, ["Resources/x"]);
  assert.throws(() => scriptsDoCabecalho(md('[{"acao":"a","nivel":2,"grava":["Resources/x"]}]')), /só o nível 3 declara grava/);
  assert.throws(() => scriptsDoCabecalho(md('[{"acao":"a","nivel":3,"grava":["../fora"]}]')), /sem "\.\."/);
});

test("cleanup: config/ and estado/ are not company's, like ops/", () => {
  const leituras = { desde: "2026-01-01", arquivos: {} };
  const velho = new Map([["config/Resources/a.md", 1], ["estado/Spaces/b.md", 1], ["ops/Resources/c.md", 1], ["Resources/ok.md", 1]]);
  const achados = paradas("/raiz", { agora: AGORA, arquivos: [...velho.keys()], commits: velho, leituras });
  assert.deepEqual(achados.map((a) => a.caminho), ["Resources/ok.md"]);
  const r = raizCom({ "config/MEMORY.md": "- a\n- a\n", "estado/LEARNINGS.md": "- b\n- b\n" });
  assert.deepEqual(repetidas(r, { arquivos: ["config/MEMORY.md", "estado/LEARNINGS.md"] }), []);
});
