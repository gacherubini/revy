// Hook decision for the event routine (PR review with nobody watching), with no effect on import: decides each Bash command with
// `classificar` (routine-gh.mjs). Reading passes; what the rule denies exits with 2; what it says to ask opens a routine request
// and waits for the owner's "yes" in the same registry as the other hooks.
// Usage: node routine-hook.mjs --raiz <dir> --entrada <person> --sessao <uuid> --cron <id> --cwd <dir> [--cabeca <dir>] [--repo <slug> --pr <n>]
// Everything comes from the command line (built by permissions.mjs), never from the hook JSON: the PR target and the read folders
// cannot be chosen by third-party text. Fail-closed: denying is exiting with 2 and the reason on stderr; exception, unreadable
// input, database down or a missing argument also deny.
import { existsSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { ACOES_DO_GH, classificar, lerShell } from "./routine-gh.mjs";
import { repoValido } from "../pipeline/config.mjs";

const MAX_COMANDO = 500;
const MAX_ACAO = 80;
const GENERICO = "Você quer deixar a rotina rodar este comando?";

// The command and the action come from third-party text (PR, comment): no control, no bidi, no invisible characters, and short.
const SUJO_ESPACO = /[\p{Cc}\p{Zl}\p{Zp}]+/gu;
const SUJO_CALADO = /[\p{Cf}]/gu; // bidi, zero-width and the like
export const limpar = (s, max) => {
  // A line break becomes " ⏎ ": two command lines cannot look like a single command on the card.
  const t = String(s ?? "").replace(/\r?\n/g, " ⏎ ").replace(SUJO_CALADO, "").replace(SUJO_ESPACO, " ").replace(/ {2,}/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

// Is every simple command in the text `gh`? Only then does the card talk about GitHub.
function ehGh(comando) {
  try { const cs = lerShell(comando); return cs.length > 0 && cs.every((c) => c.palavras[0]?.valor === "gh"); } catch { return false; }
}

// The "yes" card: title, where and the raw command (cut and cleaned). `acao` comes from the classifier.
export function cartaoDoComando(comando, { acao } = {}) {
  const gh = ehGh(comando);
  const a = limpar(acao, MAX_ACAO);
  return {
    titulo: gh && ACOES_DO_GH.has(a) ? `Você quer ${a} no GitHub?` : GENERICO,
    onde: gh ? "GitHub · rotina" : "Rotina · comando",
    detalhes: [["Comando", limpar(comando, MAX_COMANDO)]],
  };
}

// The decision on a command. `esperar` asks and waits for the "yes" (injectable in tests). `conferir`: should a read that would pass straight
// ask? Only with the agent turned on (autonomy.mjs, leituraPergunta). Returns { passa, motivo? }.
export async function decidirComando({ comando, alvo = null, pastas = [], cwd = null, sessao = null, cron, esperar, conferir = null }) {
  const c = classificar(comando, alvo, { pastas, cwd });
  if (c.decisao === "passa" && !(await conferir?.(comando))) return { passa: true };
  if (c.decisao === "negar") return { passa: false, motivo: `Negado: ${c.motivo}` };
  // The card shows the whole command or nothing: the owner does not approve what they did not see.
  if (comando.length > MAX_COMANDO) return { passa: false, motivo: `Negado: comando longo demais para pedir o sim (mais de ${MAX_COMANDO} caracteres).` };
  // session and routine go into the request hash: the yes of one run does not release the same command in another.
  return esperar({ tool: "github__comando", params: { comando, sessao, cron }, sim: cartaoDoComando(comando, c), cron });
}

// `--name value` in pairs, without repeats and without a value that looks like another option.
const CHAVES = new Set(["raiz", "entrada", "sessao", "cron", "cwd", "cabeca", "repo", "pr"]);
export function lerArgumentos(lista) {
  const r = {};
  for (let i = 0; i < lista.length; i += 2) {
    const k = /^--([a-z]+)$/.exec(lista[i])?.[1], v = lista[i + 1];
    if (!k || !CHAVES.has(k)) return { erro: "argumento do hook inesperado." };
    if (typeof v !== "string" || v === "" || v.startsWith("--")) return { erro: `falta o valor de --${k}.` };
    if (k in r) return { erro: `--${k} repetido.` };
    r[k] = v;
  }
  return { valores: r };
}

// Read folder: absolute, existing and without `..`.
export const pastaValida = (p) => typeof p === "string" && isAbsolute(p) && !p.split(/[\\/]/).includes("..") && existsSync(p) && statSync(p).isDirectory();

// PR target: both or neither; repo in the usual format and an integer greater than zero.
export function alvoDe({ repo, pr }) {
  if (repo === undefined && pr === undefined) return { alvo: null };
  if (repo === undefined || pr === undefined) return { erro: "--repo e --pr vão juntos." };
  const slug = repoValido(repo);
  if (!slug || !/^[1-9]\d{0,9}$/.test(pr)) return { erro: "--repo ou --pr inválido." };
  return { alvo: { slug, numero: Number(pr) } };
}

