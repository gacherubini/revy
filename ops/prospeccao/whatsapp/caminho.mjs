// The agent reads messages from strangers and runs tools with any argument: every file a tool reads or
// writes at its request stays in <prospecting folder>/prints/, outside the session and profile folders.
// The real path counts (links followed), not the written one: a link inside prints/ pointing outside is refused.
// Ported from the old lib/caminho.mjs (soEmDados); the folder now comes from the caller.
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

export const FORA = "arquivo-fora-de-prints";
const PROIBIDAS = ["wa-sessao", "perfil-chrome", "perfil-instagram"];

// Real path: the existing part goes through realpath and the rest (new file, new folder) goes on top.
// A broken link or an error other than "does not exist" gives null.
function caminhoReal(abs) {
  const resto = [];
  let atual = abs;
  for (;;) {
    try {
      return join(realpathSync.native(atual), ...resto);
    } catch (e) {
      if (e.code !== "ENOENT") return null;
    }
    try {
      lstatSync(atual);
      return null;
    } catch { /* does not exist: go up a level */ }
    const pai = dirname(atual);
    if (pai === atual) return null;
    resto.unshift(basename(atual));
    atual = pai;
  }
}

/**
 * Real path of `arg` (relative to cwd) if it falls inside `pasta` (prospecting's prints/) and outside
 * wa-sessao/, perfil-chrome/ and perfil-instagram/. Otherwise throws an error with code FORA.
 * `gravar` only changes the message; the rule is the same to read and write.
 */
export function soEmPrints(arg, { gravar = false, pasta } = {}) {
  const recusa = () => Object.assign(
    new Error(`arquivo fora da pasta de prints (ou numa pasta de sessão/perfil); ${gravar ? "grave" : "leia"} só dentro dela`),
    { code: FORA },
  );
  if (typeof arg !== "string" || !arg || typeof pasta !== "string" || !pasta) throw recusa();
  let raiz;
  try { raiz = realpathSync.native(pasta); } catch { throw recusa(); }
  const real = caminhoReal(resolve(process.cwd(), arg));
  if (!real || !real.startsWith(raiz + sep)) throw recusa();
  const primeira = real.slice(raiz.length + 1).split(sep)[0].toLowerCase();
  if (PROIBIDAS.includes(primeira)) throw recusa();
  return real;
}
