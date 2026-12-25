#!/usr/bin/env node
// Nightly backup of the OpenClaw state folder (~/.openclaw, or ~/.openclaw-<profile> with
// BRAIN_PERFIL): sessions, credentials and conversations. None of this is in git; without the copy,
// losing the disk means reconfiguring everything and starting over. The same file takes what the VPS needs to
// be reborn: the repository .env and estado/, the browser profile (BRAIN_NAVEGADOR=perfil; without
// the cache folders), ~/.claude/.credentials.json and ~/.config/gh/ (Claude Code and gh logins). With BRAIN_DB_URL in the environment, the same
// file takes a pg_dump of the brain database (brain-banco.dump, custom format), taken
// from inside the container (BRAIN_DB_CONTAINER, default <projetoBanco from config/cliente.json>-banco-1).
//
// THE GENERATED FILE CONTAINS CREDENTIALS, so it is encrypted (ops/operations/crypto.mjs, AES-256-GCM) with
// BACKUP_CHAVE: it comes out openclaw[-<profile>]-YYYY-MM-DD.tgz.gbb and the clear .tgz is deleted. On the VPS (linux) without
// the key the backup fails ("BACKUP_CHAVE ausente"); on other machines without the key the clear .tgz stays,
// and then the destination has to be private: a cloud folder
// of an account only the owner has, or a stored external disk. Never a folder shared with the
// team, never inside this repository (the timer would commit and push it).
//
// Config from the environment (.env):
//   BACKUP_DESTINO   a folder that already exists, off the machine (synced cloud or external disk)
//   BACKUP_CHAVE     32 bytes in base64 that encrypt the backup (keep a copy off the VPS)
//   BACKUP_MANTER    optional, how many nights stay (default 14)
//   BRAIN_PERFIL     optional, the same as ops/agent/gateway.sh (empty: ~/.openclaw, no profile)
//
// One file per night (openclaw[-<profile>]-YYYY-MM-DD.tgz[.gbb]), written under another name and only
// renamed after checking. The cache/, tmp/ and npm/ folders are left out, and in any folder
// node_modules, the *.pre-startup-migration-*.bak copies and .openclaw-install-backups: OpenClaw
// rebuilds them (npm/ are the plugin packages, which it reinstalls; restoring needs internet).
// An SQLite database in use goes in through SQLite's own copy (sqlite-copy.mjs); if one does not copy, the night's backup fails.
// A failure becomes an alert (ops/operations/alert.mjs); ops/operations/watchdog.mjs notices a late backup.
// This file prints neither names nor contents of what it copies, only count and size.
//
// With BACKUP_S3_* in .env, the night's file (the encrypted one) also goes to a bucket, Cloudflare R2 (ops/operations/cloud.mjs).
// Then BACKUP_DESTINO may be a local folder outside the repo: the off-site copy is the bucket's.
//
// Usage:
//   node --env-file=.env ops/operations/backup.mjs [--raiz <dir>]    exits with 2 if it failed, 1 without BACKUP_DESTINO,
//                                                                  3 if only the cloud copy failed
//   node --env-file=.env ops/operations/backup.mjs restaurar <file.gbb> <folder>
//                                       decrypts and extracts into an empty folder (refuses a folder with content)
//
// On a local installation (`local` in cliente.json) it runs on its own once a day, through the timer's slow run (backupLocal),
// into ~/Revy-backups, and takes the whole workspace. The key is born on the first one, in the workspace .env.
//
// Restoring: the folder holds the OpenClaw state at the root (credentials/, agents/...), the repository .env and estado/,
// and .claude/, .config/gh/, .local/share/... with the path relative to home. With the gateway stopped,
// copy each part to its place (OpenClaw's goes to ~/.openclaw[-<profile>]). If copying over a folder that already
// exists, first delete its *.sqlite-wal and *.sqlite-shm: they belong to the old database and spoil the restored one.
// The database: with Postgres up (node ops/common/database.mjs subir), docker exec -i <projetoBanco>-banco-1 pg_restore -U brain -d brain --clean --if-exists < brain-banco.dump
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, parse, relative, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { createGzip } from "node:zlib";
import { alertar } from "./alert.mjs";
import { bancosEm, copiarBancos, exclusoes } from "./sqlite-copy.mjs";
import { escapar } from "../common/util.mjs";
import { configDaNuvem, enviarArquivo, falha, podarNuvem, sufixoDo } from "./cloud.mjs";
import { diaDe } from "../common/errors.mjs";
import { perfilNavegador } from "../connections/browser-mcp.mjs";
import { cifrar, decifrar, validarChave } from "./crypto.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { containerDoBanco, lerCliente, pastaNavegadorClaudeCode } from "../common/client.mjs";
import { doApp, noDocker } from "./service.mjs";
import { definirVariavel, lerVariaveis } from "../common/env-file.mjs";
import { fuso } from "../common/timezone.mjs";

