// How far an `npm install` went, for the "preparing" screen bar. npm says no bytes or percentage; with
// --loglevel=silly it says which phase and each package finished downloading. From that an honest fraction:
//
//   resolve    (placeDep per chosen package)        0    → 0,12   unknown total: walks slowly, never reaches end
//   download   (fetch of each finished .tgz)        0,12 → 0,95   the main package weighs `pesoDaRaiz` of this range
//   scripts    (info run)                           0,95
//
// `fracao` is the minimum really walked; `teto` is how far the screen may advance alone before next milestone.
import { spawn } from "node:child_process";
import { statSync } from "node:fs";

const RESOLVER = 0.12;
const SCRIPTS = 0.95;
const arredondar = (x) => Math.round(x * 1000) / 1000;

// Returns `ler(line)`: { fracao, teto } when fraction or ceiling change, else null. `raiz` is the asked package name
// (openclaw, @anthropic-ai/claude-code). `aoComecarA(name)` warns when npm starts extracting a package.
export function leitorDoNpm({ raiz, pesoDaRaiz = 0.45, aoComecarA = () => {} } = {}) {
  let fase = "inicio", raizBaixada = false, baixados = 0, total = 0;
  const escolhidos = new Set();
  let ultimo = null;
  const raizNaUrl = `/${raiz}/-/`;

  const calcular = () => {
    if (fase === "inicio") return { fracao: 0, teto: RESOLVER };
    if (fase === "resolver") return { fracao: RESOLVER * (escolhidos.size / (escolhidos.size + 150)), teto: RESOLVER };
    if (fase === "scripts") return { fracao: SCRIPTS, teto: 0.99 };
    const outros = Math.max(1, total - 1);
    const feito = (raizBaixada ? pesoDaRaiz : 0) + (1 - pesoDaRaiz) * Math.min(1, baixados / outros);
    const teto = raizBaixada ? SCRIPTS : RESOLVER + (SCRIPTS - RESOLVER) * (pesoDaRaiz + (1 - pesoDaRaiz) * Math.min(1, baixados / outros));
    return { fracao: RESOLVER + (SCRIPTS - RESOLVER) * feito, teto };
  };

  return (linha) => {
    const l = String(linha).trim();
    let m;
    if ((m = /^npm silly placeDep (\S+) (\S+) OK\b/.exec(l))) {
      if (fase === "inicio" || fase === "resolver") { fase = "resolver"; escolhidos.add(`${m[1]} ${m[2]}`); }
    } else if (/^npm silly (reify|tarball)\b/.test(l)) {
      if (fase === "inicio" || fase === "resolver") { fase = "baixar"; total = escolhidos.size; }
      if ((m = /^npm silly tarball no local data for (.+?)@(?:https?:|file:)/.exec(l))) aoComecarA(m[1]);
    } else if ((m = /^npm http fetch GET 2\d\d (\S+\.tgz)\b/.exec(l))) {
      if (fase !== "baixar") { if (fase === "scripts") return null; fase = "baixar"; total ||= escolhidos.size; }
      if (m[1].includes(raizNaUrl)) raizBaixada = true;
      else baixados++;
    } else if (/^npm info run\b/.test(l)) {
      fase = "scripts";
    } else return null;
    const agora = calcular();
    const novo = { fracao: arredondar(agora.fracao), teto: arredondar(agora.teto) };
    if (ultimo && novo.fracao <= ultimo.fracao && novo.teto === ultimo.teto) return null;
    // The fraction never goes back (a ceiling below fraction already given neither).
    if (ultimo) { novo.fracao = Math.max(novo.fracao, ultimo.fracao); novo.teto = Math.max(novo.teto, novo.fracao); }
    ultimo = novo;
    return novo;
  };
}

// npm log lines (not the error): stay out of stderr that becomes message.
const LOG = /^npm (silly|verbose|http|timing|info|notice)\b/;

// An `executar` for the engine's rodarNpm/instalarRuntime running npm without blocking process, with silly log, sending
// each line to `aoLinha`. Returns promise of { status, stderr } (stderr without log, up to 8000 characters).
export function npmQueConta(aoLinha, { gerar = spawn } = {}) {
  return (node, args, opcoes = {}) => new Promise((ok) => {
    let filho;
    try {
      filho = gerar(node, [...args, "--loglevel=silly"], { cwd: opcoes.cwd, shell: false, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    } catch (e) { ok({ status: 1, stderr: String(e?.message ?? e) }); return; }
    let resto = "", stderr = "";
    const linha = (l) => {
      if (!l.trim()) return;
      try { aoLinha(l); } catch { /* the bar does not break installation */ }
      if (!LOG.test(l.trim()) && stderr.length < 8000) stderr += `${l}\n`;
    };
    filho.stderr.setEncoding("utf8");
    filho.stderr.on("data", (p) => {
      resto += p;
      const linhas = resto.split(/\r?\n/);
      resto = linhas.pop();
      for (const l of linhas) linha(l);
    });
    filho.on("error", (e) => ok({ status: 1, stderr: `${stderr}${e.message}\n` }));
    filho.on("close", (status) => { linha(resto); ok({ status, stderr }); });
  });
}

// Fraction of a file growing while npm downloads (Claude Code binary: one file, ~300 MB, npm
// extracts while downloading). `esperado`: final size in bytes. Returns size read from 0 to 1, or null without file.
export function fracaoDoArquivo(arquivo, esperado, { tamanho = (a) => statSync(a).size } = {}) {
  if (!(esperado > 0)) return null;
  let t;
  try { t = tamanho(arquivo); } catch { return null; }
  return Math.max(0, Math.min(1, t / esperado));
}
