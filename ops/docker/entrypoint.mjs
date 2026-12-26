#!/usr/bin/env node
// What the Revy image runs (Dockerfile, compose.yml; guide: docs/docker.md). Prepares the workspace with the installer's
// functions and keeps the services up with the desktop app supervisor: in the container there is no systemd.
//
//   revy subir                                  the image CMD: prepares what is missing, migrates the database and starts the services. Without
//                                               a command it shows the usage: `exec revy revy` would start everything a second time
//   revy entrar [--codigo]                      opens the dashboard without password, or gives another code to create the account (signin.mjs)
//   revy senha                                  changes the dashboard password, in the terminal
//   revy backup                                 makes a backup now, in /backups (on its own, one a day)
//   revy chave                                  shows the key that opens the backups
//   revy registro <service>                     the end of a service's log (gateway, painel, timer...)
//   revy terminal <ligar | desligar | on | off> the agents' shell in this container; applies after restarting
//   revy restaurar <file.gbb> [--substituir]    puts a backup from /backups in place; with Revy stopped
//   revy segredos                               the compose `preparar` service: creates the database password, once
//
// Starting again completes what is missing and regenerates nothing. REVY_DONO and REVY_SENHA only count the first time.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { criarSupervisor, SERVICOS_DO_APP } from "../../desktop/local/supervisor.mjs";
import { abrir, migrar, saude } from "../common/database.mjs";
import { arquivoConexao } from "../common/paths.mjs";
import { lerCliente } from "../common/client.mjs";
import { diaDe } from "../common/errors.mjs";
import { definirVariavel, lerVariaveis } from "../common/env-file.mjs";
import { ambienteComRaizes, raizDoMotor, raizDoWorkspace } from "../common/roots.mjs";
import { lerEscondido } from "../common/terminal.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { acessoDaUrl, configDoBackup, faltaBackupDeHoje, listarBackups, NOME_DUMP, restaurarBackup, rodadaDoBackup } from "../operations/backup.mjs";
import { ateDarCerto, dormirDeVerdade } from "../operations/install-common.mjs";
import { rodarNpm } from "../operations/install-runtime.mjs";
import { copiarModelo, donoDaInstalacao, garantirGit, identidadeDoGit, MODELO_WORKSPACE, prepararEnv, primeiroCommit, registrarDono } from "../operations/install-workspace.mjs";
import { PEDIDO_DE_REINICIO, PEDIDOS_DO_APP } from "../operations/service.mjs";
import { donoDe, lerPessoas } from "../people/person.mjs";
import { semConta, usuarioDaPessoa } from "../people/account.mjs";
import { definirSenha, lerSenhas, MIN_SENHA, pedirSenhaNova } from "../people/password.mjs";
import { CODIGO_MS, COMANDO, enderecoDoBilhete, enderecoDoCodigo, hashDaProva, limparDominio, normalizarCodigo, novoBilhete, novoCodigo } from "./signin.mjs";
import { configDoGoogle } from "../../site/server/google-login.mjs";
import { noIdioma } from "./language.mjs";
import { abrirGrupo, matarGrupo } from "./processes.mjs";

const SEGREDOS = "/segredos", BACKUPS = "/backups";
const PORTA_DO_PAINEL = 8787, PORTA_DOS_APPS = 8788; // inside the container; the outside ones are compose's REVY_PORTA and REVY_PORTA_APPS
const HORA_MS = 3_600_000;
const temWorkspace = (ws) => existsSync(join(ws, "config", "cliente.json"));

// ---- preparar ----

// 0644: Postgres reads this file as another user. The volume is only mounted in Revy containers.
export function criarSegredos(pasta = SEGREDOS) {
  const arquivo = join(pasta, "banco");
  if (existsSync(arquivo)) return;
  writeFileSync(arquivo, randomBytes(24).toString("hex"), { mode: 0o644, flag: "wx" });
  chmodSync(arquivo, 0o644);
}

const lerSenhaDoBanco = () => readFileSync(join(SEGREDOS, "banco"), "utf8").trim();

