// Mode B rules not depending on Electron, to test with node --test.
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, posix, win32 } from "node:path";
import { bashDoMinGit } from "./caminhos.mjs";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The first-opening form. Returns { ok, erros: { field: sentence } }.
export function conferirPrimeiraAbertura({ nome, email, pasta } = {}) {
  const erros = {};
  if (!String(nome ?? "").trim()) erros.nome = "Diga seu nome: ele vai nos registros do Revy Agents.";
  if (!EMAIL.test(String(email ?? "").trim())) erros.email = "Confira o e-mail.";
  const p = String(pasta ?? "").trim();
  if (!p || !(isAbsolute(p) || win32.isAbsolute(p))) erros.pasta = "Escolha uma pasta do computador.";
  return { ok: Object.keys(erros).length === 0, erros };
}

// `base`: Documents on Windows. On Mac, the person's folder: Documents asks macOS permission (which returns each version, without
// paid signature) and tends to go to iCloud, which does not suit a git repository in use.
export const pastaPadrao = (base) => join(base, "Revy");

export function trocarPortaDaUrl(url, porta) {
  const u = new URL(url);
  u.port = String(porta);
  return u.toString();
}

// The .env ports, checked each opening: another program may have taken one since last time.
export async function portasParaSubir(env, { livre }) {
  const usadas = [];
  const mudancas = {};
  const escolher = async (variavel, padrao) => {
    let porta = Number(env[variavel]) || padrao;
    const original = porta;
    while (usadas.includes(porta) || !(await livre(porta))) porta++;
    usadas.push(porta);
    if (porta !== original || !env[variavel]) mudancas[variavel] = String(porta);
    return porta;
  };
  const portas = { painel: await escolher("PAINEL_PORT", 8787), gateway: await escolher("BRAIN_GATEWAY_PORTA", 18800), banco: await escolher("BRAIN_DB_PORTA", 5434) };
  // The apps port (site/servidor/porta-dos-apps.mjs) is the dashboard's + 1 and only goes to .env when that one has an owner.
  const apps = Number(env.PAINEL_APPS_PORT) || portas.painel + 1;
  let livreParaApps = apps;
  while (usadas.includes(livreParaApps) || !(await livre(livreParaApps))) livreParaApps++;
  if (livreParaApps !== apps) mudancas.PAINEL_APPS_PORT = String(livreParaApps);
  if (mudancas.BRAIN_DB_PORTA && env.BRAIN_DB_URL) mudancas.BRAIN_DB_URL = trocarPortaDaUrl(env.BRAIN_DB_URL, portas.banco);
  return { portas, mudancas };
}

// The same line the scheduled task runs: so the dashboard's `servico.mjs parar/reiniciar` finds the process.
export function comandoDoServico(nome, { node, motor, workspace }) {
  return [node, [join(motor, "ops", "operacao", "servico.mjs"), "rodar", nome, "--raiz", workspace]];
}

// PATH without another Unix-for-Windows folders (Git with "Unix tools", MSYS2, Cygwin). Tools there use another version
// of the same DLL and die when the app bash calls them: an outside cygpath silenced the whole gateway (24 Dec 2026).
const DLL_DO_UNIX = ["msys-2.0.dll", "cygwin1.dll"];
export const semOutroUnix = (path, existe = existsSync) => path.split(";").filter((p) => !DLL_DO_UNIX.some((d) => existe(win32.join(p.replaceAll('"', ""), d)))).join(";");

// The children environment. The app runs as Node (ELECTRON_RUN_AS_NODE) and its copy called node.exe comes before
// all in PATH, with MinGit's git and bash. No BRAIN_RAIZ/BRAIN_PERFIL from outside: the workspace is the app's.
// `gh`, `ghConfig`, `navegadores` (Developer): the gh the app downloads, its login and QA's Chromium, in data folder.
// `pgDump`: the installer's pg_dump, for the daily backup (ops/operacao/backup.mjs).
// `perfilNavegador`: the Chromium profile agents open on the person's screen (ops/conexoes/navegador-local.mjs), also there.
// On Mac bash is the system's, and an app opened by Finder only inherits the minimum PATH: Homebrew folders go at end.
export function ambienteDosServicos(base, { node, motor, workspace, mingit, runtime, claude, bin, gh, ghConfig, navegadores, perfilNavegador, pgDump }, plataforma = process.platform) {
  const mac = plataforma === "darwin";
  const env = Object.fromEntries(Object.entries(base).filter(([k]) => !["BRAIN_RAIZ", "BRAIN_PERFIL", "BRAIN_CONFIG", "BRAIN_CONFIG_GERAR", "ELECTRON_NO_ATTACH_CONSOLE"].includes(k)));
  const chaves = Object.keys(env).filter((k) => k.toUpperCase() === "PATH");
  const atual = chaves.map((k) => env[k]).find(Boolean) ?? "";
  for (const k of chaves) delete env[k];
  if (mac) {
    const pastas = [posix.dirname(node), bin, gh, posix.join(mingit, "bin"), ...(atual || "/usr/bin:/bin:/usr/sbin:/sbin").split(":"), "/opt/homebrew/bin", "/usr/local/bin"];
    env.PATH = [...new Set(pastas.filter(Boolean))].join(":");
    env.LANG ||= "en_US.UTF-8"; // without it terminal programs treat accents as garbage
    env.OPENCLAW_DISABLE_BONJOUR = "1"; // announcing the gateway on network would make macOS ask local network access; here all is 127.0.0.1
  }
  const bash = mac ? null : bashDoMinGit(mingit);
  // Path is Windows's (";"): the node.exe folder by Windows dirname, which also understands "/".
  if (!mac) env.Path = [win32.dirname(node), bin, gh, join(mingit, "cmd"), join(mingit, "usr", "bin"), semOutroUnix(atual)].filter(Boolean).join(";");
  return {
    ...env,
    ELECTRON_RUN_AS_NODE: "1",
    BRAIN_SUPERVISOR: "desktop",
    BRAIN_MOTOR: motor,
    BRAIN_WORKSPACE: workspace,
    BRAIN_RUNTIME: runtime,
    ...(bash && { BRAIN_BASH: bash, CLAUDE_CODE_GIT_BASH_PATH: bash }),
    CLAUDE_BIN: claude,
    ...(ghConfig && { GH_CONFIG_DIR: ghConfig }),
    ...(navegadores && { PLAYWRIGHT_BROWSERS_PATH: navegadores }),
    ...(pgDump && { BRAIN_PG_DUMP: pgDump }),
    ...(perfilNavegador && { BRAIN_NAVEGADOR_PERFIL: perfilNavegador }),
  };
}

