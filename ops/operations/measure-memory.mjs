#!/usr/bin/env node
// Measures memory on the VPS while claude conversations run: free, claude processes, tests and checks, browser and /tmp. With systemd, also the
// peak each `claude` and check scope reached by itself (the kernel's count, which does not miss what happens between two samples).
//   node ops/operations/measure-memory.mjs --minutos 10
// Samples every 5 s and prints the peak JSON at the end (or on Ctrl-C). Only runs on Linux; the pure functions test anywhere.
import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ehComandoPesado } from "../claude-code/heavy-command.mjs";
import { executar } from "../claude-code/proc.mjs";

const INTERVALO_MS = 5000;

export function lerFree(texto) {
  const mem = /^Mem:\s+(\d+)\s+\d+\s+\d+\s+\d+\s+\d+\s+(\d+)/m.exec(texto);
  const swap = /^Swap:\s+\d+\s+(\d+)/m.exec(texto);
  if (!mem || !swap) return null;
  return { totalMb: Number(mem[1]), disponivelMb: Number(mem[2]), swapUsadoMb: Number(swap[1]) };
}

// `ps -eo pid=,ppid=,rss=,args=` lines: { pid, pai, rssKb, args, primeiro } (primeiro = basename of the 1st args token)
function linhasDoPs(texto) {
  const saida = [];
  for (const linha of String(texto).split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S.*)$/.exec(linha);
    if (!m) continue;
    saida.push({ pid: m[1], pai: m[2], rssKb: Number(m[3]), args: m[4], primeiro: basename(m[4].split(/\s+/)[0]) });
  }
  return saida;
}

function somar(linhas) {
  return { processos: linhas.length, rssMb: Math.round(linhas.reduce((t, l) => t + l.rssKb, 0) / 1024) };
}

const ENVOLTORIOS = new Set(["systemd-run", "choom", "env"]);

const ehClaude = (l) => !ENVOLTORIOS.has(l.primeiro) && (l.primeiro === "claude" || (l.primeiro === "node" && l.args.split(/\s+/).slice(1).some((t) => t.endsWith("claude-code/cli.js"))));
const ehNavegador = (l) => /chrom(e|ium)/i.test(l.primeiro);

export const somarClaude = (textoPs) => somar(linhasDoPs(textoPs).filter(ehClaude));
export const somarNavegador = (textoPs) => somar(linhasDoPs(textoPs).filter(ehNavegador));

// The tests and checks running (the server's and those of the Developer's session) and everything they opened. The browser and any
// `claude` stay in their own sums.
export function somarChecagem(textoPs) {
  const linhas = linhasDoPs(textoPs), fora = (l) => ENVOLTORIOS.has(l.primeiro) || ehClaude(l) || ehNavegador(l);
  const dela = new Set(linhas.filter((l) => !fora(l) && ehComandoPesado("Bash", { command: l.args })).map((l) => l.pid));
  for (let antes = -1; antes !== dela.size;) { antes = dela.size; for (const l of linhas) if (dela.has(l.pai)) dela.add(l.pid); }
  return somar(linhas.filter((l) => dela.has(l.pid) && !fora(l)));
}

// `systemctl show -p Id -p ControlGroup` of the scopes -> the largest peak of one `claude` scope and of one check scope (names in
// ops/claude-code/scopes.mjs). null: no scope of that kind, or a kernel without memory.peak (before 5.19).
export async function lerEscopos(textoShow, ler = (p) => readFile(p, "utf8").catch(() => null)) {
  const maior = { escopoClaudeMb: null, escopoDaChecagemMb: null };
  for (const bloco of String(textoShow ?? "").split(/\n\s*\n/)) {
    const id = /^Id=(brain-claude-\S+\.scope)$/m.exec(bloco)?.[1], grupo = /^ControlGroup=(\/\S+)$/m.exec(bloco)?.[1];
    if (!id || !grupo) continue;
    const bytes = Number.parseInt(await ler(`/sys/fs/cgroup${grupo}/memory.peak`), 10);
    if (!Number.isFinite(bytes)) continue;
    const campo = id.startsWith("brain-claude-checagem-") ? "escopoDaChecagemMb" : "escopoClaudeMb";
    maior[campo] = Math.max(maior[campo] ?? 0, Math.round(bytes / 1048576));
  }
  return maior;
}

