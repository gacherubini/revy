// Check against the base: a test that already fails on main does not send the card back to Dev.
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { falhaDaLinha } from "./ferramentas.mjs";

const git = promisify(execFile);
const cache = new Map();
const TEMPO_ESGOTADO = "tempo esgotado";
// The check did not finish (the time cap, or the system killed it for memory): partial output proves nothing.
const naoTerminou = (r) => r?.assinatura === TEMPO_ESGOTADO || r?.semMemoria === true;
export const TETO_DA_BASE_MS = 10 * 60_000;
const TETO_DO_FETCH_MS = 60_000;
const ARQUIVO_DE_TESTE = /\.test\.[cm]?js$/;
// Per-test-file results kept at most: each one carries up to 8 kB of output.
const MAX_NO_CACHE = 300;

// The same test file seen from two folders (the card worktree and the base one): equal relative path, one ending in the
// other (absolute and relative) or, both absolute, equal folder and name.
const barras = (f) => String(f).replace(/\\/g, "/");
export function mesmoArquivo(a, b) {
  if (!a || !b) return true;
  const x = barras(a), y = barras(b);
  if (x === y || x.endsWith(`/${y}`) || y.endsWith(`/${x}`)) return true;
  const fim = (f) => f.split("/").slice(-2).join("/");
  return fim(x) === fim(y);
}

// Failures from `node --test` output: `{ arquivo, nome }`. TAP: `not ok N - name`, with the file of the top-level `# Subtest: <file>`
// when there is one; spec: `✖ name (12ms)`, with the file of the summary line `test at <file>:l:c`. No duplicates.
// pytest, go, cargo, vitest and jest: falhaDaLinha (ferramentas.mjs).
function falhasBrutas(saida) {
  const itens = [];
  let arquivo = null;
  for (const linha of String(saida ?? "").split(/\r?\n/)) {
    const sub = /^# Subtest: (\S+\.[cm]?js)\s*$/.exec(linha);
    if (sub) { arquivo = sub[1]; continue; }
    const em = /^test at (.+?):\d+:\d+\s*$/.exec(linha.trim());
    if (em) { arquivo = em[1]; continue; }
    const t = linha.trim();
    const m = /^not ok \d+ - (.+)$/.exec(t) ?? /^✖ (.+?)(?: \(\d+(?:\.\d+)?m?s\))?$/.exec(t);
    const nome = m?.[1]?.trim();
    if (nome && !/^failing tests:?$/.test(nome)) itens.push({ arquivo, nome });
    const outra = nome ? null : falhaDaLinha(t);
    if (outra?.nome) itens.push(outra);
  }
  const comArquivo = new Set(itens.filter((i) => i.arquivo).map((i) => i.nome));
  const vistos = new Set();
  return itens.filter((i) => {
    if (!i.arquivo && comArquivo.has(i.nome)) return false;
    const k = `${i.arquivo ?? ""}|${i.nome}`;
    return vistos.has(k) ? false : (vistos.add(k), true);
  });
}
// Without the whole-file line (TAP's `not ok 1 - a.test.mjs`) when there is a test failure inside it: it only repeats the
// inner ones. A file that fails with no test inside (did not load) stays.
export function falhasDaSaida(saida) {
  const itens = falhasBrutas(saida);
  return itens.filter((i) => !ARQUIVO_DE_TESTE.test(i.nome) || !itens.some((o) => o !== i && !ARQUIVO_DE_TESTE.test(o.nome) && o.arquivo && mesmoArquivo(o.arquivo, i.nome)));
}

export function testesQueFalharam(saida) {
  return [...new Set(falhasDaSaida(saida).map((i) => i.nome))];
}

