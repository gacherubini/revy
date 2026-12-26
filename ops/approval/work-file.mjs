// Is the file in the routine's work folder (the worktree and the data the engine left for it)? It is what it can read and publish without
// asking. `~`, `..` and symbolic links are resolved on disk: where the file is counts, not its name.
import { closeSync, lstatSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const SEGREDO = /^(\.env(\.(?!(example|sample|template)$).*)?|\.git|\.ssh|\.gnupg|\.aws|\.azure|\.docker|\.kube|\.claude.*|\.config|\.netrc|\.npmrc|\.pypirc|\.pgpass|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|p12|pfx|jks|keystore))$/i;
/** Does some part of the path usually keep a password or key? */
export const temSegredo = (caminho) => String(caminho).split(/[\\/]/).some((x) => SEGREDO.test(x));

const real = (p) => { try { return realpathSync.native(p); } catch { return null; } };
const dentro = (pasta, p) => p === pasta || p.startsWith(pasta.endsWith(sep) ? pasta : pasta + sep);

/**
 * Returns the function that says what a path is: "arquivo", "pasta", or null (outside, secret, does not exist, folder unknown).
 * `soLink`: null only for what is outside the `pastas`; an inside secret and the brain folder do not count.
 */
export function leitorDoTrabalho({ pastas = [], cwd = null, raiz = null } = {}, { soLink = false } = {}) {
  const brain = raiz ? real(raiz) : null;
  // The brain folder (or one above it) is never the work: the people, the accounts and what is private live there.
  const areas = cwd ? pastas.map(real).filter((p) => p && !(!soLink && raiz && (!brain || dentro(p, brain)))) : [];
  return (caminho) => {
    if (!areas.length || !caminho || caminho.startsWith("~")) return null;
    const p = real(resolve(cwd, caminho)), area = p && areas.find((a) => dentro(a, p));
    if (!area || (!soLink && temSegredo(relative(area, p)))) return null;
    try { const s = statSync(p); return s.isFile() ? "arquivo" : s.isDirectory() ? "pasta" : soLink ? "outro" : null; } catch { return null; }
  };
}

/** Does the path lead outside the work, or to a secret of it? What does not exist yet counts by the folder it would be in. */
export function levaParaFora(caminho, trabalho, leitor) {
  if (!caminho) return false;
  let p = resolve(trabalho.cwd, caminho), n = 0;
  for (; n < 64; n++) {
    try { lstatSync(p); break; } catch (e) {
      if (e.code === "ENAMETOOLONG") return false; // nobody opens one of those names
      if (e.code !== "ENOENT" && e.code !== "ENOTDIR") return true;
      p = dirname(p);
    }
  }
  return leitor(n ? p : caminho) === null;
}

/** Does some link inside the folder lead outside? It is what `grep -R` and `rg --follow` follow. `grandeDemais`: the answer when the folder is too big to look at. */
export function temLinkParaFora(pasta, trabalho, leitor, grandeDemais) {
  const vistas = new Set(), fila = [resolve(trabalho.cwd, pasta)];
  let entradas = 0;
  while (fila.length) {
    const p = real(fila.pop());
    if (!p || vistas.has(p)) continue;
    vistas.add(p);
    let lista;
    try { lista = readdirSync(p, { withFileTypes: true }); } catch { continue; }
    if ((entradas += lista.length) > 50_000) return grandeDemais;
    for (const x of lista) {
      const filho = join(p, x.name);
      if (x.isSymbolicLink() && leitor(filho) === null) return true;
      if (x.isDirectory() || x.isSymbolicLink()) fila.push(filho);
    }
  }
  return false;
}

// The format of the most common tokens and keys, the address with password and a .env line. Every repetition has a limit: the text may come from a third party.
const TOKEN = new RegExp([String.raw`gh[pousr]_[A-Za-z0-9]{20}|github_pat_\w{20}|glpat-[\w-]{20}|\bnpm_[A-Za-z0-9]{36}|\bhf_[A-Za-z0-9]{30}`, String.raw`\bsk-(?=[\w-]{0,60}\d)[\w-]{20}|\b[sr]k_(live|test)_\w{10}`,
  String.raw`\bA(KIA|SIA)[0-9A-Z]{16}|\bAIza[\w-]{35}|\bxox[a-z]-[\w-]{10}|\beyJ[\w-]{10,300}\.eyJ[\w-]{10}`, String.raw`-----BEGIN [A-Z ]{0,40}PRIVATE KEY`, String.raw`\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s\/:@]{1,100}:[^\s\/@]{8,200}@`, String.raw`\b[A-Z][A-Z0-9_]{0,60}(TOKEN|SECRET|SEGREDO|PASSWORD|SENHA|KEY)[A-Z0-9_]{0,20}=['\"]?(?=\S{0,60}\d)[^\s'\"]{12}`].join("|"));
export const temToken = (texto) => TOKEN.test(texto);

/** Does the file to be published have something shaped like a token or key? What cannot be read counts as yes. */
export function arquivoComToken(caminho, cwd) {
  let fd;
  try {
    fd = openSync(resolve(cwd, caminho), "r");
    const b = Buffer.alloc(Math.min(statSync(resolve(cwd, caminho)).size, 8 * 1024 * 1024));
    return temToken(b.toString("latin1", 0, readSync(fd, b, 0, b.length, 0)));
  } catch { return true; } finally { if (fd !== undefined) closeSync(fd); }
}