// The installation language: the already stored one, otherwise REVY_IDIOMA, otherwise the workspace template's.
export function idiomaDaInstalacao(ws, env = process.env) {
  if (temWorkspace(ws)) return lerCliente(ws).idioma;
  const pedido = env.REVY_IDIOMA?.trim();
  return ["pt", "en"].includes(pedido) ? pedido : lerCliente(MODELO_WORKSPACE).idioma;
}

// The owner's shell is born on (what it reaches: docs/docker.md) and only here, at creation: `revy terminal desligar` stays.
function criarCliente(ws, env) {
  const idioma = idiomaDaInstalacao(ws, env);
  const modelo = JSON.parse(readFileSync(join(MODELO_WORKSPACE, "config", "cliente.json"), "utf8"));
  mkdirSync(join(ws, "config"), { recursive: true });
  gravarAtomico(join(ws, "config", "cliente.json"), JSON.stringify({ ...modelo, idioma, terminal: true, ocultar: ["whatsapp"] }, null, 2) + "\n");
}

export function mudarTerminal(ws, pedido) {
  if (!["ligar", "desligar", "on", "off"].includes(pedido)) throw new Error("uso: revy terminal <ligar | desligar | on | off>");
  const arquivo = join(ws, "config", "cliente.json"), cliente = JSON.parse(readFileSync(arquivo, "utf8"));
  const ligado = ["ligar", "on"].includes(pedido);
  gravarAtomico(arquivo, JSON.stringify({ ...cliente, terminal: ligado }, null, 2) + "\n");
  return `terminal ${ligado ? "ligado" : "desligado"}; vale depois de: docker compose restart revy`;
}

// REVY_NAVEGADOR=0 turns off the virtual screen and its Chromium, for a machine with little memory.
const comNavegador = (env) => env.REVY_NAVEGADOR !== "0";

// The dashboard's Screen item follows the browser; the rest of what the person hid stays.
function mostrarTela(ws, sim) {
  const arquivo = join(ws, "config", "cliente.json"), cliente = JSON.parse(readFileSync(arquivo, "utf8"));
  const atual = cliente.ocultar ?? [];
  if (atual.includes("tela") !== sim) return;
  gravarAtomico(arquivo, JSON.stringify({ ...cliente, ocultar: sim ? atual.filter((x) => x !== "tela") : ["tela", ...atual] }, null, 2) + "\n");
}

// The demo owner is the story's (templates/demo). `nome` goes in the commits and becomes the dashboard user.
function quemEhODono(env, idioma) {
  if (env.REVY_DEMO === "1") return { nome: "Marina Duarte", dono: "marina", email: "marina@exemplo.com.br" };
  const nome = env.REVY_DONO?.trim() || (idioma === "en" ? "owner" : "dono"), dono = donoDaInstalacao({ dono: nome });
  return { nome, dono, email: env.REVY_EMAIL?.trim() || `${dono}@revy.local` };
}

const NOME_DE_DOMINIO = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

// { dominio, servico }: the internet address and who serves it in here, "tunel" (Cloudflare) or "dominio" (Caddy, with
// compose.dominio.yml). A domain without either belongs to someone with their own proxy on the machine.
export function enderecoPublico(env = process.env) {
  const dominio = limparDominio(env.REVY_DOMINIO);
  const tunel = Boolean(env.TUNNEL_TOKEN?.trim()), caddy = env.REVY_CADDY === "1";
  if (dominio && !NOME_DE_DOMINIO.test(dominio)) throw new Error("REVY_DOMINIO é só o nome, sem porta nem caminho, como painel.exemplo.com.br. Mude no .env e suba de novo.");
  if ((tunel || caddy) && !dominio) throw new Error("falta o REVY_DOMINIO, o endereço do painel na internet, como painel.exemplo.com.br. Ponha no .env e suba de novo.");
  if (tunel && caddy) throw new Error("TUNNEL_TOKEN e compose.dominio.yml ao mesmo tempo: escolha um dos dois. Com os dois, daria para entrar por fora da proteção do túnel.");
  return { dominio: dominio || null, servico: tunel ? "tunel" : caddy ? "dominio" : null };
}

