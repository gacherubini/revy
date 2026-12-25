// State of `claude` on the VPS for the selector dot: logged in / login expired / binary missing.
// Source: `claude auth status` (JSON with loggedIn and loginExpiresAt, checked in --help 2.1.332). Any doubt counts as "expired".
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// CLAUDE_BIN rules. Without it, the official installer (~/.local/bin/claude) before PATH: the dashboard unit in systemd
// does not have ~/.local/bin on PATH (seen on the VPS on 30 Nov 2026), and the dashboard would find Claude Code "missing".
export const BINARIO = (env = process.env, { home = homedir(), existe = existsSync } = {}) => {
  const fixo = env.CLAUDE_BIN?.trim();
  if (fixo) return fixo;
  const oficial = join(home, ".local", "bin", "claude").replace(/\\/g, "/");
  return existe(oficial) ? oficial : "claude";
};
const DICA_LOGIN_VPS = "Login expirou: rode /login na VPS.";
const DICA_AUSENTE_VPS = "O binário claude não está instalado na VPS (instale o Claude Code oficial).";
// Desktop app (BRAIN_SUPERVISOR=desktop): there is no VPS or terminal; the login and Claude Code come from the app itself.
export const DICA_LOGIN_APP = 'Entre no Claude: abra o menu do Revy Agents, escolha "Configuração" e depois o passo Claude.';
const DICA_AUSENTE_APP = "O Claude Code ainda não foi baixado: feche o Revy Agents pelo ícone perto do relógio (Sair) e abra de novo.";
// In the container (docs/docker.md) Claude Code is downloaded on every start where it is missing, and the login is through the dashboard.
const DICA_LOGIN_DOCKER = "Entre na sua conta do Claude em Configuração.";
const DICA_AUSENTE_DOCKER = "O Claude ainda está sendo baixado. Se não chegar em alguns minutos: docker compose restart revy.";
const doApp = (ambiente) => ambiente.BRAIN_SUPERVISOR === "desktop";
const TEMPO = 8000;

// Runs the binary and collects stdout; never throws for a non-zero status, only for failing to start.
// `env` is only the caller's extra (the account folder), on top of the dashboard environment. `ambiente`, when given, is the
// child's whole environment, with nothing from the dashboard (the call that spends a model uses the allowlist).
export function executarSimples(bin, args, { tempo = TEMPO, env, ambiente, cwd } = {}) {
  return new Promise((ok, falha) => {
    let filho, saida = "", venceu = false;
    // With an account folder, a dashboard CLAUDE_CODE_OAUTH_TOKEN would beat the folder: `auth status` would say logged in without being.
    const comPainel = env && { ...process.env, ...env };
    if (comPainel?.CLAUDE_CONFIG_DIR && !Object.hasOwn(env, "CLAUDE_CODE_OAUTH_TOKEN")) delete comPainel.CLAUDE_CODE_OAUTH_TOKEN;
    try { filho = spawn(bin, args, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true, shell: false, ...(cwd && { cwd }), ...(ambiente ? { env: ambiente } : comPainel && { env: comPainel }) }); } catch (e) { return falha(e); }
    const relogio = setTimeout(() => { venceu = true; filho.kill(); }, tempo);
    filho.stdout.on("data", (p) => { if (saida.length < 65536) saida += p; });
    filho.on("error", (e) => { clearTimeout(relogio); falha(e); });
    filho.on("close", (status) => { clearTimeout(relogio); ok({ status, stdout: saida, ...(venceu && { timeout: true }) }); });
  });
}

// The running version ("2.1.332 (Claude Code)" -> "2.1.332"). The sandbox only holds for the verified version:
// the VPS claude updates itself, and a version that ignores a settings key would run the tests without a box.
export async function versaoDoClaude({ executar = executarSimples, bin = BINARIO() } = {}) {
  try {
    const r = await executar(bin, ["--version"]);
    if (r.status !== 0) return null;
    return /^(\d+\.\d+\.\d+)\b/.exec(String(r.stdout).trim())?.[1] ?? null;
  } catch {
    return null;
  }
}

export async function estadoDoClaude({ executar = executarSimples, bin = BINARIO(), agora = Date.now(), env, ambiente = process.env, home = homedir(), existe = existsSync } = {}) {
  const [DICA_LOGIN, DICA_AUSENTE] = doApp(ambiente) ? [DICA_LOGIN_APP, DICA_AUSENTE_APP]
    : ambiente.BRAIN_SUPERVISOR === "docker" ? [DICA_LOGIN_DOCKER, DICA_AUSENTE_DOCKER]
      : [DICA_LOGIN_VPS, DICA_AUSENTE_VPS];
  let r;
  try { r = await executar(bin, ["auth", "status", "--json"], { env }); }
  catch (e) { return e?.code === "ENOENT" ? { estado: "ausente", dica: DICA_AUSENTE } : { estado: "expirou", dica: DICA_LOGIN }; }
  let info;
  try { info = JSON.parse(r.stdout); } catch { return { estado: "expirou", dica: DICA_LOGIN }; }
  if (info?.loggedIn !== true) {
    // `nunca`: without the login file, there is nothing to have expired; the screen says "not signed in yet". The state is still "expirou",
    // which is what everyone reads to know this account does not respond.
    const pasta = env?.CLAUDE_CONFIG_DIR || ambiente.CLAUDE_CONFIG_DIR || join(home, ".claude");
    const nunca = info?.loggedIn === false && !existe(join(pasta, ".credentials.json"));
    return { estado: "expirou", dica: DICA_LOGIN, ...(nunca && { nunca }) };
  }
  if (info.loginExpiresAt !== undefined) {
    const vence = Date.parse(info.loginExpiresAt);
    if (!Number.isFinite(vence) || vence <= agora) return { estado: "expirou", dica: DICA_LOGIN };
  }
  return { estado: "logado", dica: "" };
}
