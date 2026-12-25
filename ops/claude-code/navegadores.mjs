// Browsers the dashboard's Claude Code may use (chat selector). Pure module: the caller injects env, platform and probe.
import { homedir } from "node:os";
import { join } from "node:path";
import { raizDoMotor, raizDoWorkspace } from "../comum/raizes.mjs";
import { lerCliente } from "../comum/cliente.mjs";
import { portaDoGateway } from "../comum/portas.mjs";
import { perfilNavegador } from "../conexoes/navegador-mcp.mjs";
import { noApp } from "../conexoes/navegador-local.mjs";
import { VARIAVEL_LIMPO } from "../conexoes/navegador-trava.mjs";
import { configDoGoogle } from "../../site/servidor/google-login.mjs";

export const NAVEGADORES = Object.freeze([
  Object.freeze({ id: "nenhum", nome: "nenhum" }),
  Object.freeze({ id: "vps-playwright", nome: "VPS · Playwright" }),
  Object.freeze({ id: "pc-playwright", nome: "PC · Playwright" }),
  Object.freeze({ id: "local-playwright", nome: "do app" }),
]);

// Where the engine runs decides the list and the default of every conversation (the selector left the Chat on 7 Dec 2026). On the VPS, the Chromium
// of the browser service and the PC's through the tunnel. In the desktop app (navegador-local.mjs) there is no VPS service or tunnel: the
// app's Chromium, which opens on the person's screen.
const DA_VPS = ["nenhum", "vps-playwright", "pc-playwright"];
const DO_APP = ["nenhum", "local-playwright"];
// The container runs the same VPS service; the PC tunnel, it does not.
const DO_CONTAINER = ["nenhum", "vps-playwright"];
const noContainer = (env) => env.BRAIN_SUPERVISOR === "docker";
export const navegadoresDoLugar = (env = process.env) => NAVEGADORES.filter((n) => (noApp(env) ? DO_APP : noContainer(env) ? DO_CONTAINER : DA_VPS).includes(n.id));
export const navegadorPadrao = (env = process.env) => (noApp(env) ? "local-playwright" : "vps-playwright");
// The choice saved in the conversation, if it holds where the engine runs; otherwise (nothing saved, or a choice from elsewhere) the default.
export const navegadorDaConversa = (guardado, env = process.env) => (navegadoresDoLugar(env).some((n) => n.id === guardado) ? guardado : navegadorPadrao(env));
// Opens on demand, at the first browser action (the navegador-local.mjs gatekeeper): there is no service to probe beforehand.
export const SOB_DEMANDA = "local-playwright";

const PORTA_PADRAO = 8931;
const PORTA_PAINEL_PADRAO = 8787;

const PORTA_CDP_PADRAO = 9222;

// A value outside 1024-65535 or not an integer goes back to the default.
function lerPorta(bruto, padrao) {
  bruto = String(bruto ?? "");
  if (!/^\d+$/.test(bruto)) return padrao;
  const n = Number(bruto);
  return n >= 1024 && n <= 65535 ? n : padrao;
}

// Local port of the tunnel that leads to the PC's browser.
export const portaDoPc = (env = process.env) => lerPorta(env.NAVEGADOR_PC_PORTA, PORTA_PADRAO);

// CDP port (loopback) of the VPS Chromium, kept by the <prefixoUnits>navegador service.
export const portaCdpVps = (env = process.env) => lerPorta(env.NAVEGADOR_VPS_CDP_PORTA, PORTA_CDP_PADRAO);