// The own name of the apps the Developer makes: their code never runs on the dashboard address. REVY_DOMINIO_APPS counts; with this
// Caddy and without it, app.<domain>, only when that name already reaches this machine (sslip.io always does; on the person's domain,
// when it answers the same IP as the dashboard): a name without DNS would make Caddy request a certificate for nothing. null: the button says what is missing.
export async function dominioDosApps(env = process.env, { resolver = (nome) => lookup(nome, { all: true }), prazoMs = 5_000 } = {}) {
  const { dominio, servico } = enderecoPublico(env), pedido = limparDominio(env.REVY_DOMINIO_APPS);
  if (pedido) {
    if (!NOME_DE_DOMINIO.test(pedido)) throw new Error("REVY_DOMINIO_APPS é só o nome, sem porta nem caminho, como app.painel.exemplo.com.br. Mude no .env e suba de novo.");
    if (pedido === dominio) throw new Error("REVY_DOMINIO_APPS precisa ser outro endereço, diferente do REVY_DOMINIO. Mude no .env e suba de novo.");
    return pedido;
  }
  if (servico !== "dominio") return null;
  const nome = `app.${dominio}`;
  if (dominio.endsWith(".sslip.io")) return nome;
  const ips = async (n) => (await resolver(n)).map((x) => x.address);
  let relogio;
  const prazo = new Promise((_, nao) => { relogio = setTimeout(() => nao(new Error("sem resposta do DNS")), prazoMs); });
  try {
    const [painel, apps] = await Promise.race([Promise.all([ips(dominio), ips(nome)]), prazo]);
    return apps.length && apps.every((ip) => painel.includes(ip)) ? nome : null;
  } catch { return null; } finally { clearTimeout(relogio); }
}

// Without REVY_SENHA the installation is born with no password at all (primeiraEntrada). Returns the owner.
export async function prepararWorkspace(ws, { env = process.env, senhaDoBanco, resolver }) {
  const { dominio } = enderecoPublico(env), dosApps = await dominioDosApps(env, { resolver });
  const existente = temWorkspace(ws) ? donoDe(lerPessoas(ws)) : null;
  const faltaSenha = !existente || !Object.hasOwn(lerSenhas(ws), existente);
  const escolhida = env.REVY_SENHA || "";
  // Before creating anything: otherwise the second attempt would find a half installation.
  if (faltaSenha && escolhida && escolhida.length < MIN_SENHA) throw new Error(`REVY_SENHA precisa de pelo menos ${MIN_SENHA} caracteres. Mude no .env e suba de novo.`);

  const quem = quemEhODono(env, idiomaDaInstalacao(ws, env));
  if (!temWorkspace(ws)) criarCliente(ws, env);
  mostrarTela(ws, comNavegador(env));
  copiarModelo(ws);
  garantirGit(ws);
  const identidade = join(ws, "config", "identidade-git.json");
  if (!existsSync(identidade)) gravarAtomico(identidade, JSON.stringify({ padrao: { nome: quem.nome, email: quem.email }, repos: {} }, null, 2) + "\n");
  const dono = registrarDono(ws, existente ?? quem.dono);

  // The database password comes from the secrets volume, not .env: a restored backup brings the other machine's.
  definirVariavel(ws, "BRAIN_DB_SENHA", senhaDoBanco);
  definirVariavel(ws, "BRAIN_DB_URL", `postgres://brain:${senhaDoBanco}@banco:5432/brain`);
  definirVariavel(ws, "BRAIN_DB_PORTA", "5432");
  definirVariavel(ws, "PAINEL_PORT", String(PORTA_DO_PAINEL));
  definirVariavel(ws, "PAINEL_DOMINIO", dominio);
  definirVariavel(ws, "PAINEL_APPS_PORT", String(PORTA_DOS_APPS));
  definirVariavel(ws, "PAINEL_APPS_DOMINIO", dosApps);
  definirVariavel(ws, "BRAIN_NAVEGADOR", comNavegador(env) ? "servico" : null);
  definirVariavel(ws, "BACKUP_DESTINO", BACKUPS);
  if (!lerVariaveis(ws).BACKUP_CHAVE) definirVariavel(ws, "BACKUP_CHAVE", randomBytes(32).toString("base64"));
  await prepararEnv(ws, { livre: async () => true });
  primeiroCommit(ws, { identidade: await identidadeDoGit(ws, { terminal: false }) });

  if (faltaSenha && escolhida) definirSenha(ws, dono, escolhida);
  return dono;
}

