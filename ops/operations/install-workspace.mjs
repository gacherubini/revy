// Local installer steps that create the friend's workspace from templates/workspace/: copy the template, git,
// owner, git identity, minimal .env, installation state in the engine and first commit. Each step may run again
// without spoiling what already exists (spec of 11 Dec, item 4 and R3). install.mjs calls the steps in order.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { arquivoDaInstalacao, lerInstalacao, raizDoMotor } from "../common/roots.mjs";
import { primeiraLivre, portaLivre } from "../common/ports.mjs";
import { lerCliente } from "../common/client.mjs";
import { definirVariavel, lerVariaveis } from "../common/env-file.mjs";
import { ambienteDeAutor, identidadeDe } from "../common/identity.mjs";
import { perguntarNaTela } from "../common/terminal.mjs";
import { gravarAtomico, lerJson } from "../common/util.mjs";
import { definirPapel, donoDe, lerPessoas, registrar, sincronizar } from "../people/person.mjs";
import { slugDaPessoa } from "../people/person-base.mjs";

export const MODELO_WORKSPACE = join(raizDoMotor(), "templates", "workspace");
// The same files in English (only the text ones; what is missing here comes from the template). For another language: another folder beside.
const NO_IDIOMA = (modelo, idioma) => `${modelo}-${idioma}`;

// In the template the file is called gitignore: with the dot it would apply inside the engine itself.
const NOME_NA_COPIA = { gitignore: ".gitignore" };

const gitPadrao = (args, { cwd, env = process.env, timeout } = {}) => spawnSync("git", args, { cwd, env, timeout, encoding: "utf8" });

// Template files, relative with "/".
function arquivosDoModelo(pasta, rel = "") {
  const lista = [];
  for (const e of readdirSync(pasta, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.isDirectory()) lista.push(...arquivosDoModelo(join(pasta, e.name), `${rel}${e.name}/`));
    else lista.push(`${rel}${e.name}`);
  }
  return lista;
}

// An existing .gitignore: only the missing template lines go in at the end (an empty line does not count).
function completarGitignore(destino, origem) {
  const atual = readFileSync(destino, "utf8");
  const tem = new Set(atual.split(/\r?\n/).map((l) => l.trim()));
  const faltam = readFileSync(origem, "utf8").split(/\r?\n/).filter((l) => l.trim() && !tem.has(l.trim()));
  if (!faltam.length) return;
  const eol = atual.includes("\r\n") ? "\r\n" : "\n";
  appendFileSync(destino, (atual && !atual.endsWith("\n") ? eol : "") + faltam.join(eol) + eol);
}

// Copies only what is missing: an edited or seeded file in the workspace stays. Returns the created ones (relative, with "/").
// Text language: that of the workspace cliente.json; on a new installation, REVY_IDIOMA (pt or en) or the template's.
export function copiarModelo(workspace, { modelo = MODELO_WORKSPACE, pedido = process.env.REVY_IDIOMA?.trim() } = {}) {
  const criados = [], config = join(workspace, "config", "cliente.json"), novo = !existsSync(config);
  const escolhido = novo && ["pt", "en"].includes(pedido) ? pedido : null;
  const idioma = escolhido ?? lerCliente(novo ? modelo : workspace).idioma;
  for (const rel of arquivosDoModelo(modelo)) {
    const relDestino = NOME_NA_COPIA[rel] ?? rel;
    const traduzido = join(NO_IDIOMA(modelo, idioma), ...rel.split("/"));
    const origem = existsSync(traduzido) ? traduzido : join(modelo, ...rel.split("/"));
    const destino = join(workspace, ...relDestino.split("/"));
    if (existsSync(destino)) {
      if (relDestino === ".gitignore") completarGitignore(destino, origem);
      continue;
    }
    mkdirSync(dirname(destino), { recursive: true });
    copyFileSync(origem, destino);
    criados.push(relDestino);
  }
  if (escolhido) gravarAtomico(config, readFileSync(config, "utf8").replace(/"idioma": "\w+"/, `"idioma": "${escolhido}"`));
  return criados;
}

