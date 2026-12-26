// The brain's two roots. Engine: where the code is (ops/, site/, package.json). Workspace: where the client's data is
// (config/, estado/, .env, Skills/, privado/...). Without a variable, both are the same folder (a single repo).
// Rule: reads or writes data → raizDoWorkspace(); finds code → raizDoMotor(). This is the only file that climbs folders.
import { readFileSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const MOTOR = resolve(fileURLToPath(new URL("../..", import.meta.url)));

export function raizDoMotor() {
  return MOTOR;
}

// Where the local installer saves the choice of workspace and owner (the engine's estado/).
export function arquivoDaInstalacao(motor = MOTOR) {
  return join(motor, "estado", "instalacao.json");
}

// Never throws: missing file, bad JSON or no textual `workspace` count as null.
export function lerInstalacao({ motor = MOTOR } = {}) {
  try {
    const dado = JSON.parse(readFileSync(arquivoDaInstalacao(motor), "utf8"));
    if (!dado || typeof dado !== "object" || Array.isArray(dado) || typeof dado.workspace !== "string" || dado.workspace === "") return null;
    return dado;
  } catch {
    return null;
  }
}

// BRAIN_RAIZ is the most specific: child processes and tests pass it explicitly. Without a variable the local installation applies;
// without that, the engine itself. Reads the file on every call: the installer writes it in the middle of the process.
export function raizDoWorkspace({ env = process.env, motor = MOTOR } = {}) {
  const escolhida = env.BRAIN_RAIZ || env.BRAIN_WORKSPACE || lerInstalacao({ motor })?.workspace;
  return escolhida ? resolve(escolhida) : motor;
}

// By the real path: a workspace that is a link to the engine is the same repo, and deploy must not treat it as engine and clean it.
const real = (p) => { try { return realpathSync(p); } catch { return p; } };
export function mesmaPasta({ env = process.env } = {}) {
  return real(raizDoWorkspace({ env })) === real(MOTOR);
}

// Absolute path of an engine script (`rel` with "/"): a child process runs with cwd in the workspace, which has no ops/.
// `barra`: with "/" even on Windows, for Git's bash (C:/...).
export function scriptDoMotor(rel, { barra = false } = {}) {
  const caminho = join(MOTOR, ...rel.split("/"));
  return barra ? caminho.split(sep).join("/") : caminho;
}

// Child process environment with both roots explicit. BRAIN_RAIZ beats BRAIN_WORKSPACE (raizDoWorkspace), so
// when it already comes in the environment it is pointed at the same workspace.
export function ambienteComRaizes(workspace, { env = process.env, motor = MOTOR } = {}) {
  return { ...env, BRAIN_MOTOR: motor, BRAIN_WORKSPACE: workspace, ...(env.BRAIN_RAIZ ? { BRAIN_RAIZ: workspace } : {}) };
}
