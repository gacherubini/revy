// Pure rules of the PR watcher: when to repeat CI, when to return the card to Dev and who wrote each comment.
import { limpo } from "../common/invisible.mjs";

export const FALHAS_DE_CI = Object.freeze(["failure", "timed_out", "startup_failure"]);

// runs: of the head commit, { id, nome, status, conclusao, tentativa }. rerun: Map id -> "ok"|"falhou" of the new attempts already requested.
export function avaliarCI({ runs = [], rerun = new Map(), podeRodarDeNovo = true } = {}) {
  if (runs.length === 0) return { acao: "nada", ids: [] };
  if (runs.some((r) => r.status !== "completed")) return { acao: "esperar", ids: [] };
  const falhos = runs.filter((r) => FALHAS_DE_CI.includes(r.conclusao));
  if (falhos.length === 0) return { acao: "nada", ids: [] };
  if (!podeRodarDeNovo) return { acao: "voltar", ids: falhos.map((r) => r.id) };
  // `fora`: an outside service's check, which gh cannot rerun.
  const novos = falhos.filter((r) => r.fora === undefined && !rerun.has(r.id));
  if (novos.length > 0) return { acao: "rodar-de-novo", ids: novos.map((r) => r.id) };
  const decididos = falhos.filter((r) => r.fora !== undefined || r.tentativa >= 2 || rerun.get(r.id) === "falhou");
  if (decididos.length === falhos.length) return { acao: "voltar", ids: decididos.map((r) => r.id) };
  return { acao: "esperar", ids: [] };
}

// A run that did not end well leaves the list when a newer one of the same workflow and event (`fluxo`) passed on this commit: GitHub starts another one,
// with another id, when the PR gets a label or is reopened. Only a success replaces it: the newer one may have skipped its jobs.
export const semSuperados = (runs) => runs.filter((r) => r.status !== "completed" || VERDES.includes(r.conclusao)
  || !runs.some((n) => r.fluxo !== undefined && n.fluxo === r.fluxo && n.id > r.id && n.conclusao === "success"));

// How the PR tests stand on its last commit: { estado, pode, desde }. `pode`: may it go to main; `desde`: when the oldest one still running began.
// runs: those of that commit (runsDoCommit), or null if the read failed. configurado: does the repo have tests on GitHub (temTestes), or, with only outside checks
// in `runs`, active workflows (temWorkflows); null: could not know.
// enviadoEm: when the commit was pushed. "parados": cancelled or waiting for an approval on GitHub, which nobody here solves.
const VERDES = ["success", "skipped", "neutral"], ESPERANDO_APROVACAO = ["waiting", "action_required"];
export const ESPERA_DOS_TESTES = 10 * 60_000;
export function estadoDosTestes({ runs, configurado = null, enviadoEm = null, agora = Date.now() }) {
  const e = (estado, desde = null) => ({ estado, pode: estado === "verdes" || estado === "sem-testes", desde });
  if (!Array.isArray(runs)) return e("nao-sei");
  const ha = enviadoEm == null ? NaN : agora - new Date(enviadoEm).getTime();
  if (!runs.length) {
    if (configurado === false) return e("sem-testes");
    if (configurado !== true || Number.isNaN(ha)) return e("nao-sei");
    return e(ha >= ESPERA_DOS_TESTES ? "sem-testes" : "rodando");
  }
  const abertos = runs.filter((r) => r.status !== "completed"), rodando = abertos.filter((r) => !ESPERANDO_APROVACAO.includes(r.status));
  if (rodando.length) return e("rodando", rodando.map((r) => r.inicio).filter(Boolean).sort()[0] ?? null);
  if (abertos.length) return e("parados");
  if (runs.some((r) => FALHAS_DE_CI.includes(r.conclusao))) return e("vermelhos");
  if (!runs.every((r) => VERDES.includes(r.conclusao))) return e("parados");
  // Only outside checks so far: Actions may not have registered its runs yet, and those are the tests.
  if (configurado !== false && runs.every((r) => r.fora !== undefined)) {
    if (configurado !== true || Number.isNaN(ha)) return e("nao-sei");
    if (ha < ESPERA_DOS_TESTES) return e("rodando");
  }
  return e("verdes");
}

// comentarios: { id, autor, bot, texto, url, local }. vistos: Set of ids. eu: server gh login (the owner).
// The text comes out as the screen shows it: the owner orders handling what they read, and Dev receives nothing hidden.
export function separarComentarios(comentarios = [], { vistos = new Set(), eu = "" } = {}) {
  const doDono = [];
  const deTerceiros = [];
  for (const c of comentarios) {
    const texto = limpo(c.texto).trim();
    if (vistos.has(c.id) || !texto) continue;
    const meu = !c.bot && typeof eu === "string" && eu !== "" && typeof c.autor === "string" && c.autor !== "" && c.autor.toLowerCase() === eu.toLowerCase();
    (meu ? doDono : deTerceiros).push({ ...c, texto });
  }
  return { doDono, deTerceiros };
}
