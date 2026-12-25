// Read-only repos (config/cliente.json, `repos.soLeitura`): third-party repos the owner reads in chat without ever pushing.
// Push disabled in the clone (invalid pushurl), no gh, no GitHub API, untouchable remote, fetch done by the server before
// each message and writing only through the released flow of the cycle. Empty list (the default): no repo gets this treatment.
// No dependencies: the hook (trava-hook.mjs) loads this file in a separate process, on every command.

// Same format as the pipeline's `repoValido`: GitHub owner, slash, name not starting with "-" and without "..".
const SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._][A-Za-z0-9._-]*$/;
export const slugValido = (s) => typeof s === "string" && SLUG.test(s) && !s.includes("..") && s.split("/")[1] !== ".";

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const baixo = (s) => String(s ?? "").trim().toLowerCase();

// Only the valid slugs of the list, without repeats (case-insensitive).
export function listaSoLeitura(lista) {
  const vistos = new Set();
  return (Array.isArray(lista) ? lista : []).filter((s) => slugValido(s) && !vistos.has(baixo(s)) && vistos.add(baixo(s)));
}

// The local folder of a read-only repo in ~/repos is its name (the usual rule of the ordinary conversation).
export const nomeDaPasta = (slug) => String(slug).split("/")[1];

// The list slug that is `slug` (the list's spelling), or null.
export const slugSoLeitura = (slug, lista) => listaSoLeitura(lista).find((s) => baixo(s) === baixo(slug)) ?? null;

// The list slug whose folder is a piece of `caminho` (clone or worktree in .worktrees/<name>/<id>), or null.
export function pastaSoLeitura(caminho, lista) {
  const partes = String(caminho ?? "").split(/[\\/]+/).map(baixo);
  return listaSoLeitura(lista).find((s) => partes.includes(baixo(nomeDaPasta(s)))) ?? null;
}

// The list slug the remote cites (`owner/name` or `owner:name`, anywhere in the URL), or null.
export function remotoSoLeitura(remoto, lista) {
  const url = String(remoto ?? "");
  return listaSoLeitura(lista).find((s) => { const [d, n] = s.split("/"); return new RegExp(`${escapar(d)}[/:]${escapar(n)}`, "i").test(url); }) ?? null;
}

// Does the text cite the name of some read-only repo (conservative: any piece, no boundary).
export const citaSoLeitura = (texto, lista) => listaSoLeitura(lista).some((s) => baixo(texto).includes(baixo(nomeDaPasta(s))));

// The read-only repo's https URL: the only push destination of the released flow and the only remote accepted in the server fetch.
export const urlSoLeitura = (slug) => `https://github.com/${slug}.git`;
export const urlEhDe = (url, slug) => slugValido(slug) && new RegExp(`^https://github\\.com/${escapar(slug)}(?:\\.git)?/?$`, "i").test(String(url ?? ""));

// Hook argument: the server builds `--so-leitura a/b,c/d` in the command that goes in --settings, and the model does not write the
// --settings. A valid slug has no quote, space, `$` or backtick, so it goes between double quotes without escaping.
export const argumentoDoHook = (lista) => { const l = listaSoLeitura(lista); return l.length ? ` --so-leitura "${l.join(",")}"` : ""; };
export function lerArgumentoDoHook(argv) {
  const i = argv.indexOf("--so-leitura");
  return i < 0 ? [] : listaSoLeitura(String(argv[i + 1] ?? "").split(","));
}
