// The owner's browser: Playwright MCP in extension mode, connected to their already logged-in Chrome.
// On the VPS there is no owner's Chrome: with BRAIN_NAVEGADOR=perfil the brain starts its own Chromium, with a persistent
// profile (logins are done once over noVNC) on the virtual screen :99 of the xvfb service.
// In the desktop app (BRAIN_NAVEGADOR=local, which the config generates by itself) Chromium is the app's, on the person's screen, through
// navegador-local.mjs's doorman: the same one Claude Code uses.
// In the container (BRAIN_NAVEGADOR=servico, ops/docker/entrada.mjs) it is the navegador service's Chromium, over CDP: the same as
// Claude Code's, so the person logs in only once, on the dashboard screen.
// The token the Chrome extension shows pins the connection approval. The owner pastes it in the dashboard
// (Navegador source) and it is kept in estado/conexoes/navegador.json (0600, outside git), keyed
// by profile: each owner has their own Chrome and own token. PLAYWRIGHT_MCP_EXTENSION_TOKEN
// in .env is the first owner's fallback, from before the dashboard.
//
// Run as a script it is the stdio adapter the gateway config points to: reads the token of
// BRAIN_PESSOA and starts the package's cli.js with it in the environment. So the generated config does not
// carry the secret.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { arquivoConexao, gravarConexao } from './mcp-login.mjs';
import { raizDoWorkspace, raizDoMotor } from "../comum/raizes.mjs";
import { lerCliente, pastaNavegador } from "../comum/cliente.mjs";
import { argsDoCdp, noApp, porteiroDoPerfil } from "./navegador-local.mjs";

