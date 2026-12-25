#!/usr/bin/env node
// Builds desktop/recursos/, what the mode B app carries in resources/ (depois-de-empacotar.cjs copies):
//   motor/     this repo's engine (git files, without tests, desktop/, docs/, landing/ and entrar/) with production node_modules
//   mingit/    Windows: the minimal Git for Windows, with a copy of sh.exe (bash 5) called bash.exe
//   git/       Mac: GitHub Desktop's git (dugite-native); bash is the system's
//   postgres/  Windows: embedded-postgres binaries, without pgAdmin DLLs, plus pg_dump and pg_restore of the same
//              version. Mac: those of the official package, this Mac's architecture only and only the libraries they use
//   npm/       the npm downloading Claude Code on first opening (Electron brings no npm), and OpenClaw if openclaw/ fails
//   openclaw/  the engine's fixed-version OpenClaw already installed, in one tgz, and its sheet (desktop/local/openclaw-pronto.mjs)
// Running again rebuilds engine and the rest only if missing. On Mac result is only of the Node architecture running the script
// (`arquitetura` file): each dmg comes from a Mac of its kind. Use: npm run recursos (Windows and Mac)
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync, copyFileSync } from "node:fs";
import { isAbsolute, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assinarBinarios } from "./assinar-mac.mjs";
import { GIT_MAC, MINGIT, POSTGRES, POSTGRES_MAC, ROTEIRO_DO_GIT, ficaNoGitDoMac } from "./de-fora.mjs";
import { bibliotecasDe, lerMachO } from "./macho.mjs";
import { nomeDaFicha, nomeDoPacote, tarDoSistema } from "./local/openclaw-pronto.mjs";

