// The owner's git identity: every commit the server makes (Claude Code in the Chat and the brain's git-sync: Telegram, dashboard, timer) goes out
// as the owner, with no Claude or agent mark (spec of 30 Nov 2026). Per repo, because at Acme they commit with another email.
// config/identidade-git.json: { padrao: { nome, email }, repos: { "<owner>/<name>": { nome, email } } }.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const valida = (i) => i && typeof i.nome === "string" && i.nome.trim() && typeof i.email === "string" && /^[^\s@]+@[^\s@]+$/.test(i.email);

export function identidadeDe(raiz, slug) {
  let config;
  try { config = JSON.parse(readFileSync(join(raiz, "config", "identidade-git.json"), "utf8")); } catch { config = null; }
  if (!valida(config?.padrao)) throw new Error("identidade do git não configurada (config/identidade-git.json)");
  const alvo = String(slug ?? "").toLowerCase();
  const doRepo = Object.entries(config.repos ?? {}).find(([k]) => k.toLowerCase() === alvo)?.[1];
  const i = slug && valida(doRepo) ? doRepo : config.padrao;
  return { nome: i.nome.trim(), email: i.email.trim() };
}

export const ambienteDeAutor = ({ nome, email }) => ({ GIT_AUTHOR_NAME: nome, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: nome, GIT_COMMITTER_EMAIL: email });
