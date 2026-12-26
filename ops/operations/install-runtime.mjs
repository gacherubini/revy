// OpenClaw at a fixed version, installed inside the engine (runtime/, outside git). The version comes from package.json → brain.openclaw.
// Every process goes through `executar`; npm runs as `node npm-cli.js`, without shell.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join, posix, resolve, win32 } from "node:path";
import { raizDoMotor } from "../common/roots.mjs";
import { gravarAtomico, dormirParado } from "../common/util.mjs";

export function versaoFixa(motor = raizDoMotor()) {
  return JSON.parse(readFileSync(join(motor, "package.json"), "utf8")).brain.openclaw;
}

// The desktop app keeps the runtime in its data folder (BRAIN_RUNTIME): the engine comes inside the app and is replaced on each version.
export function pastaDoRuntime(motor = raizDoMotor(), { env = process.env } = {}) {
  return env.BRAIN_RUNTIME ? resolve(env.BRAIN_RUNTIME) : join(motor, "runtime");
}

export function versaoDoRuntime(motor = raizDoMotor()) {
  return versaoNaPasta(pastaDoRuntime(motor));
}

function versaoNaPasta(pasta) {
  try {
    const { version } = JSON.parse(readFileSync(join(pasta, "node_modules", "openclaw", "package.json"), "utf8"));
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

// The version npm finished installing. openclaw's package.json appears before its dependencies: cut there, the
// runtime would have the new version and half missing.
const marcaDeCompleto = (motor) => join(pastaDoRuntime(motor), ".completo");
const terminou = (motor, versao) => {
  try { return readFileSync(marcaDeCompleto(motor), "utf8").trim() === versao; } catch { return false; }
};

// The runtime is the fixed version's and was installed to the end.
export function runtimeEmDia(motor = raizDoMotor()) {
  const fixa = versaoFixa(motor);
  return versaoDoRuntime(motor) === fixa && terminou(motor, fixa);
}

// The version in runtime/, to tell the person.
export function descreverRuntime(motor = raizDoMotor()) {
  const instalada = versaoDoRuntime(motor);
  return instalada && !terminou(motor, instalada) ? `${instalada} pela metade` : (instalada ?? "ausente");
}

export function acharNpm({ node = process.execPath, plataforma = process.platform, existe = existsSync } = {}) {
  const p = plataforma === "win32" ? win32 : posix;
  const base = p.dirname(node);
  const caminho = plataforma === "win32"
    ? p.join(base, "node_modules", "npm", "bin", "npm-cli.js")
    : p.join(base, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js");
  return existe(caminho) ? caminho : null;
}

// `executar` may return a promise (the desktop app reads npm's log while it runs, for the progress bar):
// then rodarNpm also returns a promise.
export function rodarNpm(args, { cwd, node = process.execPath, npm = acharNpm({ node }), executar = spawnSync } = {}) {
  if (!npm) throw new Error("npm não encontrado ao lado do Node");
  const r = executar(node, [npm, ...args], { cwd, encoding: "utf8", shell: false });
  return depois(r, (r) => ({ status: r.status, stderr: String(r.stderr ?? "") }));
}

const depois = (valor, fn) => (typeof valor?.then === "function" ? valor.then(fn) : fn(valor));

const apagar = (pasta) => rmSync(pasta, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });

// On Windows the antivirus examines the files npm just wrote, and a window open in the folder holds it: rename
// fails with EPERM, EBUSY or EACCES for a few seconds. npm insists for up to 60 s; here, up to TENTATIVAS times, ESPERA_MS apart.
const PRESA = new Set(["EPERM", "EBUSY", "EACCES"]);
const TENTATIVAS = 10;
const ESPERA_MS = 1_000;

function renomearTeimoso(de, para, { renomear, dormir }) {
  for (let tentativa = 1; ; tentativa++) {
    try {
      return renomear(de, para);
    } catch (e) {
      if (!PRESA.has(e.code) || tentativa === TENTATIVAS) throw e;
      dormir(ESPERA_MS);
    }
  }
}

const PRESA_POR = (pasta, codigo) => `o sistema não deixou trocar a pasta ${pasta} (${codigo}), mesmo esperando uns segundos. A causa provável é o antivírus examinando os arquivos novos, ou uma janela aberta na pasta (Explorer, terminal, editor)`;

// A swap cut between the two renames leaves the runtime in runtime.velho: it comes back before anything. What was left of another
// attempt goes.
function arrumarTroca(motor, opcoes) {
  const atual = pastaDoRuntime(motor);
  if (!existsSync(atual) && existsSync(`${atual}.velho`)) renomearTeimoso(`${atual}.velho`, atual, opcoes);
  apagar(`${atual}.velho`);
  apagar(`${atual}.novo`);
}

// runtime.novo takes runtime's place, which goes to runtime.velho and then leaves. A stuck file that does not let go becomes a sentence
// saying where the OpenClaw that worked is; the rest rises as it came.
function trocar(motor, opcoes) {
  const atual = pastaDoRuntime(motor);
  const [novo, velho] = [`${atual}.novo`, `${atual}.velho`];
  const tinha = existsSync(atual);
  try {
    if (tinha) renomearTeimoso(atual, velho, opcoes);
  } catch (e) {
    if (!PRESA.has(e.code)) throw e;
    throw new Error(`${PRESA_POR(atual, e.code)}. O OpenClaw de antes continua no lugar e funcionando. Feche o que estiver usando a pasta e rode o comando de novo`);
  }
  try {
    renomearTeimoso(novo, atual, opcoes);
  } catch (e) {
    let voltou = !tinha;
    if (tinha) try { renomearTeimoso(velho, atual, opcoes); voltou = true; } catch { /* stays in runtime.velho; arrumarTroca returns it */ }
    if (!PRESA.has(e.code)) throw e;
    const antes = !tinha ? "" : voltou
      ? " O OpenClaw de antes continua no lugar e funcionando."
      : ` O OpenClaw de antes ficou em ${velho} e volta para o lugar na próxima rodada.`;
    throw new Error(`${PRESA_POR(novo, e.code)}.${antes} Feche o que estiver usando a pasta e rode o comando de novo`);
  }
  apagar(velho);
}

// With `forcar`, runs npm even when up to date. npm installs in a folder beside, from scratch (it accepts a package cut midway
// if package.json is there), and it only takes the runtime's place after it finishes: an npm that fails, one or several
// times, does not remove the runtime that worked. `renomear` and `dormir` are for tests. With an `executar` that returns a promise,
// returns a promise.
export function instalarRuntime({ motor = raizDoMotor(), node, npm, executar, forcar = false, renomear = renameSync, dormir = dormirParado } = {}) {
  const fixa = versaoFixa(motor);
  arrumarTroca(motor, { renomear, dormir });
  if (!forcar && runtimeEmDia(motor)) return "em-dia";
  const novo = `${pastaDoRuntime(motor)}.novo`;
  const r = rodarNpm(["install", "--prefix", novo, "--no-fund", "--no-audit", "--save-exact", `openclaw@${fixa}`], { cwd: motor, node, npm, executar });
  return depois(r, (r) => {
    if (r.status !== 0) {
      apagar(novo);
      const ultima = r.stderr.split(/\r?\n/).filter((l) => l.trim()).pop() ?? "sem detalhe";
      throw new Error(`npm não instalou o OpenClaw ${fixa}: ${ultima}`);
    }
    gravarAtomico(join(novo, ".completo"), `${fixa}\n`);
    trocar(motor, { renomear, dormir });
    return "instalado";
  });
}

// The Windows desktop app brings OpenClaw of the fixed version already installed in a single file (`arquivo`, the node_modules
// packed by desktop/resources.mjs): extracting takes seconds, and npm, minutes. It goes to the same folder beside and does the
// same swap as npm. `extrair(arquivo, destino)` returns a promise of { status, stderr }. A file that does not give the whole fixed
// version of OpenClaw throws without touching the runtime there was: the caller falls back to npm.
export async function instalarDoPacote({ motor = raizDoMotor(), arquivo, extrair, renomear = renameSync, dormir = dormirParado } = {}) {
  const fixa = versaoFixa(motor);
  arrumarTroca(motor, { renomear, dormir });
  if (runtimeEmDia(motor)) return "em-dia";
  const novo = `${pastaDoRuntime(motor)}.novo`;
  mkdirSync(novo, { recursive: true });
  let r;
  try {
    r = await extrair(arquivo, novo);
  } catch (e) {
    r = { status: 1, stderr: String(e?.message ?? e) };
  }
  const veio = versaoNaPasta(novo);
  const falta = r.status !== 0
    ? (String(r.stderr ?? "").split(/\r?\n/).filter((l) => l.trim()).pop() ?? `saiu com ${r.status}`)
    : veio !== fixa ? `veio a versão ${veio ?? "nenhuma"}`
      : !existsSync(join(novo, "node_modules", ".bin", "openclaw")) ? "falta node_modules/.bin/openclaw" : null;
  if (falta) {
    apagar(novo);
    throw new Error(`o pacote não deu o OpenClaw ${fixa}: ${falta}`);
  }
  gravarAtomico(join(novo, ".completo"), `${fixa}\n`);
  trocar(motor, { renomear, dormir });
  return "instalado";
}
