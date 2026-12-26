// Where a commit stands on the way to production, read from brain-deploy.json (deploy.mjs writes it).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pastaDeEstado } from "../approval/crons.mjs";
import { lerCliente } from "../common/client.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { SEGURAR_MS } from "./deploy.mjs";

const APLICANDO_MAX_MS = 20 * 60 * 1000;

const ms = (v) => (v instanceof Date ? v.getTime() : typeof v === "number" ? v : Date.parse(v));
// `esperando.sha` and `falhou.sha` are `engine+workspace`: the engine part counts.
const doMotor = (sha) => (typeof sha === "string" && sha ? sha.split("+")[0] : null);

// The owner's request to skip the 10 min wait ("Publish now"). A separate file because deploy.mjs rewrites the
// whole brain-deploy.json on every run. Only the dashboard writes (`publicarAgora`); the deploy only reads.
const PULAR = "brain-deploy-pular.json";

// `{ sha, quando }` or null (missing, empty, broken, without sha). Never throws: reading this must not take down the deploy.
export function lerPedidoDePular(pasta) {
  try {
    const p = JSON.parse(readFileSync(join(pasta, PULAR), "utf8"));
    return typeof p?.sha === "string" && p.sha ? { sha: p.sha, quando: p.quando ?? null } : null;
  } catch {
    return null;
  }
}

// What testes.yml said about the sha being held (deploy.mjs, `esperarTestes`), in the phase the screen shows.
const FASE_DOS_TESTES = { rodando: "esperando-testes", falhou: "testes-falharam", "nao-rodou": "testes-nao-rodaram" };
// The phases in which "Publish now" releases the commit, besides the hourly wait ("segurando"). "voltou": took down a service and the deploy undid it.
export const ESPERAS_SEM_HORA = new Set([...Object.values(FASE_DOS_TESTES), "voltou"]);

// Did the owner ask again for the undone commit? Only a request made after the rollback counts: the earlier one was already served, and counting again would be a loop.
export const forcaAVolta = (pular, voltou) => pular?.sha === voltou.sha && ms(pular.quando) > ms(voltou.quando);

// Pure. `contem(sha)`: true if `sha` contains the card commit, false if not, null if the VPS does not have the commit yet (counts as no).
// `pular`: the request to skip the wait; only counts for the sha being held.
export function situacaoDoDeploy({ estado, contem, segurarMs = SEGURAR_MS, canal = "main", agora = Date.now(), pular = null }) {
  const e = estado && typeof estado === "object" && !Array.isArray(estado) ? estado : {};
  const t = ms(agora);
  const tem = (sha) => !!sha && contem(sha) === true;

  if (tem(e.motor)) {
    const quando = Number.isFinite(ms(e.quando)) ? new Date(ms(e.quando)) : null;
    return Array.isArray(e.caidos) && e.caidos.length ? { fase: "caido", servicos: e.caidos.map(String) } : { fase: "no-ar", quando };
  }
  const aplicando = e.aplicando && tem(doMotor(e.aplicando.sha)) && t - ms(e.aplicando.desde) < APLICANDO_MAX_MS;
  const segurando = e.segurando && tem(e.segurando.sha) ? e.segurando : null;
  const sobeAs = segurando ? ms(segurando.desde) + segurarMs : null;
  const voltou = e.voltou && tem(e.voltou.sha) ? e.voltou : null;
  if (aplicando || (!segurando && voltou && forcaAVolta(pular, voltou)) || (segurando && ((!segurando.testes && sobeAs <= t) || pular?.sha === segurando.sha))) return { fase: "subindo" };
  if (e.esperando && tem(doMotor(e.esperando.sha))) return { fase: "esperando-conversa" };
  if (segurando?.testes) return { fase: FASE_DOS_TESTES[segurando.testes.estado] ?? "esperando-testes", sha: segurando.sha };
  if (segurando && Number.isFinite(sobeAs)) return { fase: "segurando", sobeAs: new Date(sobeAs), sha: segurando.sha };
  if (voltou) return Array.isArray(e.caidos) && e.caidos.length ? { fase: "caido", servicos: e.caidos.map(String) } : { fase: "voltou", sha: voltou.sha };
  // After everything that is a new attempt: the fix commit also contains the card's.
  if (e.falhou && tem(doMotor(e.falhou.sha))) return { fase: "falhou", motivo: String(e.falhou.motivo ?? "") };
  if (canal === "estavel") return { fase: "proxima-versao" };
  return { fase: "na-main" };
}

function executarDeVerdade(cmd, args, { cwd } = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, timeout: 15_000 });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

// `owner/name` of the engine checkout's origin, or null.
export function repoDoMotor({ motor, executar }) {
  const r = executar("git", ["remote", "get-url", "origin"], { cwd: motor });
  if (r.status !== 0) return null;
  const m = String(r.stdout).trim().match(/[:/]([^/:]+)\/([^/]+?)(?:\.git)?\/?$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

// `motor` is the engine checkout (where brain-deploy.json comes from). `canal` and `segurarMs`, if omitted, come from the client and deploy config.
// `disparar()`: starts the deploy now, without waiting for the timer minute; returns true/false and never throws.
export function criarLeitorDoDeploy({ motor, workspace, executar = executarDeVerdade, agora = () => Date.now(), canal, segurarMs = SEGURAR_MS, disparar } = {}) {
  // Engine outside a git checkout (the installed desktop app): there is no deploy to follow, and the dashboard has to open.
  let pasta = null;
  try { pasta = pastaDeEstado(motor); } catch { /* without .git */ }
  const arquivo = pasta && join(pasta, "brain-deploy.json");
  const lerEstado = () => {
    if (!arquivo) return null;
    try {
      return JSON.parse(readFileSync(arquivo, "utf8"));
    } catch {
      return null;
    }
  };
  const cliente = () => lerCliente(workspace ?? raizDoWorkspace());
  const canalDeVerdade = () => canal ?? cliente().canalMotor;
  // --no-block: the deploy may restart the dashboard itself; the response does not wait for it.
  disparar ??= async () => {
    try {
      return executar("systemctl", ["--user", "start", "--no-block", `${cliente().prefixoUnits}deploy.service`], { timeout: 5000 }).status === 0;
    } catch {
      return false;
    }
  };
  const situacao = async (commit) => {
    const contem = (sha) => {
      if (!commit) return null;
      const r = executar("git", ["merge-base", "--is-ancestor", commit, sha], { cwd: motor });
      return r.status === 0 ? true : r.status === 1 ? false : null;
    };
    let c = canal;
    try { c = canalDeVerdade(); } catch { c ??= "main"; }
    return situacaoDoDeploy({ estado: lerEstado(), contem, segurarMs, canal: c, agora: agora(), pular: lerPedidoDePular(pasta) });
  };
  return {
    situacao,
    // "Publish now": only while the wait holds the commit. Writes the request of the held sha (the pulled top of main,
    // which may carry other commits along) and triggers the deploy. It is the only one that writes the request file.
    async publicarAgora(commit) {
      if (!pasta) return { publicou: false };
      const s = await situacao(commit);
      if (s.fase !== "segurando" && !ESPERAS_SEM_HORA.has(s.fase)) return { publicou: false };
      gravarAtomico(join(pasta, PULAR), JSON.stringify({ sha: s.sha, quando: new Date(agora()).toISOString() }) + "\n");
      return { publicou: true, sha: s.sha, disparou: await disparar() };
    },
    async repo() { return repoDoMotor({ motor, executar }); },
  };
}
