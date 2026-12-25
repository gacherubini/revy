import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

// Composio account id (config/composio-contas.json, config/agentes.json): a single definition.
export const ID_CONTA = /^[A-Za-z0-9_-]{1,120}$/;

// One temporary per process: dashboard, timer and gateway write the same files. The pid is not enough, in containers it repeats.
const MARCA = randomBytes(6).toString("hex");
export const temporarioDe = (arquivo) => `${arquivo}.${MARCA}.tmp`;

// Writes to a temporary file beside it and renames: a reader never sees half a file. `modo`: 0o600 for the ones holding secrets.
export function gravarAtomico(arquivo, conteudo, modo) {
  const temporario = temporarioDe(arquivo);
  mkdirSync(dirname(arquivo), { recursive: true });
  try {
    writeFileSync(temporario, conteudo, { mode: modo });
    renameSync(temporario, arquivo);
  } catch (e) {
    try { rmSync(temporario, { force: true }); } catch { /* the first error counts */ }
    throw e;
  }
}

// JSON from disk; a missing or unreadable file returns `padrao` (null if omitted).
export function lerJson(caminho, padrao = null) {
  try { return JSON.parse(readFileSync(caminho, "utf8")); } catch { return padrao; }
}

export function erro(status, message) { return Object.assign(new Error(message), { status }); }

// Path inside <raiz>/estado/, for the tests' fake transports.
export function dentroDeEstado(raiz, caminho) {
  const rel = relative(resolve(raiz, "estado"), resolve(caminho));
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// Escapes regex metacharacters to build a RegExp from literal text.
export const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Plain object: neither null nor a list.
export const ehObjeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Lowercase and without accents, to compare typed text.
export const semAcento = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

// Waits without releasing the process: for fully synchronous code (install, services).
export const dormirParado = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

// The value after `--name` on the command line; without the option, null.
export function opcao(nome, argv = process.argv) {
  const i = argv.indexOf(`--${nome}`);
  return i > 0 ? argv[i + 1] : null;
}