// The MCP Chromium runs outside the Claude Code sandbox: it blocks the dashboard (on this machine and the public domain), the gateway and noVNC.
// And the "Continue with Google" address: with the person's account open in it, it would be a way into the dashboard as them.
// Playwright matches the exact origin (scheme + host + port) and does not look at redirects: the complete lock is
// ops/conexoes/navegador-trava.mjs, which reads this same list and goes into every browser through argsDaTrava.
export function origensBloqueadas(env = process.env) {
  const painel = Number(env.PAINEL_PORT) || PORTA_PAINEL_PADRAO;
  return [...new Set([painel, portaDoGateway(env), 6080])]
    .flatMap(p => [`http://127.0.0.1:${p}`, `http://localhost:${p}`, `http://[::1]:${p}`, `http://0.0.0.0:${p}`])
    .concat(dominioDoPainel(env), configDoGoogle(env)?.entrada ?? []).join(";");
}
function dominioDoPainel(env) {
  const d = String(env.PAINEL_DOMINIO ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return d ? [`https://${d}`] : [];
}
export const argsDaTrava = (env = process.env, motor = raizDoMotor()) => ["--init-page", join(motor, "ops", "conexoes", "navegador-trava.mjs"), "--blocked-origins", origensBloqueadas(env)];

// MCP config (goes in --mcp-config) for the chosen browser; `nenhum` carries no MCP.
// `raiz` (workspace) only serves the app's: the default profile comes from cliente.json, and never lives inside the repository.
export function configMcp(id, { motor = raizDoMotor(), env = process.env, home = homedir(), node = process.execPath, raiz = raizDoWorkspace() } = {}) {
  if (id === "nenhum") return null;
  if (id === "vps-playwright") {
    return { mcpServers: { navegador: {
      command: node,
      args: [join(motor, "node_modules", "@playwright", "mcp", "cli.js"),
        // Chromium is external (browser service, on screen :99) and outlives the MCP.
        "--cdp-endpoint", `http://127.0.0.1:${portaCdpVps(env)}`,
        // Automatic captures and traces stay outside the worktree (Claude Code runs `git add -A` in it).
        "--output-dir", join(home, ".cache", "brain", "navegador-claude-code"),
        ...argsDaTrava(env, motor)],
    } } };
  }
  if (id === "pc-playwright") return { mcpServers: { navegador: { type: "http", url: `http://127.0.0.1:${portaDoPc(env)}/mcp` } } };
  if (id === "local-playwright") {
    // `claude` passes the MCP only the allowlist environment (ambiente.mjs): the profile and the Chromium folder go here.
    const navegadores = env.PLAYWRIGHT_BROWSERS_PATH?.trim();
    return { mcpServers: { navegador: {
      command: node,
      args: [join(motor, "ops", "conexoes", "navegador-local.mjs"),
        "--output-dir", join(home, ".cache", "brain", "navegador-claude-code"),
        ...argsDaTrava(env, motor)],
      env: { BRAIN_NAVEGADOR_PERFIL: perfilNavegador(raiz, env, home), ...(navegadores && { PLAYWRIGHT_BROWSERS_PATH: navegadores }) },
    } } };
  }
  throw new Error(`navegador desconhecido: ${id}`);
}

// Browser of the pipeline's QA stage (decision 2 of 10 Dec): the MCP launches its own Chromium, headless and without sandbox
// (the VPS AppArmor bars unprivileged userns, as in ops/operacao/navegador-vps.mjs). Never --cdp-endpoint: QA
// does not use the shared Chromium. A child of `claude`, it lives in the stage scope and dies with it. `perfil` is temporary
// (the caller deletes it at the end); `saida` receives the unnamed screenshots (with a name, the MCP writes at the workspace root).
export function configMcpDoQa({ saida, perfil, motor = raizDoMotor(), env = process.env, node = process.execPath }) {
  if (!saida || !perfil) throw new Error("configMcpDoQa precisa de saida e perfil");
  return { mcpServers: { navegador: {
    command: node,
    args: [join(motor, "node_modules", "@playwright", "mcp", "cli.js"),
      "--browser", "chromium", "--headless", "--no-sandbox",
      "--user-data-dir", perfil,
      "--output-dir", saida,
      ...argsDaTrava(env, motor)],
    env: { [VARIAVEL_LIMPO]: "1" },
  } } };
}

// Requests http://127.0.0.1:<port><path>; a network error or 1000 ms without a reply is down.
// By default any status counts as up; `soSucesso` requires 2xx.
// Connecting alone is not enough: with the PC off the network the VPS sshd may keep the -R listener open with nobody on the other side.
export async function sondarHttp(porta, { caminho = "/mcp", soSucesso = false } = {}) {
  try {
    const r = await fetch(`http://127.0.0.1:${porta}${caminho}`, { signal: AbortSignal.timeout(1000) });
    r.body?.cancel().catch(() => {});
    return soSucesso ? r.ok : true;
  } catch { return false; }
}

export async function disponiveis({ env = process.env, sondar = sondarHttp } = {}) {
  if (noApp(env)) return navegadoresDoLugar(env).map(({ id, nome }) => ({ id, nome, ok: true }));
  const [vpsOk, pcOk] = await Promise.all([
    sondar(portaCdpVps(env), { caminho: "/json/version", soSucesso: true }),
    sondar(portaDoPc(env)),
  ]);
  return navegadoresDoLugar(env).map(({ id, nome }) => {
    if (id === "vps-playwright" && !vpsOk) return { id, nome, ok: false, motivo: noContainer(env) ? "Navegador desligado. Se o .env do compose tem REVY_NAVEGADOR=0, tire a linha e rode docker compose up -d." : `Navegador da VPS desligado: ligue o serviço ${lerCliente().prefixoUnits}navegador.` };
    if (id === "pc-playwright" && !pcOk) return { id, nome, ok: false, motivo: "PC desconectado: rode o navegador-pc no Windows." };
    return { id, nome, ok: true };
  });
}
