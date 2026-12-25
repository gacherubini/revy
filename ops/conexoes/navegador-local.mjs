// The PC browser in the desktop app (local mode, BRAIN_SUPERVISOR=desktop). On the VPS Chromium is the one of the service
// <prefix>navegador (ops/operacao/navegador-vps.mjs); on the person's PC this service does not exist. Here Playwright's
// Chromium opens on their screen, with a persistent profile in the app data folder (BRAIN_NAVEGADOR_PERFIL): they sign into an
// account once (LinkedIn, for example) and the agents use the same session. Claude Code and OpenClaw use the same Chromium.
//
// Playwright MCP connects by --cdp-endpoint to a doorman of this process (loopback, free port). The doorman only acts when the
// MCP connects, that is, on the first browser action of the turn: downloads Chromium if missing (only once), opens Chromium if
// closed and returns its websocket. Nothing opens on the screen of whoever did not ask for a browser, and the window the person closed
// opens again on the next action. Chromium goes out detached and survives the end of the turn; the app closes it on shutdown (it is a
// program of its data folder: processosDoApp, desktop/local/logica-local.mjs).
//
// Run as a script it is the `navegador` MCP of Claude Code in the app (configMcp, ops/claude-code/navegadores.mjs): starts the doorman
// and Playwright MCP's cli.js with the received arguments. OpenClaw's is ops/conexoes/navegador-mcp.mjs (BRAIN_NAVEGADOR=local).
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { raizDoMotor } from "../comum/raizes.mjs";

// The engine runs inside the desktop app (the app puts this in every service's environment: ambienteDosServicos).
export const noApp = (env = process.env) => env.BRAIN_SUPERVISOR === "desktop";

// OpenClaw cuts the MCP call at 60 s (PRAZO_MCP_MS): waiting for the download plus opening Chromium fits in that.
export const ESPERA_DOWNLOAD_MS = 35_000;
export const ESPERA_ABRIR_MS = 20_000;
export const PRAZO_CDP_MS = ESPERA_DOWNLOAD_MS + ESPERA_ABRIR_MS + 5_000;

export const AVISO_BAIXANDO = "Baixando o navegador, uma vez só (uns 150 MB). Ainda não terminou: tente de novo em um minuto.";
export const AVISO_SEM_DOWNLOAD = "Não consegui baixar o navegador. Confira a internet e peça de novo; se continuar, feche e abra o app.";
export const AVISO_NAO_ABRIU = "O navegador não abriu. Feche a janela dele, se estiver aberta, e peça de novo; se continuar, feche e abra o app.";

