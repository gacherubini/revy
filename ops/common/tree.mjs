// Kill a child and everything it opened. POSIX: the child must have been started with `detached: true` (leader of its
// own group) and the signal goes to the group. Windows: `taskkill /T /F` walks the tree down by pid.
import { spawnSync } from "node:child_process";

export const lideraGrupo = (plataforma = process.platform) => plataforma !== "win32";

export function matarArvore(filho, { sinal = "SIGKILL", plataforma = process.platform } = {}) {
  try {
    if (lideraGrupo(plataforma)) process.kill(-filho.pid, sinal);
    else spawnSync("taskkill", ["/pid", String(filho.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } catch { /* the group is already gone */ }
  try { filho.kill(sinal); } catch { /* same */ }
}