// Without .git every engine service fails. Local repository, without remote.
export function garantirGit(workspace, { git = gitPadrao } = {}) {
  if (existsSync(join(workspace, ".git"))) return false;
  const r = git(["init", "-q"], { cwd: workspace });
  if (r.status !== 0) throw new Error(`git init falhou: ${String(r.stderr ?? "").trim()}`);
  return true;
}

// Owner slug (R3): --dono or the git name, by the same function as the dashboard; nothing usable becomes "dono".
export function donoDaInstalacao({ dono, nomeGit }) {
  return slugDaPessoa(dono ?? nomeGit) || "dono";
}

// The owner goes in like a new owner through the dashboard: register, role and sync. The registry is never written by hand.
export function registrarDono(workspace, dono) {
  const registro = lerPessoas(workspace);
  const atual = donoDe(registro);
  if (atual === dono) return dono;
  if (atual) throw new Error(`este workspace já tem dono (${atual})`);
  if (!Object.hasOwn(registro, dono)) registrar(workspace, { pessoa: dono });
  definirPapel(workspace, dono, "dono");
  sincronizar(workspace);
  return dono;
}

export class FaltaIdentidade extends Error {
  constructor() {
    super('falta nome e e-mail do git: rode git config --global user.name "Seu Nome" e git config --global user.email voce@exemplo.com e rode o instalar de novo');
    this.name = "FaltaIdentidade";
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+$/;

function configDoGit(git, workspace, chave) {
  const r = git(["config", chave], { cwd: workspace });
  return r.status === 0 ? String(r.stdout ?? "").trim() : "";
}

// Who signs the workspace commits. A valid config/identidade-git.json counts; otherwise the friend's git config and, if missing,
// the question in the terminal. Without a terminal does not wait: throws FaltaIdentidade with the command that solves it.
export async function identidadeDoGit(workspace, { git = gitPadrao, perguntar = perguntarNaTela, terminal = process.stdin.isTTY } = {}) {
  try { return identidadeDe(workspace); } catch { /* missing or invalid: build it below */ }
  let nome = configDoGit(git, workspace, "user.name");
  let email = configDoGit(git, workspace, "user.email");
  if (!EMAIL.test(email)) email = "";
  if (!nome || !email) {
    if (!terminal) throw new FaltaIdentidade();
    if (!nome) nome = String(await perguntar("Seu nome (vai nos commits): ") ?? "").trim();
    if (!email) email = String(await perguntar("Seu e-mail (vai nos commits): ") ?? "").trim();
    if (!nome || !EMAIL.test(email)) throw new FaltaIdentidade();
  }
  gravarAtomico(join(workspace, "config", "identidade-git.json"), JSON.stringify({ padrao: { nome, email }, repos: {} }, null, 2) + "\n");
  return { nome, email };
}

const ORDEM_DO_ENV = ["OPENCLAW_GATEWAY_TOKEN", "BRAIN_DB_SENHA", "BRAIN_DB_URL", "BRAIN_DB_PORTA", "BRAIN_GATEWAY_PORTA", "PAINEL_PORT"];

// Minimal .env of spec item 4. Only creates what is missing: the Postgres password only applies on volume creation, so an existing
// secret never changes. Values in hex and digits, safe for gateway.sh's `. .env`. PAINEL_SENHA and PAINEL_DONO
// are left out. Returns the generated names (never the values), the ports in use and the warnings.
export async function prepararEnv(workspace, { livre = portaLivre, aleatorio = randomBytes } = {}) {
  const atual = lerVariaveis(workspace);
  const novos = {};
  const usadas = [];
  const porta = async (nome, inicio) => {
    const existe = /^\d+$/.test(atual[nome] ?? "");
    const valor = existe ? Number(atual[nome]) : await primeiraLivre(inicio, { livre, evitar: usadas });
    if (!existe) novos[nome] = String(valor);
    usadas.push(valor);
    return valor;
  };
  const portas = {};
  portas.gateway = await porta("BRAIN_GATEWAY_PORTA", 18800);
  portas.painel = await porta("PAINEL_PORT", 8787);
  const url = atual.BRAIN_DB_URL ? dadosDaUrl(atual.BRAIN_DB_URL) : null;
  const avisos = [];
  // The database port and the URL's are the same: with a valid URL and without BRAIN_DB_PORTA, the port comes from the URL, without drawing.
  const temPorta = /^\d+$/.test(atual.BRAIN_DB_PORTA ?? "");
  if (url && !temPorta) {
    novos.BRAIN_DB_PORTA = String(url.porta);
    usadas.push(url.porta);
    portas.banco = url.porta;
  } else {
    portas.banco = await porta("BRAIN_DB_PORTA", 5434);
    if (url && portas.banco !== url.porta) avisos.push(AVISO_PORTA);
  }
  if (!atual.OPENCLAW_GATEWAY_TOKEN) novos.OPENCLAW_GATEWAY_TOKEN = aleatorio(32).toString("hex");
  // Database password and URL can never disagree: the existing one gives the other; both existing and different, nothing changes.
  if (atual.BRAIN_DB_URL) {
    const daUrl = url?.senha ?? null;
    if (!atual.BRAIN_DB_SENHA && daUrl && SENHA_SEGURA.test(daUrl)) novos.BRAIN_DB_SENHA = daUrl;
    else if (daUrl === null || atual.BRAIN_DB_SENHA !== daUrl) avisos.push(AVISO_BANCO);
  } else {
    const senha = atual.BRAIN_DB_SENHA || (novos.BRAIN_DB_SENHA = aleatorio(24).toString("hex"));
    novos.BRAIN_DB_URL = `postgres://brain:${senha}@127.0.0.1:${portas.banco}/brain`;
  }
  const gerados = ORDEM_DO_ENV.filter((nome) => Object.hasOwn(novos, nome));
  for (const nome of gerados) definirVariavel(workspace, nome, novos[nome]);
  return { gerados, portas, avisos };
}

const AVISO_BANCO = "BRAIN_DB_SENHA e BRAIN_DB_URL não batem; confira o .env";
const SENHA_SEGURA = /^[A-Za-z0-9._~@+-]+$/; // what gateway.sh's `. .env` reads without quotes
const AVISO_PORTA = "BRAIN_DB_PORTA e BRAIN_DB_URL não batem; confira o .env";

// Decoded password (null if empty) and port (5432 if the URL has none) of the Postgres URL; an invalid URL gives null.
function dadosDaUrl(url) {
  try {
    const u = new URL(url);
    return { senha: decodeURIComponent(u.password) || null, porta: Number(u.port || 5432) };
  } catch {
    return null;
  }
}

// How to have own names: the template's whole cliente.json with another name. The four names alone are not enough: without "local": true
// the installation would not be local, and without the rest the modules would be off.
const NOMES_DE_EXEMPLO = { nome: "Ana", perfil: "ana", prefixoUnits: "ana-", rotuloMac: "dev.ana.", projetoBanco: "ana-banco", pastaDados: ".local/share/ana" };
export const COMO_TER_NOMES_PROPRIOS = `grave no config/cliente.json dele ${JSON.stringify({ ...lerJson(join(MODELO_WORKSPACE, "config", "cliente.json")), ...NOMES_DE_EXEMPLO })}, trocando "ana" por um nome só seu`;
export const NOMES_DA_INSTALACAO = Object.freeze(["local", "perfil", "prefixoUnits", "rotuloMac", "projetoBanco"]);

// The names the config/cliente.json of `pasta` has written and valid. What is missing does not become lerCliente's default
// ("brain-", "brain-banco"), which may be the name of another brain on this computer.
export function nomesEscritos(pasta) {
  const cliente = lerCliente(pasta);
  const escrito = lerJson(join(pasta, "config", "cliente.json")) ?? {};
  return Object.fromEntries(NOMES_DA_INSTALACAO.filter((campo) => escrito[campo] !== undefined && escrito[campo] === cliente[campo]).map((campo) => [campo, cliente[campo]]));
}

// One engine installs a single workspace (R1): throws if this one already installs another. On Windows c:\x and C:\X are the same folder.
export function exigirMesmoWorkspace(motor, workspace, { plataforma = process.platform } = {}) {
  const atual = lerInstalacao({ motor });
  const comparavel = (p) => (plataforma === "win32" ? resolve(p).toLowerCase() : resolve(p));
  if (atual && comparavel(atual.workspace) !== comparavel(workspace)) {
    if (!existsSync(atual.workspace)) {
      throw new Error(`este motor já instala ${atual.workspace}, que não está mais lá. Se você mudou a pasta de lugar, ponha de volta ali e rode de novo sem --workspace; para instalar em outra, use outra cópia do motor, com nomes próprios no workspace dela: ${COMO_TER_NOMES_PROPRIOS}`);
    }
    // --desinstalar alone keeps the data and instalacao.json: after it this refusal would continue.
    throw new Error(`este motor já instala ${atual.workspace}. Para trocar, rode node ops/operations/install.mjs --desinstalar --apagar-dados, que apaga esse workspace e o banco dele; ou use outra cópia do motor, com nomes próprios no workspace dela: ${COMO_TER_NOMES_PROPRIOS}`);
  }
}

// What the system puts on its own in a folder.
const DO_SISTEMA = [".DS_Store", "desktop.ini", "Thumbs.db"];

// The folder has something besides config/cliente.json, which the person may create first to use own names.
// `tolerar`: names at the root that do not count, like the .env the database message tells to put first.
export function temOutrasCoisas(pasta, { tolerar = [] } = {}) {
  const entradas = (p) => (existsSync(p) ? readdirSync(p) : []).filter((nome) => !DO_SISTEMA.includes(nome));
  return entradas(pasta).some((nome) => nome !== "config" && !tolerar.includes(nome)) || entradas(join(pasta, "config")).some((nome) => nome !== "cliente.json");
}

// Notes whether the folder already had the person's things, before putting the workspace in it: --apagar-dados does not delete one like that. Stays out
// of lerInstalacao's reach until gravarInstalacao, because the run may stop midway and the engine is not yet this workspace's.
export function anotarPastaDeAntes(motor, workspace) {
  const arquivo = arquivoDaInstalacao(motor);
  const ws = resolve(workspace);
  if (lerInstalacao({ motor }) || lerJson(arquivo)?.preparando?.pasta === ws) return;
  gravarAtomico(arquivo, JSON.stringify({ preparando: { pasta: ws, jaTinhaConteudo: temOutrasCoisas(ws) } }, null, 2) + "\n");
}

// This engine never finished putting a workspace here, and the folder was empty before it: nobody has chosen anything in it yet. A run that stopped
// midway still counts as new; an update, a repair and a folder that already had a workspace do not.
export function instalacaoNova(motor, workspace) {
  const { preparando } = lerInstalacao({ motor }) ? {} : lerJson(arquivoDaInstalacao(motor)) ?? {};
  return preparando?.pasta === resolve(workspace) && preparando.jaTinhaConteudo === false;
}

// Installation state in the engine, with the names in use: by them --desinstalar proves what belongs to this installation.
export function gravarInstalacao(motor, { workspace, dono }) {
  exigirMesmoWorkspace(motor, workspace);
  // The cut update mark is removed by the update, when it finishes.
  const { atualizando, jaTinhaConteudo } = lerInstalacao({ motor }) ?? lerJson(arquivoDaInstalacao(motor))?.preparando ?? {};
  gravarAtomico(arquivoDaInstalacao(motor), JSON.stringify({ workspace: resolve(workspace), dono, ...nomesEscritos(workspace), jaTinhaConteudo, atualizando }, null, 2) + "\n");
}

const TETO_COMMIT_MS = 60_000;

// First commit, with the friend as author. A repository that already has HEAD stays as is. Without signing and with a deadline: with
// commit.gpgsign on gpg would open a password window, and whoever installs may be an agent with nobody watching.
export function primeiroCommit(workspace, { git = gitPadrao, identidade }) {
  if (git(["rev-parse", "--verify", "-q", "HEAD"], { cwd: workspace }).status === 0) return false;
  const env = { ...process.env, ...ambienteDeAutor(identidade) };
  for (const [passo, args] of [["add", ["add", "-A"]], ["commit", ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "Create the workspace"]]]) {
    const r = git(args, { cwd: workspace, env, timeout: TETO_COMMIT_MS });
    if (r.status !== 0) throw new Error(`git ${passo} falhou: ${String(r.stderr ?? "").trim() || r.error?.code || "sem detalhe"}`);
  }
  return true;
}