// Processes the app opened, from Win32_Process or Mac list (processos-mac.mjs), in the same fields ({ ProcessId, ExecutablePath, CommandLine }): its node.exe,
// its MinGit bash and git, what runs from data folder (Claude Code, OpenClaw) and what runs an app engine script
// with the app's `--raiz <workspace>` (`servico.mjs rodar`, even if node.exe moved in an update). The
// sweep catches what taskkill /T misses and what remained from a local mode that did not shut down. Postgres stays out
// (stops by pg_ctl). Without `node` (tests with system node), no node enters only by executable: it would be the whole
// computer's. The command line only counts with engine AND workspace together: the repo engine, in development, is
// the same another programmer dashboard may be using with another root.
export function processosDoApp(lista, { node, mingit, dados, motor, workspace }) {
  const norm = (p) => String(p ?? "").replaceAll("/", "\\").replaceAll('"', "").toLowerCase();
  const dentro = (caminho, pasta) => pasta && caminho.startsWith(norm(pasta).replace(/\\?$/, "\\"));
  const doMotorDoApp = (linha) => {
    if (!motor || !workspace) return false;
    const raiz = /--raiz\s+(.+?)\s*$/.exec(linha)?.[1];
    return linha.includes(norm(motor).replace(/\\?$/, "\\")) && raiz !== undefined && raiz.replace(/\\$/, "") === norm(workspace).replace(/\\$/, "");
  };
  return lista.filter((p) => {
    const exe = norm(p.ExecutablePath);
    if (/\\(postgres|pg_ctl)(\.exe)?$/.test(exe)) return false;
    if (exe && ((node && exe === norm(node)) || dentro(exe, mingit) || dentro(exe, dados))) return true;
    return doMotorDoApp(norm(p.CommandLine));
  }).map((p) => p.ProcessId);
}

// Who holds the dashboard port ({ ProcessId, Name, ExecutablePath, CommandLine } or null): "livre", "app" (an orphan
// dashboard of the app itself, may die) or "outro" (outside program: clear error, never kill).
export function donoDaPorta(dono, identidade) {
  if (!dono?.ProcessId) return "livre";
  return processosDoApp([dono], identidade).length ? "app" : "outro";
}

// npm and npx for who calls them by name (OpenClaw gateway installs plugins with `npm.cmd`; bash, with `npm`): the
// app node running the npm that comes inside it. Returns { file: content } for the data bin/ folder.
export function atalhosDoNpm({ node, npm }, plataforma = process.platform) {
  if (plataforma === "darwin") {
    const aspas = (p) => `'${p.replaceAll("'", "'\\''")}'`;
    const texto = (cli) => `#!/bin/sh\nexport ELECTRON_RUN_AS_NODE=1\nexec ${aspas(node)} ${aspas(cli)} "$@"\n`;
    return { npm: texto(npm), npx: texto(posix.join(posix.dirname(npm), "npx-cli.js")) };
  }
  const npx = join(dirname(npm), "npx-cli.js");
  const barra = (p) => p.replaceAll("\\", "/");
  return {
    "npm.cmd": `@"${node}" "${npm}" %*\r\n`,
    "npx.cmd": `@"${node}" "${npx}" %*\r\n`,
    npm: `#!/bin/sh\nexec "${barra(node)}" "${barra(npm)}" "$@"\n`,
    npx: `#!/bin/sh\nexec "${barra(node)}" "${barra(npx)}" "$@"\n`,
  };
}

// Mode B "Switch mode…": turns off services and database (same as Quit's), writes `modo: null` and shows the mode
// choice. The local address leaves too, so nothing opens a port nobody listens on; workspace and owner stay.
export async function trocarDeModo({ desligar, gravar, abrirModo, log = () => {} }) {
  try { await desligar(); } catch (e) { log(`trocar de modo: ${e.message}`); }
  gravar({ modo: null, endereco: null });
  abrirModo();
}

// Chose "on this computer" again: with last workspace up (owner stored, cliente.json and .env in folder), reconnects
// without preparing; else the first-opening screen. `existe` is existsSync (injected in tests).
export function voltaAoLocal({ workspace, dono } = {}, existe) {
  if (typeof workspace !== "string" || !workspace || typeof dono !== "string" || !dono) return "preparar";
  return existe(join(workspace, "config", "cliente.json")) && existe(join(workspace, ".env")) ? "religar" : "preparar";
}