const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Port 0: Chromium picks a free one and writes it to DevToolsActivePort, in the profile folder. So the port is always this
// profile's, never another program's (a Chrome with debugging on 9222, for example).
export function argsDoChromium(perfil) {
  return [`--user-data-dir=${perfil}`, "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "about:blank"];
}

// Playwright MCP arguments to connect to the doorman.
export const argsDoCdp = (url) => ["--cdp-endpoint", url, "--cdp-timeout", String(PRAZO_CDP_MS)];

// DevToolsActivePort: port on line 1, browser websocket path on line 2. Missing or strange file: null.
export function portaAtiva(perfil) {
  try {
    const [porta, caminho = ""] = readFileSync(join(perfil, "DevToolsActivePort"), "utf8").split(/\r?\n/);
    const n = Number(porta);
    return /^\d+$/.test(porta) && n > 0 && n < 65536 && /^\/devtools\/browser\/[\w-]+$/.test(caminho) ? { porta: n, caminho } : null;
  } catch { return null; }
}

// This profile's Chromium, up: the /json/version of the file's port, with the file's websocket (another program that
// took the port after Chromium went down does not count). Returns the JSON or null.
export async function chromiumVivo(perfil, { buscar = fetch } = {}) {
  const a = portaAtiva(perfil);
  if (!a) return null;
  try {
    const r = await buscar(`http://127.0.0.1:${a.porta}/json/version`, { signal: AbortSignal.timeout(1500) });
    if (!r.ok) return null;
    const json = await r.json();
    return json?.webSocketDebuggerUrl === `ws://127.0.0.1:${a.porta}${a.caminho}` ? json : null;
  } catch { return null; }
}

// Ready = the executable and the marker Playwright writes at the end of the install, in the chromium-<version> folder (a download
// cut midway leaves the executable without the marker).
export function chromiumInstalado(executavel) {
  if (!existsSync(executavel)) return false;
  for (let d = dirname(executavel); d !== dirname(d); d = dirname(d)) {
    if (/^chromium-\d+$/.test(basename(d))) return existsSync(join(d, "INSTALLATION_COMPLETE"));
  }
  return true;
}

// The last output line that says something (stack trace ones, "at ...", are left out).
const ultimaLinha = (arquivo) => {
  try { return readFileSync(arquivo, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^at\s/.test(l)).at(-1)?.slice(0, 200) ?? ""; } catch { return ""; }
};

// Downloads only the windowed Chromium (without QA's headless shell) with the engine's Playwright, into the PLAYWRIGHT_BROWSERS_PATH of the
// environment (the app data folder). Detached and with output to a file: goes on if the MCP exits midway (end of turn), and two
// downloads at once wait for each other (Playwright's own lock). Returns the end promise: { ok } or { erro }.
export function baixarChromium({ env = process.env, node = process.execPath, cli = join(raizDoMotor(), "node_modules", "playwright", "cli.js"), gerar = spawn, temporaria = tmpdir() } = {}) {
  const log = join(temporaria, `brain-navegador-download-${process.pid}.log`);
  const fd = openSync(log, "w");
  let filho;
  try { filho = gerar(node, [cli, "install", "--no-shell", "chromium"], { env, detached: true, stdio: ["ignore", fd, fd], windowsHide: true }); }
  finally { closeSync(fd); }
  filho.unref?.();
  return new Promise((ok) => {
    filho.on("error", (e) => ok({ erro: e.message }));
    filho.on("exit", (c) => {
      const erro = c === 0 ? null : ultimaLinha(log) || `saiu com ${c}`;
      rmSync(log, { force: true });
      ok(erro ? { erro } : { ok: true });
    });
  });
}

// Opens Chromium detached: it is not a child tied to the MCP, which exits at the end of the turn. The old file goes first, so the wait
// only sees the new port.
export function abrirChromium({ executavel, perfil, gerar = spawn }) {
  mkdirSync(perfil, { recursive: true });
  rmSync(join(perfil, "DevToolsActivePort"), { force: true });
  const filho = gerar(executavel, argsDoChromium(perfil), { detached: true, stdio: "ignore" });
  filho.on("error", () => {});
  filho.unref?.();
}

// garantir(): the /json/version JSON of the profile's Chromium, after downloading (if missing) and opening (if closed). Failure throws
// with the sentence for the person. One download and one opening at a time in this process. A failed download is reported once, on the
// call following its end; the next one downloads again.
export function criarGarantia({ perfil, executavel, instalado = chromiumInstalado, baixar, abrir = abrirChromium, buscar = fetch, esperaDownload = ESPERA_DOWNLOAD_MS, esperaAbrir = ESPERA_ABRIR_MS, intervalo = 250, log = (m) => console.error(m) }) {
  let download = null, abrindo = null;
  async function instalar() {
    if (instalado(executavel)) return;
    download ??= baixar();
    let relogio;
    const r = await Promise.race([download, new Promise((ok) => { relogio = setTimeout(() => ok(null), esperaDownload); })]).finally(() => clearTimeout(relogio));
    if (r === null) throw new Error(AVISO_BAIXANDO);
    if (!r?.ok || !instalado(executavel)) {
      download = null;
      log(`navegador: o download falhou: ${r?.erro ?? "sem o marcador de instalação"}`);
      throw new Error(AVISO_SEM_DOWNLOAD);
    }
  }
  return async function garantir() {
    const vivo = await chromiumVivo(perfil, { buscar });
    if (vivo) return vivo;
    await instalar();
    abrindo ??= (async () => {
      abrir({ executavel, perfil });
      for (const fim = Date.now() + esperaAbrir; Date.now() < fim;) {
        await dormir(intervalo);
        const v = await chromiumVivo(perfil, { buscar });
        if (v) return v;
      }
      throw new Error(AVISO_NAO_ABRIU);
    })().finally(() => { abrindo = null; });
    return abrindo;
  };
}

// The doorman: only GET /json/version, only with a loopback Host (a page does not get here by DNS rebinding). Failure becomes a
// websocket to the doorman itself, which answers 503 with the sentence: Playwright puts the refusal body in the error, and so the
// sentence reaches the agent. Returns { url, porta, fechar }.
export function iniciarPorteiro({ garantir }) {
  const avisos = new Map();
  let n = 0;
  const servidor = createServer(async (req, res) => {
    const porta = servidor.address().port;
    if (![`127.0.0.1:${porta}`, `localhost:${porta}`].includes(req.headers.host ?? "")) return res.writeHead(403).end();
    if (req.method !== "GET" || !/^\/json\/version\/?$/.test(req.url ?? "")) return res.writeHead(404).end();
    let ws;
    try { ws = (await garantir()).webSocketDebuggerUrl; } catch (e) {
      const id = String(++n);
      avisos.set(id, e?.message || AVISO_NAO_ABRIU);
      ws = `ws://127.0.0.1:${porta}/aviso/${id}`;
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ webSocketDebuggerUrl: ws }));
  });
  servidor.on("upgrade", (req, socket) => {
    const id = /^\/aviso\/(\d+)$/.exec(req.url ?? "")?.[1];
    const corpo = Buffer.from((id && avisos.get(id)) || AVISO_NAO_ABRIU);
    if (id) avisos.delete(id);
    socket.end(Buffer.concat([Buffer.from(`HTTP/1.1 503 Service Unavailable\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${corpo.length}\r\nConnection: close\r\n\r\n`), corpo]));
  });
  return new Promise((ok, falha) => {
    servidor.once("error", falha);
    servidor.listen(0, "127.0.0.1", () => {
      const { port } = servidor.address();
      ok({ url: `http://127.0.0.1:${port}`, porta: port, fechar: () => new Promise((f) => servidor.close(() => f())) });
    });
  });
}