const SLUG = /^[a-z][a-z0-9-]*$/;
export const TOKEN_NAVEGADOR = /^[A-Za-z0-9._~+/=-]{8,512}$/;
export const VARIAVEL_NAVEGADOR = 'PLAYWRIGHT_MCP_EXTENSION_TOKEN';
export const VARIAVEL_MODO = 'BRAIN_NAVEGADOR';
export const VARIAVEL_PERFIL = 'BRAIN_NAVEGADOR_PERFIL';
// The same screen as the xvfb service (ops/operacao/servico.mjs).
export const TELA_NAVEGADOR = ':99';
const modoPerfil = env => env[VARIAVEL_MODO]?.trim() === 'perfil';
const modoServico = env => env[VARIAVEL_MODO]?.trim() === 'servico';
// The port of ops/operacao/navegador-vps.mjs; in the container nobody else competes for it.
const CDP_DO_SERVICO = 'http://127.0.0.1:9222';
const modoLocal = env => env[VARIAVEL_MODO]?.trim() === 'local';
const arquivo = raiz => arquivoConexao(raiz, 'navegador');
// The extension shows the ready line for .env (`PLAYWRIGHT_MCP_EXTENSION_TOKEN=...`); whoever pastes the whole
// line sends the name along, and the extension refuses ("Invalid token provided"). Only the token stays.
export function limparTokenNavegador(texto) {
  if (typeof texto !== 'string') return '';
  return texto.trim().replace(/^export\s+/, '').replace(/^PLAYWRIGHT_MCP_EXTENSION_TOKEN\s*=\s*/, '').replace(/^(['"])(.*)\1$/, '$2').trim();
}

function lerTokens(raiz) {
  if (!existsSync(arquivo(raiz))) return {};
  try {
    const t = JSON.parse(readFileSync(arquivo(raiz), 'utf8'))?.tokens;
    return t && typeof t === 'object' && !Array.isArray(t) ? t : {};
  } catch { return {}; }
}
const perfil = p => { if (typeof p !== 'string' || !SLUG.test(p)) throw new Error('perfil inválido'); return p; };

export function lerTokenNavegador(raiz, pessoa) {
  const t = limparTokenNavegador(lerTokens(raiz)[perfil(pessoa)]);
  return typeof t === 'string' && TOKEN_NAVEGADOR.test(t) ? t : null;
}

export function gravarTokenNavegador(raiz, pessoa, token) {
  perfil(pessoa);
  token = limparTokenNavegador(token);
  if (typeof token !== 'string' || !TOKEN_NAVEGADOR.test(token)) throw new Error('token inválido');
  gravarConexao(raiz, 'navegador', { tokens: { ...lerTokens(raiz), [pessoa]: token } });
}

// Returns whether there was a token to delete. With nobody's token, the file disappears.
export function apagarTokenNavegador(raiz, pessoa) {
  const { [perfil(pessoa)]: tinha, ...resto } = lerTokens(raiz);
  if (tinha === undefined) return false;
  if (Object.keys(resto).length) gravarConexao(raiz, 'navegador', { tokens: resto });
  else rmSync(arquivo(raiz), { force: true });
  return true;
}

// { owner: 'painel' | 'env' | 'perfil' } for each owner with a token. An owner without a token is left out: without a token the
// extension asks for approval in Chrome on every connection, and over Telegram nobody is there to approve.
// Profile mode (BRAIN_NAVEGADOR=perfil): the browser is the brain's, without token; applies to the first owner.
// Desktop app ('local'): the first owner without a connected extension uses the app's Chromium, without token. The VPS profile does not apply there
// (there is no :99 screen).
export function navegadoresConfigurados(raiz, pessoas, env = process.env) {
  const donos = Object.keys(pessoas).sort().filter(p => pessoas[p]?.dono === true);
  const app = noApp(env);
  const modo = app ? null : modoPerfil(env) ? 'perfil' : modoServico(env) ? 'servico' : null;
  if (modo) return donos.length ? { [donos[0]]: modo } : {};
  const saida = {};
  for (const p of donos) {
    if (lerTokenNavegador(raiz, p)) saida[p] = 'painel';
    else if (p === donos[0] && env[VARIAVEL_NAVEGADOR]?.trim()) saida[p] = 'env';
  }
  if (app && donos.length && !saida[donos[0]]) saida[donos[0]] = 'local';
  return saida;
}

// Folder of Chromium's persistent profile: it keeps the logins, so it never sits inside the repository.
export function perfilNavegador(raiz, env = process.env, casa = homedir()) {
  const pasta = env[VARIAVEL_PERFIL]?.trim() || pastaNavegador(lerCliente(raiz), casa);
  // The child runs in <root>/privado/<owner>/arquivos: a relative path would fall inside the repository.
  if (!isAbsolute(pasta)) throw new Error(`${VARIAVEL_PERFIL} precisa ser um caminho absoluto`);
  const r = relative(resolve(raiz), resolve(pasta));
  const fora = r === '..' || r.startsWith('..' + sep) || isAbsolute(r);
  if (!fora) throw new Error('perfil do navegador não pode ficar dentro do repositório');
  return pasta;
}

const TRAVA = join(import.meta.dirname, 'navegador-trava.mjs');

// Temporary folder cap: past it, Playwright deletes the oldest files.
export const TETO_RASCUNHO_NAVEGADOR = 20 * 1024 * 1024;

// `cdp` (local mode): the address of navegador-local.mjs's doorman. `extras`: the arguments the config passed to the adapter
// (the blocked origins), at the end of the Playwright line. The dashboard lock goes in every mode, with or without them.
export function iniciarNavegador({ raiz, pessoa, env = process.env, cli = join(raizDoMotor(), 'node_modules/@playwright/mcp/cli.js'), stdio = 'inherit', temporaria = tmpdir(), cdp = null, extras = [] }) {
  const local = modoLocal(env), servico = modoServico(env);
  if (local && !cdp) throw new Error('modo local sem o endereço do porteiro');
  const proprio = local || servico || modoPerfil(env);
  // In perfil, local and servico modes there is no extension to approve: no token goes to the child.
  const token = proprio ? null : lerTokenNavegador(raiz, pessoa) ?? env[VARIAVEL_NAVEGADOR]?.trim();
  // OpenClaw does not send "roots" to the MCP: Playwright resolves a named file by the cwd. In the files folder
  // of whoever asked, the screenshot lands where the dashboard shows it, and not at the repository root (the brain folder).
  // The brain-tetos plugin names every screenshot and PDF (arquivoDoNavegador, ops/agente/passos.mjs).
  // What comes out unnamed is each page's snapshot (page-*.yml): it goes to the temporary folder, outside the
  // repository and capped, otherwise it fills the person's folder with each use.
  // Absolute path in the result: the agent copies it to MEDIA: instead of guessing the folder.
  const pasta = join(raiz, 'privado', perfil(pessoa), 'arquivos');
  const rascunho = join(temporaria, 'brain-navegador', pessoa);
  // prints/ receives the follow-up screenshot of each action with effect (arquivoDoNavegador).
  for (const p of [join(pasta, 'prints'), rascunho]) mkdirSync(p, { recursive: true });
  const real = realpathSync(pasta);
  const conexao = local ? argsDoCdp(cdp) : servico ? argsDoCdp(CDP_DO_SERVICO) : proprio ? ['--browser', 'chromium', '--user-data-dir', perfilNavegador(raiz, env)] : ['--extension'];
  const args = [cli, ...conexao, '--output-dir', realpathSync(rascunho), '--output-max-size', String(TETO_RASCUNHO_NAVEGADOR), '--file-paths', 'absolute', '--init-page', TRAVA, ...extras];
  const { [VARIAVEL_NAVEGADOR]: _, ...semToken } = env;
  const ambiente = local || servico ? semToken : proprio ? { ...semToken, DISPLAY: TELA_NAVEGADOR } : { ...env, ...(token ? { [VARIAVEL_NAVEGADOR]: token } : {}) };
  return spawn(process.execPath, args, { cwd: real, stdio, env: ambiente });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const raiz = raizDoWorkspace();
  // Local mode: the doorman stays in this process (its server keeps the process alive): it exits together with Playwright.
  const cdp = modoLocal(process.env) ? (await porteiroDoPerfil({ perfil: perfilNavegador(raiz, process.env) })).url : null;
  const filho = iniciarNavegador({ raiz, pessoa: process.env.BRAIN_PESSOA ?? '', cdp, extras: process.argv.slice(2) });
  filho.on('error', () => { console.error('Navegador indisponível'); process.exitCode = 1; if (cdp) process.exit(1); });
  filho.on('exit', (codigo, sinal) => { process.exitCode = codigo ?? (sinal ? 1 : 0); if (cdp) process.exit(process.exitCode); });
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => filho.kill(s));
}