const MANTER_PADRAO = 14;
// npm/ are the plugin packages: 1.2 GB and 92 thousand files on this machine (measured on 10 Oct 2026), all reinstallable.
const FORA = ["cache", "tmp", "npm"];
// Inside the folders that go: plugin node_modules (extensions/<plugin>/node_modules reached 51 thousand entries
// in the early hours of 9 Nov 2026, after `plugins update`), safety copies OpenClaw creates on update
// and old installation folders. All reinstallable. Cache, Code Cache and GPUCache belong to the browser profile's Chromium (it rebuilds them). Databases, credentials/ (includes creds.json.bak), agents/ and config stay.
const EXCLUIR_DENTRO = ["node_modules", ".openclaw-install-backups", "*.pre-startup-migration-*.bak", "Cache", "Code Cache", "GPUCache", "Singleton*"]; // Singleton*: the lock of the open Chromium
const TEMPO_MS = 30 * 60 * 1000;
const DIA_MS = 24 * 60 * 60 * 1000;

// Only the folder and numbers: the caller decides what to show. Without BACKUP_DESTINO returns null.
// An empty profile is OpenClaw's default: ~/.openclaw, and the files are called openclaw-YYYY-MM-DD.tgz.
export function configDoBackup(ambiente = process.env, casa = homedir()) {
  const destino = ambiente.BACKUP_DESTINO?.trim();
  if (!destino) return null;
  const perfil = ambiente.BRAIN_PERFIL?.trim() || "";
  const manter = Number(ambiente.BACKUP_MANTER?.trim() || MANTER_PADRAO);
  return { destino: resolve(destino), perfil, estado: join(casa, `.openclaw${sufixoDo(perfil)}`), manter: Number.isInteger(manter) && manter > 0 ? manter : MANTER_PADRAO };
}

// "" for the default profile, "-<profile>" for the others: the same name in the state folder and the file.
const padraoDe = (perfil) => new RegExp(`^openclaw${sufixoDo(perfil.replace(/[^A-Za-z0-9_-]/g, ""))}-\\d{4}-\\d{2}-\\d{2}\\.tgz(\\.gbb)?$`);

// The destination backups, newest to oldest (the date is in the name). Throws if the folder does not open.
export function listarBackups(destino, perfil) {
  const padrao = padraoDe(perfil);
  return readdirSync(destino).filter((n) => padrao.test(n)).sort().reverse();
}

// When the newest backup was written, in ms; null if there is none. It is what ops/operations/watchdog.mjs checks.
export function ultimoBackup(destino, perfil) {
  const [novo] = listarBackups(destino, perfil);
  return novo ? statSync(join(destino, novo)).mtimeMs : null;
}

// On Windows the system tar (bsdtar) understands C:\; Git Bash's would read "C:" as a remote machine.
function tarDoSistema() {
  return process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
}

// Temporary folders of the clear .tgz; those of a night that died midway are left behind and swept after 1 day.
const PREFIXO_CLARO = "brain-claro-", PREFIXO_DUMP = "brain-dump-";
function varrerClaros(tmp, agora) {
  try {
    for (const nome of readdirSync(tmp)) {
      if (![PREFIXO_CLARO, PREFIXO_DUMP].some((p) => nome.startsWith(p))) continue;
      try { if (agora - statSync(join(tmp, nome)).mtimeMs > DIA_MS) rmSync(join(tmp, nome), { recursive: true, force: true }); } catch { /* sumiu no meio */ }
    }
  } catch { /* unreadable tmp: no reason to fail the backup */ }
}

