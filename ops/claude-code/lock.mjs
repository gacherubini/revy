// Lock of the read-only repos (config/cliente.json, repos.soLeitura) and of push in general. Two layers use this file: the PreToolUse
// hook (lock-hook.mjs) and, underneath, the deny rules (permissions.mjs). The clone also has an invalid pushurl (repos.mjs),
// and the read-only session does not even have Bash (execution.mjs: --tools Read,Glob,Grep); released, the hook gets --escrita.
// The list comes from the server in the hook command (--so-leitura), never from the hook input or a file the model reaches.
// Conservative on purpose: when in doubt, refuse. The server is the one who pushes the conversation branch, never Claude.
import { spawnSync } from "node:child_process";
import { citaSoLeitura, pastaSoLeitura, remotoSoLeitura } from "./read-only.mjs";

// The path (clone or worktree) belongs to a read-only repo: a piece of the path is its folder name.
export const ehSoLeitura = (caminho, soLeitura = []) => pastaSoLeitura(caminho, soLeitura) !== null;

// Commit message text may mention "push" or "gh": it goes before the search.
export const semMensagens = (c) => c.replace(/(?:-m|--message(?:=|\s+)|-F)\s*(?:"[^"]*"|'[^']*')/g, " ");

// The command plus what comes wrapped in it: $(...), `...`, bash -c "...", eval "...".
export function expandir(comando) {
  const todos = new Set([comando]);
  const fila = [comando];
  const embrulhos = [/\$\(([^()]*)\)/g, /`([^`]*)`/g, /\b(?:ba|z|da)?sh\s+(?:-\w+\s+)*-c\s+(["'])([\s\S]*?)\1/g, /\beval\s+(["'])([\s\S]*?)\1/g];
  while (fila.length && todos.size < 50) {
    const atual = fila.shift();
    for (const re of embrulhos) for (const m of atual.matchAll(re)) {
      const dentro = m[m.length - 1];
      if (dentro && !todos.has(dentro)) { todos.add(dentro); fila.push(dentro); }
    }
  }
  return [...todos];
}

export const PUSH = /(^|[^\w.-])git(?:\.exe)?(?![\w-])[^\n;&|]*?(?<![\w-])(?:push|send-pack)(?![\w-])/;
const GH = /(^|[\s;&|(`"'=])gh(?:\.exe)?(\s|$)/g;
const GH_PERIGOSO = /(^|[\s;&|(`"'=])gh(?:\.exe)?\s+(?:pr\s+merge|repo\s+(?:delete|archive)|release\s+delete)\b/;
const HTTP_GITHUB = /\b(?:curl|wget|http|https)\b[^\n;&|]*api\.github\.com/i;
export const GIT_ALTERA_REMOTO = /(^|[^\w.-])git(?:\.exe)?(?![\w-])[^\n;&|]*?(?:\bremote\s+(?:add|set-url|rename|remove|rm)\b|\bconfig\b[^\n;&|]*(?:pushurl|remote\.|url\.))/i;
// Flags that make git write a file (git log --output=x) or run an external program: never.
export const GIT_GRAVA = /(^|[^\w.-])git(?:\.exe)?(?![\w-])[^\n;&|]*?\s(?:--output(?:=|\s|$)|--ext-diff|--textconv|-o(?:\s|$))/;
const GH_LEITURA = /^gh(?:\.exe)?\s+pr\s+(?:view|list|diff|checks|status)(?:\s|$)/;

// `escrita`: the server started the read-only repo session with writing released by the owner (--escrita mark in the hook command,
// which comes from --settings and the model does not write). Without it, no Bash there. `soLeitura`: the client list (empty: only the push
// and gh lock applies).
export function analisar(comando, { cwd = "", remoto = "", escrita = false, soLeitura = [] } = {}) {
  const pastaUB = ehSoLeitura(cwd, soLeitura) || remotoSoLeitura(remoto, soLeitura) !== null;
  if (pastaUB && escrita !== true) return { bloqueado: true, motivo: "este repo é só leitura: nenhum comando Bash é permitido ali." };
  const texto = String(comando ?? "");
  const partes = expandir(texto).map(semMensagens);
  // Released, the work passes, but gh, GitHub API and remote stay forbidden as in any mention of a read-only repo.
  const noUB = pastaUB || citaSoLeitura(texto, soLeitura);
  const algum = (re) => partes.some((p) => re.test(p));
  if (algum(PUSH)) return { bloqueado: true, motivo: noUB ? "git push é proibido no repo só leitura." : "git push não é do Claude: o servidor empurra a branch da conversa." };
  if (algum(GIT_GRAVA)) return { bloqueado: true, motivo: "git com --output, --ext-diff, --textconv ou -o grava arquivo ou roda programa externo: não." };
  if (algum(GH_PERIGOSO)) return { bloqueado: true, motivo: "merge de PR e apagar repositório não são permitidos." };
  if (noUB) {
    if (partes.some((p) => /(^|[\s;&|(`"'=])gh(?:\.exe)?(\s|$)/.test(p))) return { bloqueado: true, motivo: "gh é proibido no repo só leitura (sem gh pr/api/issue/repo)." };
    if (algum(HTTP_GITHUB)) return { bloqueado: true, motivo: "chamada à API do GitHub é proibida no repo só leitura." };
    if (algum(GIT_ALTERA_REMOTO)) return { bloqueado: true, motivo: "o remoto do repo só leitura não pode ser mexido (push desligado)." };
  }
  // gh only reads PRs. Quotes, variable and substitution in git/gh pass (owner's decision, 30 Nov 2026): a hidden push
  // (git pu''sh) is not caught here; what stops it is that the session reaches no credential (environment without token and without ~/.config/gh
  // in the restricted session of the read-only repo).
  for (const p of partes) {
    for (const m of p.matchAll(GH)) if (!GH_LEITURA.test(p.slice(m.index + m[1].length))) return { bloqueado: true, motivo: "gh só pode ler PR (gh pr view/list/diff/checks/status); escrita é do servidor." };
  }
  return { bloqueado: false, motivo: "" };
}

// Remote of the clone at `cwd`; empty if it is not a repository or git fails.
export function remotoDe(cwd) {
  if (!cwd) return "";
  try {
    const r = spawnSync("git", ["-C", cwd, "remote", "get-url", "origin"], { encoding: "utf8", timeout: 2000 });
    return r.status === 0 ? r.stdout.trim() : "";
  } catch { return ""; }
}
