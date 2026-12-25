// The folder where ajudantes-hook.mjs counts open helpers: one file per helper in <folder>/<session>/. The file
// only goes at PostToolUse or with the turn cap (tempo-do-turno.mjs); a process that dies (Stop, limit, dashboard restarted) does not run Post and leaves
// its own behind. When a `claude` process starts in a session, no earlier helper is alive in it (one chat turn
// and one stage process at a time): the session folder can go entirely.
import { lstatSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const pastaDosAjudantes = (raiz) => join(raiz, "estado", "ajudantes-claude");

// Deletes only <raiz>/estado/ajudantes-claude/<session>: a session that is not a UUID, a path that is not a plain folder or that leaves there
// (symbolic link in the session, in the common folder or in estado/) stays as is. Never throws: returns whether it deleted.
export function esquecerAjudantes(raiz, sessao) {
  if (typeof sessao !== "string" || !UUID.test(sessao)) return false;
  const base = pastaDosAjudantes(raiz), dir = join(base, sessao);
  try {
    const st = lstatSync(dir);
    if (st.isSymbolicLink() || !st.isDirectory() || lstatSync(base).isSymbolicLink()) return false;
    if (realpathSync(dir) !== join(realpathSync(raiz), "estado", "ajudantes-claude", sessao)) return false;
    rmSync(dir, { recursive: true, force: true });
    return true;
  } catch { return false; }
}
