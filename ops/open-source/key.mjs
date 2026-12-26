// The key of an open source agent: a GitHub token that only reaches its repository, and can comment there but not change code or
// merge. It lives in estado/conexoes (0600) and only the dashboard reads it: it never goes to the model, to a log or to a screen.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { erro, gravarAtomico, ID_CONTA, lerJson } from "../common/util.mjs";
import { repoValido } from "../pipeline/config.mjs";

const TOKEN = /^github_pat_\w{20,300}$/;
const API = "https://api.github.com", TIMEOUT_MS = 20_000, NO_COMMIT = "0".repeat(40);

function fileOf(raiz, agent) {
  if (!ID_CONTA.test(agent)) throw erro(400, "Agente inválido.");
  return join(raiz, "estado", "conexoes", `open-source-${agent}.json`);
}

/** The token, or null: without the file, or with a file that isn't right. */
export function readKey(raiz, agent) {
  let token = null;
  try { token = lerJson(fileOf(raiz, agent))?.token; } catch { /* unreadable is the same as absent */ }
  return typeof token === "string" && TOKEN.test(token) ? token : null;
}
export const removeKey = (raiz, agent) => rmSync(fileOf(raiz, agent), { force: true });

/** The GitHub account behind a token. The agent tells its own messages from the owner's by it, so it has to be the owner's account. */
export async function loginOfKey(token, fetchImpl = fetch) {
  let r;
  try { r = await fetchImpl(`${API}/user`, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/vnd.github+json", "user-agent": "revy-agents", authorization: `Bearer ${token}` } }); } catch { throw erro(502, "O GitHub não respondeu. Tente de novo."); }
  // Only 401 says that the key is bad: 403 is also how GitHub asks to slow down.
  if (r.status === 401) { await r.body?.cancel().catch(() => {}); return null; }
  let login = null;
  try { login = r.status === 200 ? (await r.json())?.login : null; } catch { /* cut answer */ }
  if (typeof login !== "string" || !login) throw erro(502, "O GitHub não respondeu. Tente de novo.");
  return login;
}

/**
 * Saves a token after proving what it reaches. The proofs create nothing: they send data that GitHub refuses anyway, and only the
 * reason matters (403: no permission; 422: the permission is there and the data is bad). `login`: the owner's GitHub account.
 */
export async function saveKey(raiz, agent, { repo, token, login, fetchImpl = fetch }) {
  const file = fileOf(raiz, agent), slug = repoValido(repo), key = typeof token === "string" ? token.trim() : "";
  if (!slug) throw erro(400, "O repositório do agente de código aberto deve ser dono/nome.");
  if (!TOKEN.test(key)) throw erro(400, "Cole um token do tipo fine-grained do GitHub, que começa com github_pat_.");
  async function status(method, path, body) {
    let r;
    try {
      r = await fetchImpl(`${API}${path}`, { method, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/vnd.github+json", "user-agent": "revy-agents", authorization: `Bearer ${key}` }, ...(body && { body: JSON.stringify(body) }) });
    } catch { throw erro(502, "O GitHub não respondeu. Tente de novo."); }
    await r.body?.cancel().catch(() => {});
    return r.status;
  }
  if (typeof login !== "string" || !login) throw erro(409, "Conecte o GitHub do Revy antes de colar o token.");
  if ((await loginOfKey(key, fetchImpl))?.toLowerCase() !== login.toLowerCase()) throw erro(400, "Esse token é de outra conta do GitHub. Crie na conta que cuida do projeto.");
  if (await status("GET", `/repos/${slug}`) !== 200) throw erro(400, "Esse token não alcança o repositório do agente.");
  if (await status("POST", `/repos/${slug}/issues/1/comments`, { body: "" }) === 403) throw erro(400, "Falta permissão de escrita em Issues e Pull requests nesse token.");
  if (await status("POST", `/repos/${slug}/git/refs`, { ref: "refs/heads/revy-key-check", sha: NO_COMMIT }) !== 403) throw erro(400, "Esse token pode mexer no código. Crie outro com Contents só de leitura.");
  gravarAtomico(file, JSON.stringify({ token: key }), 0o600);
}