// How the person signs in after this start: the log line and, only for the dashboard, the hash of what it carries. On this computer, an
// address that opens the dashboard while nobody has signed in; with an internet address, the code to create the account.
const PRIMEIRO_BILHETE_MS = 15 * 60_000;
export function primeiraEntrada(ws, { dono, dominio = null, porta = PORTA_DO_PAINEL, agora = Date.now(), google = Boolean(configDoGoogle()) }) {
  // Account created with Google: there is no password to remember. With Google turned off after that, sign in through the terminal.
  if (!semConta(ws) && !Object.hasOwn(lerSenhas(ws), dono)) return { linhas: [!google ? `para entrar: ${COMANDO}` : `para entrar, use o Continuar com Google em ${dominio ? `https://${dominio}` : `http://localhost:${porta}`}   (sem ele: ${COMANDO})`], provas: {} };
  if (!semConta(ws)) return { linhas: [`usuário: ${usuarioDaPessoa(ws, dono)}`, "senha: a que você já tem (para trocar: docker compose exec revy revy senha)"], provas: {} };
  if (dominio) {
    const codigo = novoCodigo();
    return { linhas: [`crie a sua conta: ${enderecoDoCodigo(`https://${dominio}`, codigo)}   (vale 24 horas; para outro: ${COMANDO} --codigo)`], provas: { REVY_CODIGO_INICIAL: `${hashDaProva(normalizarCodigo(codigo))}.${agora + CODIGO_MS}` } };
  }
  if (existsSync(arquivoConexao(ws, "sessoes-painel"))) return { linhas: [`para entrar: ${COMANDO}`], provas: {} };
  const bilhete = novoBilhete();
  return { linhas: [`para entrar, abra: ${enderecoDoBilhete(`http://localhost:${porta}`, bilhete)}   (vale uma vez, por 15 minutos; depois: ${COMANDO})`], provas: { REVY_BILHETE_INICIAL: `${hashDaProva(bilhete)}.${agora + PRIMEIRO_BILHETE_MS}` } };
}

// The gh login is git's (the Developer's, through the dashboard). In home, and not in the image: the server git ignores the
// system configuration (ops/claude-code/safe-git.mjs), and the backup does not bring .gitconfig.
export function ligarGitAoGithub(casa) {
  const r = spawnSync("git", ["config", "--file", join(casa, ".gitconfig"), "--replace-all", "credential.https://github.com.helper", "!gh auth git-credential", "gh auth git-credential"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`não gravei o .gitconfig: ${r.stderr?.trim() || r.error?.code}`);
}

// compose's depends_on waits for the database on `up`, but not when Docker restarts the containers on its own.
async function abrirBanco(ws) {
  const banco = abrir(lerVariaveis(ws).BRAIN_DB_URL);
  if (await ateDarCerto(() => saude(banco), { limiteMs: 90_000, passoMs: 1_000, dormir: dormirDeVerdade })) return banco;
  await banco.fechar().catch(() => {});
  throw new Error("o banco não respondeu em 90 s: veja docker compose logs banco");
}

async function semear(ws, banco, log) {
  if (existsSync(join(ws, "config", "demo.json"))) return;
  const { semearDemo } = await import("../operations/demo.mjs");
  // A real installation someone started with REVY_DEMO=1 is refused by the seeder: it starts as it was.
  try { await semearDemo(ws, { banco }); log("demo: a Duarte Contabilidade está pronta"); } catch (e) { log(`demo: ${e.message}`); }
}

// Claude Code does not go in the image: it is not ours to redistribute. Downloads in the background, at a fixed version, to home. It is some
// 170 MB, and a network drop midway is common (22 Dec 2026, on Windows): retries by itself, ever more spaced, until it works.
export const ESPERAS_DO_CLAUDE_MS = [10_000, 60_000, 5 * 60_000, 15 * 60_000];
export async function instalarClaude({ casa, motor, log, npm = rodarNpm, dormir = dormirDeVerdade }) {
  const versao = JSON.parse(readFileSync(join(motor, "package.json"), "utf8")).brain.claudeCode;
  const pasta = join(casa, ".local", "share", "claude-code"), pacote = join(pasta, "node_modules", "@anthropic-ai", "claude-code");
  const lerPacote = () => { try { return JSON.parse(readFileSync(join(pacote, "package.json"), "utf8")); } catch { return null; } };
  const atalho = join(casa, ".local", "bin", "claude");
  if (lerPacote()?.version === versao && existsSync(atalho)) return;
  log("Claude: baixando (só na primeira vez); o resto já funciona");
  mkdirSync(pasta, { recursive: true });
  const executar = (cmd, args, opcoes) => new Promise((ok) => {
    const p = spawn(cmd, args, { ...opcoes, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    p.stderr.on("data", (d) => { stderr = (stderr + d).slice(-4000); });
    p.on("error", (e) => ok({ status: 1, stdout: "", stderr: e.message }));
    p.on("close", (status) => ok({ status, stdout: "", stderr }));
  });
  let bin;
  for (let n = 1; ; n++) {
    const r = await npm(["install", "--prefix", pasta, "--no-fund", "--no-audit", "--save-exact", `@anthropic-ai/claude-code@${versao}`], { cwd: pasta, executar });
    bin = lerPacote()?.bin?.claude;
    if (r.status === 0 && bin) break;
    // The reason is the first line of the error that says something: around it npm puts code, folder, command and where it saved the log.
    const motivo = String(r.stderr ?? "").split("\n").map((l) => l.replace(/^npm (error|ERR!)\s*/, "").trim()).find((l) => l && !/^(code|path|command|errno|syscall|signal)\b|complete log of this run/.test(l)) ?? "sem detalhe";
    const espera = ESPERAS_DO_CLAUDE_MS[Math.min(n, ESPERAS_DO_CLAUDE_MS.length) - 1];
    log(`Claude: o download não terminou; tento de novo sozinho em ${espera < 60_000 ? `${espera / 1000} s` : `${espera / 60_000} min`}. Se continuar, confira a internet e se há 1 GB livre no disco (${motivo})`);
    await dormir(espera);
  }
  mkdirSync(dirname(atalho), { recursive: true });
  rmSync(atalho, { force: true });
  symlinkSync(join(pacote, bin), atalho);
  log("Claude: pronto; entre na sua conta em Configuração");
}

// ---- services ----

export const SERVICOS_DO_CONTAINER = ({ ws, servico = null, navegador = false }) => [
  ...SERVICOS_DO_APP,
  ...(navegador ? ["xvfb", "novnc", "navegador"].map((nome) => ({ nome, sempre: true })) : []),
  ...(servico ? [{ nome: servico, sempre: true }] : []),
  {
    nome: "backup", aCadaMs: HORA_MS, atrasoMs: HORA_MS / 6, limiteMs: HORA_MS,
    se: () => faltaBackupDeHoje(configDoBackup({ ...lerVariaveis(ws), BRAIN_PERFIL: lerCliente(ws).perfil ?? "" })),
  },
];

// Whoever has the tunnel token serves at the dashboard address: only its service receives it, not the agents' shell. The dashboard always
// carries both proofs, even if empty: so the workspace .env cannot put others.
export function ambienteDosServicos(base, { ws, casa, motor = raizDoMotor(), nome, provas = {} }) {
  const { REVY_SENHA: _, TUNNEL_TOKEN, ...env } = base;
  return { ...ambienteComRaizes(ws, { env, motor }), ...(nome === "tunel" && { TUNNEL_TOKEN }), ...(nome === "painel" && { REVY_BILHETE_INICIAL: "", REVY_CODIGO_INICIAL: "", ...provas }), PATH: `${join(casa, ".local", "bin")}:${base.PATH}`, BRAIN_SUPERVISOR: "docker" };
}

// What the engine left in estado/servicos-pedidos (service.mjs): <name>.reiniciar and <name>, to start.
// The restart one only leaves the folder after served, because that is how the requester knows it is done.
export async function atenderPedidos(ws, supervisor) {
  const pasta = join(ws, PEDIDOS_DO_APP);
  let nomes;
  try { nomes = readdirSync(pasta); } catch { return; }
  await Promise.all(nomes.map(async (pedido) => {
    const arquivo = join(pasta, pedido);
    if (pedido.endsWith(PEDIDO_DE_REINICIO)) {
      await supervisor.reiniciar(pedido.slice(0, -PEDIDO_DE_REINICIO.length));
      return rmSync(arquivo, { force: true });
    }
    rmSync(arquivo, { force: true });
    supervisor.subir(pedido);
  }));
}

function ligarServicos({ ws, casa, motor, servico, provas, log }) {
  rmSync(join(ws, PEDIDOS_DO_APP), { recursive: true, force: true }); // a request from before the stop no longer counts
  // After a crash Xvfb would find the old lock with a pid that today belongs to another process, and would not start.
  for (const resto of ["/tmp/.X99-lock", "/tmp/.X11-unix/X99"]) rmSync(resto, { force: true });
  const supervisor = criarSupervisor({
    servicos: SERVICOS_DO_CONTAINER({ ws, servico, navegador: comNavegador(process.env) }),
    iniciar: (nome) => abrirGrupo(process.execPath, [join(motor, "ops", "operations", "service.mjs"), "rodar", nome, "--raiz", ws], { cwd: ws, env: ambienteDosServicos(process.env, { ws, casa, motor, nome, provas }) }),
    matar: matarGrupo,
    // The timer runs start every minute: only crashes and what passed the limit stay in the log.
    log: (linha) => { if (!/: subiu \(pid/.test(linha)) log(linha); },
  });
  supervisor.ligar();
  let atendendo = false;
  const relogio = setInterval(async () => {
    if (atendendo) return;
    atendendo = true;
    try { await atenderPedidos(ws, supervisor); } catch (e) { log(`pedidos: ${e.message}`); } finally { atendendo = false; }
  }, 200);
  return { desligar: async () => { clearInterval(relogio); await supervisor.desligar({ prazoMs: 25_000 }); } };
}

async function subir({ ws, casa, motor, log }) {
  const { dominio, servico } = enderecoPublico();
  const dono = await prepararWorkspace(ws, { senhaDoBanco: lerSenhaDoBanco() });
  ligarGitAoGithub(casa);
  const banco = await abrirBanco(ws);
  try {
    await migrar(banco);
    if (process.env.REVY_DEMO === "1") await semear(ws, banco, log);
  } finally { await banco.fechar().catch(() => {}); }

  const porta = process.env.REVY_PORTA || PORTA_DO_PAINEL, { linhas, provas } = primeiraEntrada(ws, { dono, dominio, porta });
  const servicos = ligarServicos({ ws, casa, motor, servico, provas, log });
  for (const sinal of ["SIGTERM", "SIGINT"]) process.once(sinal, async () => { log("parando"); await servicos.desligar(); process.exit(0); });
  instalarClaude({ casa, motor, log }).catch((e) => log(`Claude: ${e.message}`));

  const responde = async (url, serve) => { try { return await serve(await fetch(url, { signal: AbortSignal.timeout(3_000) })); } catch { return false; } };
  const esperar = (conferir, limiteMs) => ateDarCerto(conferir, { limiteMs, passoMs: 1_000, dormir: dormirDeVerdade });
  const registro = (nome) => `docker compose exec revy revy registro ${nome}`;
  if (!(await esperar(() => responde(`http://127.0.0.1:${PORTA_DO_PAINEL}/saude`, (r) => r.status === 200), 120_000))) return log(`o painel não respondeu; veja: ${registro("painel")}`);
  log(`painel: http://localhost:${porta}`);
  if (dominio) log(`na internet: https://${dominio}   (${servico ? `se não abrir em 2 minutos: ${registro(servico)}` : "sem TUNNEL_TOKEN nem compose.dominio.yml, quem o atende é um proxy seu"})`);
  linhas.forEach((linha) => log(linha));
  const gateway = lerVariaveis(ws).BRAIN_GATEWAY_PORTA;
  if (await esperar(() => responde(`http://127.0.0.1:${gateway}/readyz`, async (r) => (await r.json()).ready === true), 240_000)) log("agentes: prontos");
  else log(`os agentes não ficaram prontos; veja: ${registro("gateway")}`);
}

// ---- registro ----

// No path in the command: Windows Git Bash swaps `/home/...` for a computer folder before Docker sees it.
export function lerRegistro(ws, nome, { linhas = 50 } = {}) {
  const pasta = join(ws, ".git"), padrao = /^brain-servico-([a-z-]+)\.log$/;
  const nomes = existsSync(pasta) ? readdirSync(pasta).map((f) => padrao.exec(f)?.[1]).filter(Boolean).sort() : [];
  if (!nomes.includes(nome)) throw new Error(`uso: revy registro <serviço>. Com registro aqui: ${nomes.join(", ") || "nenhum"}`);
  return readFileSync(join(pasta, `brain-servico-${nome}.log`), "utf8").trimEnd().split("\n").slice(-linhas).join("\n");
}

// ---- backup and restore ----

const carimbo = (agora) => new Date(agora).toISOString().slice(0, 19).replaceAll(":", "");

// The day's backup is never overwritten: the second of the same day (another update, or a manual request) goes to a folder with the time.
export function destinoDoBackup(perfil, { pasta = BACKUPS, agora = Date.now() } = {}) {
  return listarBackups(pasta, perfil).some((nome) => nome.includes(diaDe(agora))) ? join(pasta, `extra-${carimbo(agora)}`) : pasta;
}

// Of the extras the last 5 stay; the day ones follow BACKUP_MANTER. Only after a good backup.
export function podarExtras({ pasta = BACKUPS, manter = 5 } = {}) {
  const extras = readdirSync(pasta).filter((n) => /^extra-\d{4}-\d{2}-\d{2}T\d{6}$/.test(n)).sort().reverse();
  for (const velho of extras.slice(manter)) rmSync(join(pasta, velho), { recursive: true, force: true });
}

async function guardar(ws, destino) {
  mkdirSync(destino, { recursive: true });
  const r = await rodadaDoBackup({ raiz: ws, ambiente: { ...process.env, ...lerVariaveis(ws), BACKUP_DESTINO: destino, BRAIN_PERFIL: lerCliente(ws).perfil ?? "" } });
  if (r.status !== "ok") throw new Error(`o backup falhou: ${r.causa}`);
  return r.arquivo;
}

const revyDePe = async () => { try { return (await fetch(`http://revy:${PORTA_DO_PAINEL}/saude`, { signal: AbortSignal.timeout(2_000) })).ok; } catch { return false; } };

// Swaps `para` for `de`. What there was goes after: a full disk midway does not leave the person without either.
function trocarPasta(de, para) {
  const velha = `${para}.antes`;
  rmSync(velha, { recursive: true, force: true });
  mkdirSync(dirname(para), { recursive: true });
  if (existsSync(para)) renameSync(para, velha);
  renameSync(de, para);
  rmSync(velha, { recursive: true, force: true });
}

function restaurarBanco(url, dump) {
  const { args, env } = acessoDaUrl(url);
  // From scratch: a table only the current version has would be left behind and its migration would fail later.
  for (const [cmd, extra] of [
    ["psql", ["-v", "ON_ERROR_STOP=1", "-q", "-c", "set client_min_messages = warning; drop schema public cascade; create schema public"]],
    ["pg_restore", ["--no-owner", "--single-transaction", "--exit-on-error", dump]],
  ]) {
    const r = spawnSync(cmd, [...args, ...extra], { env: { ...process.env, ...env }, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`${cmd} falhou: ${String(r.stderr ?? "").trim().split("\n").pop() || r.error?.code || "sem detalhe"}`);
  }
}

export async function restaurar({ ws, casa, arquivo, pedirChave, substituir = false, dePe = revyDePe, log = console.log }) {
  if (await dePe()) throw new Error("o Revy Agents está no ar: rode antes docker compose stop revy");
  if (!existsSync(arquivo)) throw new Error(`não achei ${arquivo}`);
  const troca = temWorkspace(ws);
  if (troca && !substituir) throw new Error("já existe um Revy Agents nestes volumes. Para pôr o backup no lugar dele, rode de novo com --substituir (antes eu guardo um backup do que está aqui)");
  const chave = await pedirChave();
  if (troca) {
    // In a folder of its own: today's file in /backups may be exactly the one being restored.
    log(`guardei o que estava aqui em ${await guardar(ws, join(BACKUPS, `antes-de-restaurar-${carimbo(Date.now())}`))}`);
  }
  const temp = mkdtempSync(join(casa, ".restaurar-"));
  try {
    const aberto = join(temp, "backup");
    await restaurarBackup({ arquivo, pasta: aberto, chave });
    const dump = join(aberto, NOME_DUMP), workspace = join(aberto, basename(ws));
    if (!existsSync(dump) || !temWorkspace(workspace)) throw new Error("este arquivo não é um backup do Revy Agents no Docker; nada mudou");
    const banco = `postgres://brain:${lerSenhaDoBanco()}@banco:5432/brain`;
    restaurarBanco(banco, dump);
    rmSync(dump);
    const perfil = lerCliente(workspace).perfil;
    trocarPasta(workspace, ws);
    // Claude, gh and browser logins, with the path relative to home; what is left at the root is the OpenClaw state.
    for (const nome of [".claude", ".claude-contas", ".config", ".local"]) {
      if (!existsSync(join(aberto, nome))) continue;
      cpSync(join(aberto, nome), join(casa, nome), { recursive: true, force: true, verbatimSymlinks: true });
      rmSync(join(aberto, nome), { recursive: true, force: true });
    }
    trocarPasta(aberto, join(casa, `.openclaw${perfil ? `-${perfil}` : ""}`));
  } finally { rmSync(temp, { recursive: true, force: true }); }
  log("backup no lugar. Agora: docker compose up -d");
}

// ---- command line ----

const USO = "uso: revy [subir | entrar [--codigo] | senha | backup | chave | registro <serviço> | terminal <ligar | desligar | on | off> | restaurar <arquivo.gbb> [--substituir]]";

const NOMES_EM_INGLES = { password: "senha", key: "chave", logs: "registro", restore: "restaurar" };

// English names for the revy commands, translated to the Portuguese ones before dispatch.
export function nomeEmPortugues([comando, ...resto] = []) {
  return [NOMES_EM_INGLES[comando] ?? comando, ...resto.map((arg) => (arg === "--replace" ? "--substituir" : arg))];
}

async function principal(argv) {
  const [comando, ...resto] = nomeEmPortugues(argv);
  const casa = homedir(), ws = raizDoWorkspace(), motor = raizDoMotor(), log = (linha) => console.log(noIdioma(idiomaDaInstalacao(ws), linha));
  const exigirInstalada = () => { if (!temWorkspace(ws)) throw new Error("o Revy Agents ainda não foi instalado aqui: docker compose up -d"); };
  if (comando === "subir") return subir({ ws, casa, motor, log });
  if (comando === "segredos") return criarSegredos();
  if (comando === "senha") { exigirInstalada(); await pedirSenhaNova(ws, donoDe(lerPessoas(ws))); return log("senha trocada; vale no próximo login"); }
  if (comando === "backup") {
    exigirInstalada();
    const arquivo = await guardar(ws, destinoDoBackup(lerCliente(ws).perfil ?? ""));
    podarExtras();
    return log(`backup feito: ${arquivo}`);
  }
  if (comando === "registro") { exigirInstalada(); return console.log(lerRegistro(ws, resto[0])); }
  if (comando === "terminal") { exigirInstalada(); return log(mudarTerminal(ws, resto[0])); }
  if (comando === "chave") { exigirInstalada(); return log(lerVariaveis(ws).BACKUP_CHAVE); }
  const arquivo = resto.find((a) => !a.startsWith("--"));
  if (comando === "restaurar" && arquivo) {
    const pedirChave = async () => process.env.BACKUP_CHAVE?.trim() || (await lerEscondido(noIdioma(idiomaDaInstalacao(ws), "Chave do backup: "))).trim();
    return restaurar({ ws, casa, arquivo: resolve(BACKUPS, arquivo), pedirChave, substituir: resto.includes("--substituir"), log });
  }
  throw new Error(USO);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  principal(process.argv.slice(2)).catch((e) => { console.error(noIdioma(idiomaDaInstalacao(raizDoWorkspace()), e.message)); process.exit(1); });
}