const DESKTOP = dirname(fileURLToPath(import.meta.url));
const REPO = join(DESKTOP, "..");
const SAIDA = join(DESKTOP, "recursos");
const FORA_DO_MOTOR = [/^desktop\//, /^docs\//, /^landing\//, /^entrar\//, /\.test\.mjs$/, /^\.github\//];

const passo = (t) => console.log(`recursos: ${t}`);

// Windows and Mac tar (bsdtar) open zip; Git Bash's, if first in PATH, do not.
const TAR = tarDoSistema();
const MAC = process.platform === "darwin";
async function baixarZip(nome, { url, sha256 }) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${nome}: ${r.status}`);
  const zip = Buffer.from(await r.arrayBuffer());
  const hash = createHash("sha256").update(zip).digest("hex");
  if (hash !== sha256) throw new Error(`${nome} com sha256 errado: ${hash}`);
  const arquivo = join(SAIDA, `${nome}.zip`);
  writeFileSync(arquivo, zip);
  return arquivo;
}

async function mingit() {
  const pasta = join(SAIDA, "mingit");
  if (existsSync(join(pasta, "usr", "bin", "bash.exe"))) return passo("mingit já está");
  passo("baixando o MinGit");
  const arquivo = await baixarZip("mingit", MINGIT);
  rmSync(pasta, { recursive: true, force: true });
  mkdirSync(pasta, { recursive: true });
  execFileSync(TAR, ["-xf", arquivo, "-C", pasta]);
  rmSync(arquivo);
  // The gateway service runs `exec bash ...` and Claude Code wants a bash.exe: MinGit's sh.exe is bash 5.
  copyFileSync(join(pasta, "usr", "bin", "sh.exe"), join(pasta, "usr", "bin", "bash.exe"));
}

async function gitDoMac() {
  const pasta = join(SAIDA, "git");
  if (existsSync(join(pasta, "bin", "git"))) return passo("git já está");
  passo("baixando o git");
  const arquivo = await baixarZip("git", GIT_MAC[process.arch]);
  rmSync(pasta, { recursive: true, force: true });
  mkdirSync(pasta, { recursive: true });
  execFileSync(TAR, ["-xzf", arquivo, "-C", pasta]);
  rmSync(arquivo);
  const nucleo = join(pasta, "libexec", "git-core");
  for (const nome of readdirSync(nucleo)) if (!ficaNoGitDoMac(nome)) rmSync(join(nucleo, nome), { recursive: true, force: true });
  rmSync(join(pasta, "bin"), { recursive: true, force: true });
  mkdirSync(join(pasta, "bin"));
  writeFileSync(join(pasta, "bin", "git"), ROTEIRO_DO_GIT);
  chmodSync(join(pasta, "bin", "git"), 0o755);
}

// The official zip serves both architectures and has the same library copied with up to three names (were links): one copy of
// each stays, this Mac's architecture only, and other names become links again, relative.
async function postgresDoMac() {
  const pasta = join(SAIDA, "postgres");
  if (POSTGRES_MAC.programas.every((f) => existsSync(join(pasta, "bin", f)))) return passo("postgres já está");
  passo("baixando o Postgres");
  const arquivo = await baixarZip("postgres-oficial", POSTGRES_MAC);
  const tudo = join(SAIDA, "postgres-aberto"), novo = join(SAIDA, "postgres-montando");
  for (const p of [tudo, novo, pasta]) rmSync(p, { recursive: true, force: true });
  mkdirSync(tudo, { recursive: true });
  execFileSync(TAR, ["-xf", arquivo, "-C", tudo, "--strip-components", "1", ...POSTGRES_MAC.programas.map((f) => `pgsql/bin/${f}`), "pgsql/lib", "pgsql/share/postgresql", "pgsql/server_license.txt"]);
  rmSync(arquivo);
  for (const p of ["bin", join("lib", "postgresql"), "share"]) mkdirSync(join(novo, p), { recursive: true });
  cpSync(join(tudo, "share", "postgresql"), join(novo, "share", "postgresql"), { recursive: true });
  copyFileSync(join(tudo, "server_license.txt"), join(novo, "server_license.txt"));
  const modulos = readdirSync(join(tudo, "lib", "postgresql")).filter((f) => f.endsWith(".dylib") && !POSTGRES_MAC.semModulos.includes(f)).map((f) => join("lib", "postgresql", f));
  const programas = POSTGRES_MAC.programas.map((f) => join("bin", f));
  const bibliotecas = bibliotecasDe([...programas, ...modulos].map((f) => join(tudo, f)), join(tudo, "lib"));
  for (const f of [...programas, ...modulos]) soDestaArquitetura(join(tudo, f), join(novo, f));
  const jaFoi = new Map(); // content -> name
  for (const nome of bibliotecas) {
    const hash = createHash("sha256").update(readFileSync(join(tudo, "lib", nome))).digest("hex");
    if (jaFoi.has(hash)) symlinkSync(jaFoi.get(hash), join(novo, "lib", nome));
    else { jaFoi.set(hash, nome); soDestaArquitetura(join(tudo, "lib", nome), join(novo, "lib", nome)); }
  }
  rmSync(tudo, { recursive: true, force: true });
  renameSync(novo, pasta);
  passo(`postgres: ${modulos.length} módulos e ${bibliotecas.length} bibliotecas`);
}

function soDestaArquitetura(de, para) {
  const fatias = lerMachO(readFileSync(de)) ?? [];
  if (!fatias.some((f) => f.arch === process.arch)) throw new Error(`${de} não tem ${process.arch}`);
  if (fatias.length === 1) copyFileSync(de, para);
  else execFileSync("lipo", [de, "-thin", process.arch === "x64" ? "x86_64" : "arm64", "-output", para]);
  chmodSync(para, 0o755);
}

function motor() {
  const pasta = join(SAIDA, "motor");
  passo("copiando o motor");
  rmSync(pasta, { recursive: true, force: true });
  const arquivos = execFileSync("git", ["ls-files", "-z"], { cwd: REPO, encoding: "utf8" }).split("\0").filter(Boolean).filter((a) => !FORA_DO_MOTOR.some((r) => r.test(a)));
  for (const rel of arquivos) {
    const de = join(REPO, ...rel.split("/"));
    if (!existsSync(de)) continue;
    const para = join(pasta, ...rel.split("/"));
    mkdirSync(dirname(para), { recursive: true });
    copyFileSync(de, para);
  }
  passo(`motor: ${arquivos.length} arquivos; instalando as dependências de produção`);
  // npm.cmd only runs via shell on Windows; the line is fixed, nothing from outside.
  const r = spawnSync("npm ci --omit=dev --no-fund --no-audit", { cwd: pasta, stdio: "inherit", shell: true });
  if (r.status !== 0) throw new Error("npm ci do motor falhou");
}

async function postgres() {
  const pasta = join(SAIDA, "postgres");
  if (["pg_ctl.exe", ...POSTGRES.programas].every((f) => existsSync(join(pasta, "bin", f)))) return passo("postgres já está");
  passo("copiando o Postgres");
  const origem = join(DESKTOP, "node_modules", "@embedded-postgres", "windows-x64", "native");
  cpSync(origem, pasta, { recursive: true, filter: (de) => !/[\\/](wx[^\\/]*\.dll|testplug\.dll)$/i.test(de) });
  passo("baixando o pg_dump");
  const arquivo = await baixarZip("postgres-oficial", POSTGRES);
  execFileSync(TAR, ["-xf", arquivo, "-C", pasta, "--strip-components", "1", ...POSTGRES.programas.map((f) => `pgsql/bin/${f}`)]);
  rmSync(arquivo);
}

function npm() {
  const pasta = join(SAIDA, "npm");
  if (existsSync(join(pasta, "bin", "npm-cli.js"))) return passo("npm já está");
  passo("copiando o npm");
  // .bin links stay relative: without verbatim Node swaps them for this machine's absolute path.
  cpSync(join(DESKTOP, "node_modules", "npm"), pasta, { recursive: true, ...(MAC && { verbatimSymlinks: true }) });
}

// A link leaving the folder (or going nowhere) makes codesign refuse the whole app without saying which.
function conferirLinks(pasta) {
  const raiz = realpathSync(pasta);
  for (const f of readdirSync(pasta, { recursive: true, withFileTypes: true })) {
    if (!f.isSymbolicLink()) continue;
    const link = join(f.parentPath, f.name), destino = readlinkSync(link);
    if (isAbsolute(destino) || !existsSync(link) || !realpathSync(link).startsWith(`${raiz}/`)) throw new Error(`link que o app não pode levar: ${link} -> ${destino}`);
  }
}

// OpenClaw as the app would install on first opening (same npm, same line), in a tgz. Its native modules come
// ready for the platform of the Node running this script (N-API), and that serves. The .map (some 6 thousand files nothing reads to
// run) stay out: fewer files to write. Extracting tgz on first opening takes seconds; npm, minutes.
function openclaw() {
  const pasta = join(SAIDA, "openclaw");
  const versao = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")).brain.openclaw;
  const [pacote, ficha] = [join(pasta, nomeDoPacote(versao)), join(pasta, nomeDaFicha(versao))];
  if (existsSync(pacote) && existsSync(ficha)) return passo(`openclaw ${versao} já está`);
  passo(`instalando o OpenClaw ${versao}`);
  rmSync(pasta, { recursive: true, force: true }); // the previous version does not go along
  const montando = join(SAIDA, "openclaw-montando");
  rmSync(montando, { recursive: true, force: true });
  mkdirSync(montando, { recursive: true });
  const r = spawnSync(process.execPath, [join(DESKTOP, "node_modules", "npm", "bin", "npm-cli.js"), "install", "--prefix", montando, "--no-fund", "--no-audit", "--save-exact", `openclaw@${versao}`], {
    cwd: montando, stdio: "inherit",
  });
  if (r.status !== 0) throw new Error(`npm não instalou o OpenClaw ${versao}`);
  let mapas = 0;
  const tirarMapas = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) tirarMapas(p);
      else if (e.name.endsWith(".map")) { rmSync(p); mapas++; }
    }
  };
  tirarMapas(montando);
  passo(`openclaw: ${mapas} .map fora; empacotando`);
  mkdirSync(pasta, { recursive: true });
  if (MAC) assinarBinarios(montando);
  const tar = TAR;
  // COPYFILE_DISABLE: without it Mac tar stores each file's attributes in a "._name" beside.
  execFileSync(tar, ["-czf", pacote, "-C", montando, "."], { stdio: ["ignore", "ignore", "ignore"], env: { ...process.env, COPYFILE_DISABLE: "1" } });
  const entradas = execFileSync(tar, ["-tzf", pacote], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split(/\r?\n/).filter(Boolean).length;
  writeFileSync(ficha, `${JSON.stringify({ versao, entradas })}\n`);
  rmSync(montando, { recursive: true, force: true });
  passo(`openclaw: ${entradas} entradas`);
}

if (process.platform !== "win32" && !MAC) {
  passo("só há modo local no Windows e no Mac: nada a preparar");
  process.exit(0);
}
mkdirSync(SAIDA, { recursive: true });
if (MAC) {
  const marca = join(SAIDA, "arquitetura");
  const antes = existsSync(marca) ? readFileSync(marca, "utf8").trim() : null;
  if (antes && antes !== process.arch) { rmSync(SAIDA, { recursive: true, force: true }); mkdirSync(SAIDA, { recursive: true }); }
  writeFileSync(marca, `${process.arch}\n`);
}
await (MAC ? gitDoMac() : mingit());
await (MAC ? postgresDoMac() : postgres());
npm();
openclaw();
if (!process.argv.includes("--sem-motor")) motor();
if (MAC) for (const p of ["git", "postgres", "npm", "motor"].filter((p) => existsSync(join(SAIDA, p)))) {
  conferirLinks(join(SAIDA, p));
  const { total, assinados } = assinarBinarios(join(SAIDA, p));
  passo(`${p}: ${total} binários, ${assinados} assinados aqui`);
}
passo(`pronto (versão do app ${JSON.parse(readFileSync(join(DESKTOP, "package.json"), "utf8")).version})`);
