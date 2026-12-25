// Secret mask for what goes to the screen and the database (live steps). Two filters: the values in the
// workspace .env (8+ characters) and what acharSegredos (ops/empresa/git-sync.mjs) recognizes.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { acharSegredos } from "../empresa/git-sync.mjs";
import { raizDoWorkspace } from "./raizes.mjs";

export const MASCARA = "•••";
const MINIMO = 8;
// Variable names that look like a secret. AUTH does not catch AUTHOR (GIT_AUTHOR_NAME is a person's name, not a secret).
const NOME_SECRETO = /KEY|TOKEN|SECRET|SEGREDO|PASS|SENHA|CHAVE|AUTH(?!OR)|COOKIE|CREDENTIAL/i;
// A URL may embed user and password, or a token in the path (webhook) or query. Just a site's address, with none of
// that (GITHUB_SERVER_URL=https://github.com, the dashboard at http://127.0.0.1:8789), is not a secret: masked, every
// link to the site turned into "•••/path".
const soEndereco = (v) => {
  try {
    const u = new URL(v);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password && /^\/?$/.test(u.pathname) && !u.search && !u.hash && !v.includes("@");
  } catch { return false; }
};
const ehSegredo = (nome, valor) => NOME_SECRETO.test(nome) || (/_URL$/i.test(nome) && !soEndereco(valor));
const cache = new Map(); // caminho -> { mtime, valores }

function valoresDe(texto) {
  const valores = [];
  for (const linha of texto.split(/\r?\n/)) {
    const m = linha.match(/^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*(.*)$/);
    if (!m || linha.trimStart().startsWith("#")) continue;
    let v = m[2].trim();
    if (/^(".*"|'.*')$/.test(v)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "").trim(); // comment at end of line, only on an unquoted value
    if (v.length >= MINIMO && ehSegredo(m[1], v)) valores.push(v);
  }
  return [...new Set(valores)];
}

// .env values with 8+ characters, only from keys with a secret-like name (or _URL that is not just a site's address), unquoted. Missing file: []. Reread when mtime changes.
export function segredosDoEnv(caminho) {
  try {
    const mtime = statSync(caminho).mtimeMs;
    const guardado = cache.get(caminho);
    if (guardado?.mtime === mtime) return guardado.valores;
    const valores = valoresDe(readFileSync(caminho, "utf8"));
    cache.set(caminho, { mtime, valores });
    return valores;
  } catch {
    cache.delete(caminho);
    return [];
  }
}

// Values (8+ characters) of the process environment variables whose name looks like a secret.
export function segredosDoProcesso(ambiente = process.env) {
  return [...new Set(Object.entries(ambiente).filter(([k, v]) => typeof v === "string" && v.length >= MINIMO && ehSegredo(k, v)).map(([, v]) => v))];
}

const envDoWorkspace = () => join(raizDoWorkspace(), ".env");

// Default list for whoever records a step or returns a reply: workspace .env + process environment.
export function segredosPadrao() {
  return [...new Set([...segredosDoEnv(envDoWorkspace()), ...segredosDoProcesso()])];
}

const CHAVE_PRIVADA = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;

// acharSegredos only gives the line and the type, not the position: the whole flagged line becomes •••.
export function mascarar(texto, segredos = []) {
  let saida = String(texto ?? "").replace(CHAVE_PRIVADA, MASCARA);
  // Each secret also in its JSON-escaped form (quotes and backslashes), as it comes out of a JSON.stringify.
  const formas = new Set();
  for (const s of segredos) {
    if (typeof s !== "string" || s.length < MINIMO) continue;
    formas.add(s);
    const json = JSON.stringify(s).slice(1, -1);
    if (json !== s) formas.add(json);
  }
  // Longest first: a secret that contains another leaves no remainder.
  for (const s of [...formas].sort((a, b) => b.length - a.length)) saida = saida.split(s).join(MASCARA);
  const achadas = new Set(acharSegredos(saida).map((a) => a.linha));
  if (!achadas.size) return saida;
  return saida.split(/(\r?\n)/).map((parte, i) => (i % 2 === 0 && achadas.has(i / 2 + 1) ? MASCARA : parte)).join("");
}