function executarTar(args) {
  const r = spawnSync(tarDoSistema(), args, { encoding: "utf8", timeout: TEMPO_MS, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  return { status: r.status, stdout: r.stdout ?? "" };
}

export const NOME_DUMP = "brain-banco.dump";

// pg_dump of the brain database into a temporary folder. Returns the folder (the caller deletes); throws with a fixed cause.
// `rodar(args)` runs docker and returns { status, stdout: Buffer }. Nothing of the output is printed.
// Folder of the backup temporaries (dump and clear .tgz with credentials): in home, which the Claude Code sandbox denies
// entirely, and not in /tmp, which it reads (the box's network proxy needs /tmp). Outside estado/, which the backup packs.
export function pastaTemporaria(casa = homedir()) {
  const pasta = join(casa, ".cache", "brain-backup");
  mkdirSync(pasta, { recursive: true, mode: 0o700 });
  return pasta;
}

// Personal WhatsApp conversations stay out (only the structure goes): they are a 90-day copy of the phone, and the backup without
// BACKUP_CHAVE comes out clear. The device session does not go either: it lives outside everything the backup takes.
const OPCOES_DO_DUMP = ["--format=custom", "--exclude-table-data=whatsapp_pessoal_*"];

function guardarDump(r, tmp) {
  if (r.status !== 0 || !r.stdout?.length) throw falha(`pg_dump do banco saiu com código ${r.status ?? "nenhum (programa ausente ou tempo esgotado)"}`);
  const pasta = mkdtempSync(join(tmp, PREFIXO_DUMP));
  writeFileSync(join(pasta, NOME_DUMP), r.stdout, { mode: 0o600 });
  return pasta;
}

// Who the URL's database is, for pg_dump and pg_restore. The password goes through the environment: an argument shows in the process list.
export function acessoDaUrl(url) {
  const u = new URL(url);
  return {
    args: ["-h", u.hostname, "-p", u.port || "5432", "-U", decodeURIComponent(u.username), "-d", decodeURIComponent(u.pathname.slice(1))],
    env: { PGPASSWORD: decodeURIComponent(u.password) },
  };
}

// Inside the Revy container there is no docker to call: the image's pg_dump talks to the database over the network.
export function despejarPorUrl({ url, tmp = tmpdir(), rodar = (args, env) => spawnSync(process.env.BRAIN_PG_DUMP?.trim() || "pg_dump", args, { windowsHide: true, env: { ...process.env, ...env }, timeout: TEMPO_MS, maxBuffer: 4 * 1024 * 1024 * 1024 }) }) {
  const { args, env } = acessoDaUrl(url);
  return guardarDump(rodar([...args, ...OPCOES_DO_DUMP], env), tmp);
}

export function despejarBanco({ container = containerDoBanco(lerCliente()), tmp = tmpdir(), rodar = (args) => spawnSync("docker", args, { timeout: TEMPO_MS, maxBuffer: 4 * 1024 * 1024 * 1024, windowsHide: true }) } = {}) {
  return guardarDump(rodar(["exec", container, "pg_dump", "-U", "brain", "-d", "brain", ...OPCOES_DO_DUMP]), tmp);
}

const LEIA_ME = `Backups do Revy Agents: um por dia, com o banco, as conversas, os arquivos e as chaves dele.

Eles ficam neste computador: se o disco quebrar, vão junto. Copie os arquivos .gbb de vez em quando para um pendrive ou
para a sua nuvem. Eles são cifrados e só abrem com a chave BACKUP_CHAVE, que está no arquivo .env da pasta da Revy.
Guarde essa chave em outro lugar (um gerenciador de senhas serve). Sem ela, o backup não abre.

--

Revy Agents backups: one a day, with its database, conversations, files and keys.

They live on this computer: if the disk fails, they go with it. Now and then, copy the .gbb files to a USB drive or to your
cloud. They are encrypted and open only with the BACKUP_CHAVE key, which is in the .env file of Revy's folder. Keep that
key somewhere else (a password manager works). Without it, the backup can't be opened.
`;
const MANTER_LOCAL = 7;
const ESPERA_DA_FALHA_MS = 3 * 60 * 60 * 1000;

// The backup environment of a local installation, with the default folder and key created if missing. Outside it, the environment as it came.
export function ambienteDoLocal({ raiz, ambiente = process.env, casa = homedir() }) {
  const cliente = lerCliente(raiz);
  if (cliente.local !== true || noDocker(ambiente)) return ambiente;
  const doEnv = lerVariaveis(raiz), padrao = join(casa, "Revy-backups");
  const env = { ...ambiente, BACKUP_MANTER: String(MANTER_LOCAL), ...doEnv, BRAIN_PERFIL: ambiente.BRAIN_PERFIL ?? cliente.perfil ?? "", BACKUP_DESTINO: doEnv.BACKUP_DESTINO?.trim() || padrao };
  // Only the default folder is born on its own: the one the person chose and vanished is an unplugged disk.
  if (env.BACKUP_DESTINO === padrao) {
    mkdirSync(padrao, { recursive: true, mode: 0o700 });
    writeFileSync(join(padrao, "LEIA-ME.txt"), LEIA_ME);
  }
  if (!env.BACKUP_CHAVE?.trim()) definirVariavel(raiz, "BACKUP_CHAVE", (env.BACKUP_CHAVE = randomBytes(32).toString("base64")));
  return env;
}

// The day's backup on a local installation; null when it is not its turn. After a failure, tries again only in 3 h.
export async function backupLocal({ raiz, ambiente = process.env, casa = homedir(), agora = Date.now(), rodada = rodadaDoBackup }) {
  if (lerCliente(raiz).local !== true || noDocker(ambiente)) return null;
  const env = ambienteDoLocal({ raiz, ambiente, casa }), { destino, perfil } = configDoBackup(env, casa);
  if (existsSync(destino) && !faltaBackupDeHoje({ destino, perfil, agora })) return null;
  const marca = join(raiz, "estado", "backup-falhou");
  if (existsSync(marca) && agora - statSync(marca).mtimeMs < ESPERA_DA_FALHA_MS) return null;
  // Before the run: one that dies midway (computer turned off, time limit) also waits.
  mkdirSync(dirname(marca), { recursive: true });
  writeFileSync(marca, "");
  const r = await rodada({ raiz, ambiente: env, casa, agora });
  if (r.status === "ok") rmSync(marca, { force: true });
  return r;
}

// In the container the backup has no set time: a PC off at 2:30 would skip the day. The supervisor asks every hour.
const BACKUP_A_PARTIR = "02:30";
export function faltaBackupDeHoje({ destino, perfil, agora = Date.now() }) {
  const hora = new Intl.DateTimeFormat("en-GB", { timeZone: fuso(), hour: "2-digit", minute: "2-digit" }).format(agora);
  return hora >= BACKUP_A_PARTIR && !listarBackups(destino, perfil).some((nome) => nome.includes(diaDe(agora)));
}

// Cause in fixed text: it is what goes into the alert. The rest of the error (path, tar output) does not leave here.
const dentroDe = (pasta, caminho) => {
  const r = relative(pasta, caminho);
  return r === "" || (!r.startsWith("..") && !/^([A-Za-z]:|[\\/])/.test(r));
};

// What goes beyond the OpenClaw state, only what exists: tar arguments in the `-C <base> <path>` format.
// The repository .env, estado/ and each person's agents folder (outside git: it is where they keep what they note); in home, the Claude Code logins (that of ~/.claude and each account's in ~/.claude-contas/<name>,
// only .credentials.json: the history is the same as the personal one) and gh's and the browser profile (`navegador`, absolute).
// Home paths are relative to it; a profile outside home is relative to the disk root.
// `workspaceInteiro`: in the container the workspace has no GitHub copy, so it goes whole, and not just .env and estado/.
export function extrasDoBackup({ raiz, casa, navegador, workspaceInteiro = false }) {
  const doWorkspace = workspaceInteiro ? [[dirname(resolve(raiz)), basename(resolve(raiz))]] : [[resolve(raiz), ".env"], [resolve(raiz), "estado"], ...pastasDosAgentes(raiz)];
  const itens = [...doWorkspace, [casa, join(".claude", ".credentials.json")], ...loginsDasContas(casa), [casa, join(".config", "gh")]];
  if (navegador) {
    const abs = resolve(navegador);
    itens.push(dentroDe(casa, abs) ? [casa, relative(casa, abs)] : [parse(abs).root, relative(parse(abs).root, abs)]);
  }
  return itens.filter(([base, caminho]) => existsSync(join(base, caminho))).flatMap(([base, caminho]) => ["-C", base, caminho]);
}

function pastasDosAgentes(raiz) {
  let pessoas;
  try { pessoas = readdirSync(join(raiz, "privado"), { withFileTypes: true }); } catch { return []; }
  return pessoas.filter((p) => p.isDirectory()).map((p) => [resolve(raiz), join("privado", p.name, "agentes")]);
}

function loginsDasContas(casa) {
  let pastas;
  try { pastas = readdirSync(join(casa, ".claude-contas"), { withFileTypes: true }); } catch { return []; }
  return pastas.filter((p) => p.isDirectory()).map((p) => [casa, join(".claude-contas", p.name, ".credentials.json")]);
}

const tarFalhou = (r) => falha(`tar saiu com código ${r.status ?? "nenhum (tempo esgotado ou não encontrado)"}`);
const foraDaCopia = (nome) => EXCLUIR_DENTRO.some((p) => new RegExp(`^${p.split("*").map(escapar).join(".*")}$`).test(nome));
// The `-C <base> <path>` arguments of extrasDoBackup, back into pairs.
const paresDe = (extras) => Array.from({ length: extras.length / 3 }, (_, i) => [extras[3 * i + 1], extras[3 * i + 2]]);

// One backup. Returns { arquivo, bytes, entradas, removidos }; throws with a fixed cause if something fails,
// without leaving a half file with the final name. `executar(args)` runs tar and returns { status, stdout }.
// `despejar`, when given, returns the folder with the database dump, which goes into the same .tgz.
// With `chave` (BACKUP_CHAVE) the .tgz is made in a 0700 folder of `tmp` (never in the destination, which may be a synced cloud),
// encrypted to .tgz.gbb and deleted; on the VPS (`plataforma` linux) without a key there is no backup. `casa` and `navegador`
// (Chromium profile, absolute) come from the caller. On linux GNU tar exits with 1 when a file changes or vanishes during
// reading (the profile's Chromium is alive): that counts, 2 or more does not. On other platforms any warning is a failure.
export async function fazerBackup({ raiz, estado, destino, perfil = "", manter = MANTER_PADRAO, agora = Date.now(), executar = executarTar, despejar = null, chave = "", casa = homedir(), navegador = null, plataforma = process.platform, tmp = tmpdir(), workspaceInteiro = false }) {
  if (!chave && plataforma === "linux") throw falha("BACKUP_CHAVE ausente");
  if (chave) {
    try { validarChave(chave); } catch (err) { throw falha(err.message); }
  }
  if (!existsSync(estado) || !statSync(estado).isDirectory()) throw falha("pasta de estado do OpenClaw não existe");
  // A vanished destination is an unplugged disk or unmounted cloud: creating the folder would hide that.
  if (!existsSync(destino) || !statSync(destino).isDirectory()) throw falha("destino do backup não existe ou não é pasta");
  if (dentroDe(resolve(raiz), destino)) throw falha("destino do backup fica dentro do repositório");
  if (dentroDe(estado, destino)) throw falha("destino do backup fica dentro da pasta de estado");

  const entradas = readdirSync(estado).filter((n) => !FORA.includes(n)).map((n) => `./${n}`);
  if (!entradas.length) throw falha("pasta de estado do OpenClaw está vazia");
  const claro = join(destino, `openclaw${sufixoDo(perfil)}-${diaDe(agora)}.tgz`);
  const final = chave ? claro + ".gbb" : claro;
  let dump = null;
  let temp = null, copias = null;
  let parcial = claro + ".parcial";
  if (chave) varrerClaros(tmp, agora);
  try {
    // A database without dump is also a failure: the night's backup would go without the history.
    if (despejar) dump = despejar();
    if (chave) {
      // The clear file with credentials never goes to the destination: an owner-only folder in tmp, deleted at the end.
      temp = mkdtempSync(join(tmp, PREFIXO_CLARO));
      parcial = join(temp, "backup.tgz");
    }
    // Without a key the clear .tgz is the final file: it is born 0600 (tar writes into the existing file).
    writeFileSync(parcial, "", { mode: 0o600 });
    // Any tar warning (a file that did not open) counts as failure: a backup without the credential is useless.
    const aoVivo = plataforma === "linux";
    const empacotar = (modo, saida, exclusao = []) => {
      const feito = executar([modo, saida, "-C", estado, ...(aoVivo ? ["--warning=no-file-changed", "--warning=no-file-removed"] : []), ...EXCLUIR_DENTRO.map((p) => `--exclude=${p}`), ...exclusao, ...entradas, ...extrasDoBackup({ raiz, casa, navegador, workspaceInteiro }), ...(dump ? ["-C", dump, NOME_DUMP] : [])]);
      if (feito.status !== 0 && !(aoVivo && feito.status === 1)) throw tarFalhou(feito);
    };
    // The browser profile is left out of the copy: the open Chromium locks its databases, and the backup would fail every night.
    const bancos = [...entradas.map((e) => [estado, e]), ...paresDe(extrasDoBackup({ raiz, casa, workspaceInteiro }))].flatMap(([base, caminho]) => bancosEm(base, caminho, foraDaCopia));
    if (!bancos.length) empacotar("-czf", parcial);
    else {
      copias = mkdtempSync(join(tmp, PREFIXO_CLARO));
      let copiados;
      try { copiados = await copiarBancos(bancos, join(copias, "bancos")); } catch { throw falha("um banco SQLite não pôde ser copiado"); }
      // Without the originals, then the copies in the same path (tar only appends to a file without gzip), and gzip at the end.
      const cru = join(copias, "backup.tar"), exclusao = join(copias, "exclusao");
      const gnu = /GNU tar/.test(executar(["--version"]).stdout);
      writeFileSync(exclusao, exclusoes(copiados, gnu), { mode: 0o600 });
      writeFileSync(cru, "", { mode: 0o600 });
      empacotar("-cf", cru, [...(gnu ? ["--anchored"] : []), "-X", exclusao]);
      if (copiados.length) {
        const junto = executar(["-rf", cru, "-C", join(copias, "bancos"), ...copiados.map((b) => b.nome)]);
        if (junto.status !== 0) throw tarFalhou(junto);
      }
      await pipeline(createReadStream(cru), createGzip(), createWriteStream(parcial));
    }
    const lido = executar(["-tzf", parcial]);
    const quantas = lido.stdout.split("\n").filter(Boolean).length;
    if (lido.status !== 0 || !quantas) throw falha("o arquivo gerado não abre");
    if (chave) {
      await cifrar(parcial, final + ".parcial", chave);
      parcial = final + ".parcial";
    }
    const bytes = statSync(parcial).size;
    renameSync(parcial, final);
    // A clear .tgz of the same day (from before the key) does not stay next to the encrypted one.
    if (chave) rmSync(claro, { force: true });
    // Only after a good backup do the old ones go.
    const removidos = listarBackups(destino, perfil).slice(manter);
    for (const nome of removidos) rmSync(join(destino, nome), { force: true });
    return { arquivo: final, bytes, entradas: quantas, removidos: removidos.length };
  } catch (err) {
    rmSync(parcial, { force: true });
    rmSync(final + ".parcial", { force: true });
    throw err.causaFixa ? err : falha(`erro ao gravar o backup (${err.code ?? "sem código"})`);
  } finally {
    if (dump) rmSync(dump, { recursive: true, force: true });
    if (temp) rmSync(temp, { recursive: true, force: true });
    if (copias) rmSync(copias, { recursive: true, force: true });
  }
}

// Restores a .tgz.gbb into an empty (or not yet existing) folder: decrypts to a temporary .tgz next to
// the folder, extracts and deletes the temporary. Returns { entradas }. Errors with fixed cause, without key or paths.
export async function restaurarBackup({ arquivo, pasta, chave, executar = executarTar }) {
  if (!chave) throw falha("BACKUP_CHAVE ausente");
  if (!arquivo || !existsSync(arquivo) || !statSync(arquivo).isFile()) throw falha("arquivo de backup não existe");
  const alvo = resolve(pasta);
  const criada = !existsSync(alvo);
  if (!criada && (!statSync(alvo).isDirectory() || readdirSync(alvo).length)) throw falha("pasta de destino não está vazia");
  mkdirSync(dirname(alvo), { recursive: true });
  const temp = mkdtempSync(join(dirname(alvo), ".restaurar-"));
  const tgz = join(temp, "backup.tgz");
  try {
    try { await decifrar(arquivo, tgz, chave); } catch (err) { throw falha(err.message); }
    mkdirSync(alvo, { recursive: true });
    const feito = executar(["-xzf", tgz, "-C", alvo]);
    if (feito.status !== 0) throw falha(`tar saiu com código ${feito.status ?? "nenhum (tempo esgotado ou não encontrado)"}`);
    const lido = executar(["-tzf", tgz]);
    const entradas = lido.stdout.split("\n").filter(Boolean).length;
    if (lido.status !== 0 || !entradas) throw falha("o arquivo restaurado não abre");
    return { entradas };
  } catch (err) {
    // A folder this call created is not left half done; one that already existed (empty) only loses what was extracted.
    if (criada) rmSync(alvo, { recursive: true, force: true });
    else for (const n of existsSync(alvo) ? readdirSync(alvo) : []) rmSync(join(alvo, n), { recursive: true, force: true });
    throw err;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

// After the local backup, the copy to the bucket (ops/operations/cloud.mjs) with the same retention.
// A failure here does not undo the local one: it becomes its own alert and `nuvem: "falhou"` in the result.
async function copiarParaNuvem({ raiz, ambiente, cfg, arquivo, agora, enviar, buscar }) {
  const nuvem = configDaNuvem(ambiente);
  if (!nuvem) return { nuvem: "desligada" };
  try {
    // Never uploads an unencrypted file: clear credentials do not leave this machine.
    if (!arquivo.endsWith(".gbb")) throw falha("BACKUP_CHAVE ausente");
    await enviarArquivo(nuvem, arquivo, { buscar });
    const removidosNuvem = await podarNuvem(nuvem, cfg.perfil, cfg.manter, { buscar });
    return { nuvem: "enviado", removidosNuvem };
  } catch (err) {
    const causa = err.causaFixa ? err.message : "erro inesperado";
    const email = await alertar(raiz, { chave: "backup-nuvem", assunto: `cópia do backup na nuvem falhou: ${causa}`, linhas: [`A cópia do backup noturno no bucket falhou: ${causa}.`, "O backup desta noite existe só na pasta local, nesta máquina.", "Rodar à mão: node --env-file=.env ops/operations/backup.mjs"], agora, ambiente, enviar });
    return { nuvem: "falhou", causaNuvem: causa, emailNuvem: email };
  }
}

// The Chromium profile only goes in with BRAIN_NAVEGADOR=perfil, or servico (the container's); without the folder (no login yet) there is nothing to keep.
function perfilDoNavegador(raiz, ambiente, casa) {
  const modo = ambiente.BRAIN_NAVEGADOR?.trim();
  if (modo !== "perfil" && modo !== "servico") return null;
  try {
    const pasta = modo === "servico" ? pastaNavegadorClaudeCode(lerCliente(raiz), casa ?? homedir()) : perfilNavegador(raiz, ambiente, casa);
    return existsSync(pasta) ? pasta : null;
  } catch {
    throw falha("caminho do perfil do navegador inválido");
  }
}

// What the scheduler calls: does the backup and, if it fails, sends the alert. Never throws.
export async function rodadaDoBackup({ raiz, ambiente = process.env, casa, agora = Date.now(), executar, enviar, despejar, buscar, plataforma, tmp }) {
  const cfg = configDoBackup(ambiente, casa);
  if (!cfg) return { status: "sem-destino" };
  const container = ambiente.BRAIN_DB_CONTAINER?.trim() || containerDoBanco(lerCliente(raiz));
  try {
    tmp ??= pastaTemporaria(casa ?? homedir());
    const url = ambiente.BRAIN_DB_URL?.trim();
    const dump = url ? () => (noDocker(ambiente) || doApp(ambiente) ? despejarPorUrl({ url, tmp }) : despejarBanco({ container, tmp })) : null;
    const r = await fazerBackup({ raiz, ...cfg, agora, executar, plataforma, tmp, casa, navegador: perfilDoNavegador(raiz, ambiente, casa), chave: ambiente.BACKUP_CHAVE?.trim() || "", despejar: despejar ?? dump, workspaceInteiro: noDocker(ambiente) || lerCliente(raiz).local === true });
    return { status: "ok", ...r, ...(await copiarParaNuvem({ raiz, ambiente, cfg, arquivo: r.arquivo, agora, enviar, buscar })) };
  } catch (err) {
    const causa = err.causaFixa ? err.message : "erro inesperado";
    const email = await alertar(raiz, { chave: "backup", assunto: `backup noturno falhou: ${causa}`, linhas: [`Backup noturno falhou: ${causa}.`, "A pasta de estado do OpenClaw (sessão e credenciais) ficou sem a cópia desta noite.", "Rodar à mão: node --env-file=.env ops/operations/backup.mjs"], agora, ambiente, enviar });
    return { status: "falhou", causa, email };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv[2] === "restaurar") {
    const [arquivo, pasta] = process.argv.slice(3);
    if (!arquivo || !pasta) {
      console.error("uso: node --env-file=.env ops/operations/backup.mjs restaurar <arquivo.gbb> <pasta>");
      process.exit(1);
    }
    try {
      const r = await restaurarBackup({ arquivo, pasta, chave: process.env.BACKUP_CHAVE?.trim() });
      console.log(`restaurado: ${r.entradas} entradas em ${resolve(pasta)}`);
    } catch (err) {
      console.error(`restauração falhou: ${err.causaFixa ? err.message : "erro inesperado"}`);
      process.exit(2);
    }
    process.exit(0);
  }
  const i = process.argv.indexOf("--raiz");
  const raiz = resolve(i > 0 && process.argv[i + 1] ? process.argv[i + 1] : raizDoWorkspace());
  const r = await rodadaDoBackup({ raiz, ambiente: ambienteDoLocal({ raiz }) });
  if (r.status === "sem-destino") {
    console.error("backup não configurado: preencha BACKUP_DESTINO no .env");
    process.exit(1);
  }
  if (r.status === "falhou") {
    console.error(`ALERTA backup: ${r.causa} (alerta: ${r.email})`);
    process.exit(2);
  }
  console.log(`backup feito: ${r.entradas} entradas, ${(r.bytes / 1024 / 1024).toFixed(1)} MB, ${r.removidos} antigo(s) removido(s)`);
  if (r.nuvem === "enviado") console.log(`nuvem: enviado, ${r.removidosNuvem} antigo(s) removido(s) do bucket`);
  else if (r.nuvem === "desligada") console.log("nuvem: desligada (sem BACKUP_S3_* no .env)");
  else {
    console.error(`ALERTA backup na nuvem: ${r.causaNuvem} (alerta: ${r.emailNuvem})`);
    process.exit(3);
  }
}
