// Git the server runs in a folder the model touches (conversation worktree, read-only repo clone): without .env in the
// environment and with nothing that executes a program from the config (hooks, fsmonitor).
// Allowlisted environment: what git and gh's credential helper need (HOME finds ~/.gitconfig and ~/.config/gh).
// GH_CONFIG_DIR: the desktop app keeps the gh login in its data folder (it is a path, not a secret).
export const AMBIENTE_GIT = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "TZ", "SYSTEMROOT", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "PATHEXT", "COMSPEC", "GH_CONFIG_DIR"];

export function ambienteGit(extra = {}, env = process.env) {
  const base = Object.fromEntries(AMBIENTE_GIT.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));
  return { ...base, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", ...extra };
}

export const SEM_HOOKS = ["-c", `core.hooksPath=${process.platform === "win32" ? "NUL" : "/dev/null"}`];
export const TRAVAS_GIT = [...SEM_HOOKS, "-c", "core.fsmonitor=false"];