// The profile's doorman with the engine's Playwright Chromium. playwright-core reads PLAYWRIGHT_BROWSERS_PATH on load: that is
// why the import is inside here, with the process environment already ready.
export async function porteiroDoPerfil({ perfil, env = process.env }) {
  if (typeof perfil !== "string" || !isAbsolute(perfil)) throw new Error("BRAIN_NAVEGADOR_PERFIL precisa ser um caminho absoluto");
  const { chromium } = await import("playwright-core");
  const garantir = criarGarantia({ perfil, executavel: chromium.executablePath(), baixar: () => baixarChromium({ env }) });
  return iniciarPorteiro({ garantir });
}

async function principal() {
  const perfil = process.env.BRAIN_NAVEGADOR_PERFIL?.trim();
  const { url } = await porteiroDoPerfil({ perfil });
  const cli = join(raizDoMotor(), "node_modules", "@playwright", "mcp", "cli.js");
  const filho = spawn(process.execPath, [cli, ...argsDoCdp(url), ...process.argv.slice(2)], { stdio: "inherit", env: process.env });
  filho.on("error", () => { console.error("Navegador indisponível"); process.exit(1); });
  filho.on("exit", (codigo, sinal) => process.exit(codigo ?? (sinal ? 1 : 0)));
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => filho.kill(s));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  principal().catch((e) => { console.error(`navegador local: ${e?.message ?? e}`); process.exit(1); });
}
