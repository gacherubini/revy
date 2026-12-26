// Environment of the child `claude` and of the brain gate: allowlist. The dashboard starts with --env-file=.env, so inheriting
// process.env would hand the model (and any code it writes and runs) every secret of .env and GH_TOKEN.
// The server, which pushes and opens the PR, keeps its own environment. `claude` finds the login through HOME.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { JANELA_DE_COMPACTACAO } from "../agent/model.mjs";
import { fuso } from "../common/timezone.mjs";

// Every dashboard `claude` compacts near 400 thousand tokens (model.mjs): Claude Code uses min(model window, this value).
export const COMPACTACAO = Object.freeze({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(JANELA_DE_COMPACTACAO) });

const EXATAS = new Set([
  "PATH", "HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "USER", "LOGNAME", "LANG", "TZ", "TERM", "TMPDIR", "SHELL", "CLAUDE_CONFIG_DIR",
  // Windows (in tests and on the owner's PC)
  "USERPROFILE", "SYSTEMROOT", "SystemRoot", "APPDATA", "LOCALAPPDATA", "PATHEXT", "COMSPEC", "TEMP", "TMP", "HOMEDRIVE", "HOMEPATH", "Path",
  // Desktop app (mode B): its MinGit bash, and the hooks' `node`, which is the app itself running as Node.
  "CLAUDE_CODE_GIT_BASH_PATH", "ELECTRON_RUN_AS_NODE",
]);
// XDG_RUNTIME_DIR is left out: with it the model's code would talk to systemd --user.
const PREFIXOS = ["LC_"];

let vazia = null;
// Empty folder, only so the child's `gh` does not find the owner's login (GH_TOKEN and GITHUB_TOKEN are left out too).
// One per node process; goes away when the process ends (best effort: SIGKILL leaves the empty folder behind).
export function pastaGhVazia() {
  if (vazia) return vazia;
  vazia = mkdtempSync(join(tmpdir(), "cc-gh-vazio-"));
  const pasta = vazia;
  process.once("exit", () => { try { rmSync(pasta, { recursive: true, force: true }); } catch { /* best effort */ } });
  return vazia;
}

// Session released outside the read-only repo (no sandbox, owner's decision, 01 Dec 2026): the dashboard's whole environment, minus
// API keys (Claude Code would charge the API instead of the subscription). Keeps XDG_RUNTIME_DIR, DBUS and GH_TOKEN.
const SEM_CHAVE = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN_API_KEY"];
export function ambienteLivre(env = process.env) {
  const saida = {};
  for (const [k, v] of Object.entries(env)) if (typeof v === "string" && !SEM_CHAVE.includes(k)) saida[k] = v;
  // Applies to the dashboard (the Docker image starts with it), not to the project claude works on: with it `npm install` skips
  // devDependencies, and the repo's app and tests do not start.
  if (saida.NODE_ENV === "production") delete saida.NODE_ENV;
  return { ...saida, ...COMPACTACAO };
}

export function ambienteDoFilho(env = process.env, { ghConfigDir = pastaGhVazia() } = {}) {
  const saida = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== "string") continue;
    if (EXATAS.has(k) || PREFIXOS.some((p) => k.startsWith(p))) saida[k] = v;
  }
  saida.GH_CONFIG_DIR = ghConfigDir;
  saida.GIT_TERMINAL_PROMPT = "0";
  return { ...saida, ...COMPACTACAO };
}

// Restricted mode (prospecting runs, which read third-party data): only what `claude` needs to start. The run folder
// is the home and tmp; the login comes from `configDir` (account folder) or the `provedor` key. Nothing else from the dashboard.
const DO_WINDOWS = ["SYSTEMROOT", "SystemRoot", "WINDIR", "PATHEXT", "COMSPEC"];
export function ambienteRestrito(env, { pasta, provedor = null, configDir = null, plataforma = process.platform }) {
  const windows = plataforma === "win32";
  const saida = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== "string") continue;
    if (k === "PATH" || k === "Path" || k === "LANG" || k.startsWith("LC_") || (windows && DO_WINDOWS.includes(k))) saida[k] = v;
  }
  saida.TZ = fuso();
  Object.assign(saida, COMPACTACAO);
  const tmp = (windows ? win32 : posix).join(pasta, "tmp");
  saida.HOME = pasta;
  if (windows) {
    saida.USERPROFILE = pasta; saida.TEMP = tmp; saida.TMP = tmp;
    // libuv fills HOMEDRIVE/HOMEPATH with the dashboard's when missing, and claude finds the real home through them: they point to the folder.
    const { root } = win32.parse(pasta);
    saida.HOMEDRIVE = root.slice(0, 2); saida.HOMEPATH = `\\${pasta.slice(root.length)}`;
  } else saida.TMPDIR = tmp;
  if (configDir) saida.CLAUDE_CONFIG_DIR = configDir;
  if (provedor) {
    saida.ANTHROPIC_BASE_URL = provedor.baseUrl; saida.ANTHROPIC_API_KEY = provedor.chave;
    // claude does not know the provider model id and would assume 1M of context: the real window goes through the variable (as in rodar).
    if (provedor.janela) saida.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(provedor.janela);
  }
  return saida;
}

// git config via the environment (GIT_CONFIG_COUNT/KEY_n/VALUE_n, command line scope: counts as protected config).
// Adds after the entries the environment already brings, never overwrites. A malformed count throws (git would refuse it and go on with nothing).
export function somarConfigGit(env, pares) {
  const atual = env.GIT_CONFIG_COUNT;
  const n = atual === undefined || atual === "" ? 0 : /^\d+$/.test(atual) ? Number(atual) : NaN;
  if (!Number.isInteger(n)) throw new Error("GIT_CONFIG_COUNT inválido no ambiente");
  const saida = { ...env };
  pares.forEach(([k, v], i) => { saida[`GIT_CONFIG_KEY_${n + i}`] = k; saida[`GIT_CONFIG_VALUE_${n + i}`] = v; });
  saida.GIT_CONFIG_COUNT = String(n + pares.length);
  return saida;
}