const resumoDeFalhas = (saida) => {
  const m = /^(?:#|ℹ) fail (\d+)\s*$/m.exec(String(saida ?? ""));
  return m ? Number(m[1]) : null;
};

// The base failed and everything that failed in the card already failed in it, by test name (and file, when both sides say it). Only
// counts with test names: without them, a preparation failure, crash, incomplete output or "time out" is not excused (a base that
// hits the cap does not even get here: becomes null). `linhasDeFalha`: the failure lines of the whole output (`saida` keeps only the end).
export function falhaSoDaBase(card, base) {
  if (!base || base.ok !== false) return false;
  if (naoTerminou(card) || card?.fase === "preparo" || base.fase === "preparo") return false;
  const doTexto = (r) => r?.linhasDeFalha ?? r?.saida;
  const doCard = falhasDaSaida(doTexto(card));
  const daBase = falhasDaSaida(doTexto(base));
  if (!doCard.length || !daBase.length) return false;
  if (doCard.some((i) => ARQUIVO_DE_TESTE.test(i.nome)) || String(doTexto(card)).split(/\r?\n/).some((l) => falhaDaLinha(l)?.inteiro)) return false; // the whole file broke
  const n = resumoDeFalhas(doTexto(card));
  if (n != null && n > falhasBrutas(doTexto(card)).length) return false;
  return doCard.every((c) => daBase.some((b) => b.nome === c.nome && mesmoArquivo(b.arquivo, c.arquivo)));
}

// The command's test files in which the card had a failure, as the command writes them. Empty: the command is not `node --test`
// with files, or no failure says the file.
export function arquivosQueFalharam(saida, comando) {
  const doComando = String(comando ?? "").split(/\s+/).filter((p) => ARQUIVO_DE_TESTE.test(p));
  if (!/^node --test\b/.test(String(comando ?? "").trim()) || !doComando.length) return [];
  const falhas = falhasDaSaida(saida);
  return doComando.filter((a) => falhas.some((f) => (f.arquivo && mesmoArquivo(f.arquivo, a)) || (ARQUIVO_DE_TESTE.test(f.nome) && mesmoArquivo(f.nome, a))));
}

// A test that fails now and then: few tests fell (up to MAX_PARA_REPETIR), all with name and file. Returns the command that runs only
// them, or null when the failure is something else (a file that does not load, crash, many failures, incomplete output): that one is not repeated.
// The name goes into the filter with letters, numbers and spaces; the rest becomes `.`, which matches any character and tells the shell nothing.
export const MAX_PARA_REPETIR = 3;
export function comandoParaRepetir(r) {
  if (r?.ok !== false || r.fase === "preparo" || r.interrompida || naoTerminou(r)) return null;
  const texto = r.linhasDeFalha ?? r.saida, falhas = falhasDaSaida(texto);
  if (!falhas.length || falhas.length > MAX_PARA_REPETIR || falhas.some((f) => !f.arquivo || ARQUIVO_DE_TESTE.test(f.nome))) return null;
  const n = resumoDeFalhas(texto);
  if (n == null || n > falhasBrutas(texto).length) return null;
  const arquivos = arquivosQueFalharam(texto, r.comando);
  if (!falhas.every((f) => arquivos.some((a) => mesmoArquivo(f.arquivo, a)))) return null;
  const nomes = [...new Set(falhas.map((f) => f.nome))];
  const filtro = nomes.map((nome) => `^${nome.replace(/[^\p{L}\p{N} ]/gu, ".")}$`).join("|");
  return { comando: `node --test --test-name-pattern="${filtro}" ${arquivos.join(" ")}`, nomes };
}
// Passed on the retry: green and with each test that had fallen in the output, as passed. A filter that finds no test also
// exits green (node counts the file), and that is not proof.
export function passouNaRepeticao(r, nomes) {
  if (r?.ok !== true || !nomes?.length) return false;
  const passaram = new Set();
  for (const linha of String(r.saida ?? "").split(/\r?\n/)) {
    const m = /^ok \d+ - (.+)$/.exec(linha.trim()) ?? /^✔ (.+?)(?: \(\d+(?:\.\d+)?m?s\))?$/.exec(linha.trim());
    if (m) passaram.add(m[1].trim());
  }
  return nomes.every((n) => passaram.has(n));
}

// Removes from the command the `*.test.mjs` that do not exist in the base (the card's new test). With no test file left, null:
// `node --test` without an argument would run the whole suite.
function comandoDaBase(comando, pasta) {
  const partes = String(comando).split(/(\s+)/);
  const tinha = partes.some((p) => ARQUIVO_DE_TESTE.test(p));
  const ficou = partes.filter((p) => !ARQUIVO_DE_TESTE.test(p) || existsSync(join(pasta, p)));
  if (tinha && !ficou.some((p) => ARQUIVO_DE_TESTE.test(p))) return null;
  return ficou.join("").replace(/\s+$/, "");
}

// The run is shared between cards: it takes its own signal (`sinal`), which only aborts when no card is waiting any more (esperar).
async function montarEMedir({ repoDir, sha, comando, preparo, rodar, sinal }) {
  let pasta = null;
  try {
    pasta = join(mkdtempSync(join(tmpdir(), "base-")), "wt");
    await git("git", ["worktree", "add", "--detach", pasta, sha], { cwd: repoDir });
    const da = comandoDaBase(comando, pasta);
    if (da == null || sinal?.aborted) return null;
    const r = await rodar({ cwd: pasta, preparo, checagem: da, tempoMs: TETO_DA_BASE_MS, sinal });
    if (sinal?.aborted) return null; // stopped: not a result, does not go into the cache
    if (naoTerminou(r)) return null; // no result, no excuse
    return { ok: r.ok, saida: r.saida, assinatura: r.assinatura, fase: r.fase, ...(r.linhasDeFalha && { linhasDeFalha: r.linhasDeFalha }) };
  } catch {
    return null;
  } finally {
    if (pasta) await tirarWorktree(repoDir, pasta);
  }
}

async function tirarWorktree(repoDir, pasta) {
  await git("git", ["worktree", "remove", "--force", pasta], { cwd: repoDir }).catch(() => {});
  try { rmSync(join(pasta, ".."), { recursive: true, force: true }); } catch { /* already gone */ }
}

// Each test file alone on the base, one after another, in a single worktree; preparation runs once. Returns, per file, the
// result, `{ ausente: true }` (the file does not exist in the base) or nothing (did not run: error, cap, preparation broke before it).
async function medirArquivos({ repoDir, sha, prefixo, arquivos, preparo, rodar, sinal }) {
  const medidos = new Map();
  let pasta = null;
  try {
    pasta = join(mkdtempSync(join(tmpdir(), "base-")), "wt");
    await git("git", ["worktree", "add", "--detach", pasta, sha], { cwd: repoDir });
    const fim = Date.now() + TETO_DA_BASE_MS;
    let preparado = !preparo;
    for (const arquivo of arquivos) {
      if (!existsSync(join(pasta, arquivo))) { medidos.set(arquivo, { ausente: true }); continue; }
      const tempoMs = fim - Date.now();
      if (tempoMs <= 0 || sinal?.aborted) break;
      const r = await rodar({ cwd: pasta, preparo: preparado ? "" : preparo, checagem: `${prefixo} ${arquivo}`, tempoMs, sinal });
      if (sinal?.aborted || naoTerminou(r)) break;
      medidos.set(arquivo, { ok: r.ok, saida: r.saida, fase: r.fase, ...(r.linhasDeFalha && { linhasDeFalha: r.linhasDeFalha }) });
      if (r.fase === "preparo") break;
      preparado = true;
    }
  } catch { /* what did not measure stays without a result */ }
  finally { if (pasta) await tirarWorktree(repoDir, pasta); }
  return medidos;
}

// The per-file results become a single one, like that of the whole command. Any without a result, or none existing in the base: null.
function juntar(resultados) {
  if (resultados.some((r) => r == null)) return null;
  const presentes = resultados.filter((r) => !r.ausente);
  if (!presentes.length) return null;
  const texto = (r) => r.linhasDeFalha ?? r.saida ?? "";
  return {
    ok: presentes.every((r) => r.ok),
    saida: presentes.map((r) => r.saida ?? "").join("\n"),
    linhasDeFalha: presentes.map(texto).join("\n"),
    fase: presentes.some((r) => r.fase === "preparo") ? "preparo" : "checagem",
  };
}

// Each shared run (the cache promise) -> { parar, esperando }: how many cards with a signal still wait for it. Whoever waits
// without a signal counts forever. The last one to give up (Stop, cancel) aborts the run: the test tree dies and the base
// worktree goes (21 Dec 2026: the base went on for 20 min, 600 MB, after nobody wanted the result any more).
const execucoes = new WeakMap();
function compartilhar(fazer) {
  const parar = new AbortController();
  const p = fazer(parar.signal);
  execucoes.set(p, { parar, esperando: 0 });
  return p;
}
function esperar(promessas, sinal) {
  const regs = [...new Set(promessas.map((p) => execucoes.get(p)).filter(Boolean))];
  for (const r of regs) r.esperando += 1;
  if (!sinal) return;
  const desistir = () => {
    for (const r of regs) {
      if (--r.esperando > 0) continue;
      r.parar.abort();
      // Leave the cache right away: whoever fails just after runs the base again, instead of getting the null of the one stopping.
      for (const [chave, p] of cache) if (execucoes.get(p) === r) cache.delete(chave);
    }
  };
  if (sinal.aborted) desistir(); else sinal.addEventListener("abort", desistir, { once: true });
}

const guardar = (chave, p) => {
  cache.set(chave, p);
  // A null result (cancelled, overran) does not stay; the oldest goes when the cache fills.
  p.then((r) => { if (r == null) cache.delete(chave); }, () => cache.delete(chave));
  while (cache.size > MAX_NO_CACHE) cache.delete(cache.keys().next().value);
};

// `buscar`: does `git fetch origin <branch>` of the `ref` (origin/<default branch>) first (60 s cap, respects `sinal`). `arquivos`: the test files in which the
// card failed (arquivosQueFalharam); with them, in a `node --test`, the base runs only those, one at a time, and keeps each one's result
// per base commit while the process lives: the same old failure does not run again every loop.
export async function rodarNaBase({ repoDir, ref, comando, preparo, sinal, rodar, buscar = false, arquivos = [] }) {
  let sha;
  try {
    if (buscar) await git("git", ["fetch", "origin", ref.replace(/^origin\//, "")], { cwd: repoDir, timeout: TETO_DO_FETCH_MS, ...(sinal && { signal: sinal }) }).catch(() => {});
    sha = (await git("git", ["rev-parse", ref], { cwd: repoDir })).stdout.trim();
  } catch { return null; }
  if (sinal?.aborted) return null;
  // Two equal failures at the same time wait for the same run.
  let execucao;
  const prefixo = String(comando).split(/\s+/).filter((p) => !ARQUIVO_DE_TESTE.test(p)).join(" ");
  if (arquivos.length && /^node --test\b/.test(prefixo)) {
    const chaveDe = (a) => `${sha}|${preparo ?? ""}|${prefixo}|${a}`;
    const faltam = arquivos.filter((a) => !cache.has(chaveDe(a)));
    if (faltam.length) {
      const parar = new AbortController();
      const lote = medirArquivos({ repoDir, sha, prefixo, arquivos: faltam, preparo, rodar, sinal: parar.signal });
      const reg = { parar, esperando: 0 };
      for (const a of faltam) { const p = lote.then((m) => m.get(a) ?? null); execucoes.set(p, reg); guardar(chaveDe(a), p); }
    }
    const daqui = arquivos.map((a) => cache.get(chaveDe(a)) ?? null);
    esperar(daqui.filter(Boolean), sinal);
    execucao = Promise.all(daqui).then(juntar, () => null);
  } else {
    const chave = `${sha}|${comando}`;
    if (!cache.has(chave)) guardar(chave, compartilhar((s) => montarEMedir({ repoDir, sha, comando, preparo, rodar, sinal: s })));
    execucao = cache.get(chave);
    esperar([execucao], sinal);
  }
  // Each card waits with its own signal: cancelling releases only it; the run goes on for whoever still waits.
  if (!sinal) return execucao;
  let aoAbortar;
  const cancelado = new Promise((fim) => { aoAbortar = () => fim(null); sinal.addEventListener("abort", aoAbortar, { once: true }); });
  try { return await Promise.race([execucao, cancelado]); } finally { sinal.removeEventListener("abort", aoAbortar); }
}