export function lerTmp(textoDf) {
  const linhas = String(textoDf).trim().split("\n");
  const col = linhas[linhas.length - 1].trim().split(/\s+/);
  const usado = Number(col[2]);
  if (linhas.length < 2 || col.length < 6 || !Number.isFinite(usado)) return null;
  return { usadoMb: usado };
}

export function pico(amostras) {
  const maior = (campo) => Math.max(0, ...amostras.map((a) => a[campo] ?? 0));
  // Never read stays null: it is not a peak of zero.
  const maiorLido = (campo) => amostras.reduce((m, a) => (a[campo] == null ? m : Math.max(m ?? 0, a[campo])), null);
  return {
    menorDisponivelMb: amostras.length ? Math.min(...amostras.map((a) => a.disponivelMb)) : 0,
    maiorSwapMb: maior("swapUsadoMb"),
    maiorClaudeMb: maior("claudeMb"),
    maxProcessos: maior("processos"),
    maiorNavegadorMb: maior("navegadorMb"),
    maiorTmpMb: maior("tmpMb"),
    maiorChecagemMb: maior("checagemMb"),
    maxProcessosDaChecagem: maior("processosDaChecagem"),
    picoDoEscopoClaudeMb: maiorLido("escopoClaudeMb"),
    picoDoEscopoDaChecagemMb: maiorLido("escopoDaChecagemMb"),
  };
}

// Joins the three outputs into one sample; null if a command failed or could not be read (the sample is discarded).
// `escopos` (lerEscopos) is extra: without systemd the sample still counts.
export function montarAmostra(free, ps, df, escopos = {}) {
  for (const r of [free, ps, df]) if (!r || r.status !== 0 || r.timeout) return null;
  const f = lerFree(free.stdout);
  const t = lerTmp(df.stdout);
  if (!f || !t) return null;
  const c = somarClaude(ps.stdout), k = somarChecagem(ps.stdout);
  return { disponivelMb: f.disponivelMb, swapUsadoMb: f.swapUsadoMb, claudeMb: c.rssMb, processos: c.processos, navegadorMb: somarNavegador(ps.stdout).rssMb, tmpMb: t.usadoMb, checagemMb: k.rssMb, processosDaChecagem: k.processos, ...escopos };
}

async function amostrar() {
  const opcoes = { env: { LC_ALL: "C" }, tempo: 4000 };
  try {
    const [free, ps, df, show] = await Promise.all([
      executar("free", ["-m"], opcoes),
      executar("ps", ["-eo", "pid=,ppid=,rss=,args="], opcoes),
      executar("df", ["-m", "/tmp"], opcoes),
      executar("systemctl", ["--user", "show", "brain-claude-*", "-p", "Id", "-p", "ControlGroup"], opcoes).catch(() => null),
    ]);
    return montarAmostra(free, ps, df, await lerEscopos(show?.stdout));
  } catch {
    return null;
  }
}

async function main(argv) {
  const i = argv.indexOf("--minutos");
  const minutos = i >= 0 ? Number(argv[i + 1]) : NaN;
  if (!(minutos > 0)) {
    console.error("uso: node ops/operations/measure-memory.mjs --minutos N");
    process.exit(2);
  }
  const amostras = [];
  let amostrasDescartadas = 0;
  let parar = false;
  let acordar = () => {};
  process.on("SIGINT", () => { parar = true; acordar(); });
  const fim = Date.now() + minutos * 60_000;
  while (!parar && Date.now() < fim) {
    const a = await amostrar();
    if (a) amostras.push(a); else amostrasDescartadas++;
    if (parar) break;
    await new Promise((ok) => { const t = setTimeout(ok, INTERVALO_MS); acordar = () => { clearTimeout(t); ok(); }; });
  }
  console.log(JSON.stringify({ ...pico(amostras), amostrasDescartadas }));
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2));
}
