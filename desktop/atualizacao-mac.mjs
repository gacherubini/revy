// Mac update without Apple developer account. electron-updater on Mac (Squirrel.Mac) only accepts an app signed
// with Developer ID; ours is ad-hoc (`identity: "-"`). So the Mac has this updater, and Windows stays on
// electron-updater (atualizacao.mjs).
//
// Path: reads latest-mac.yml of the latest release of gacherubini/revy-releases, compares version, downloads the .zip of
// this Mac's architecture, checks the yml sha512 before anything, opens with `ditto` in its own folder and checks the
// inner Revy.app (bundle id, version, `codesign --verify`). On "Restart", swaps the bundle: current becomes .old, new
// takes place and .old leaves; if it fails midway, .old returns. Without write permission where the app is (running from dmg,
// macOS quarantine or another user's folder), does not download: the pill becomes "New version · Download".
//
// This file imitates the part of autoUpdater that criarAtualizacao uses (on, checkForUpdates, quitAndInstall), so
// scheduling and notices are the same as Windows. Everything touching disk, network or process comes in `io` (ioDoMac below).
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { createWriteStream, existsSync, constants } from "node:fs";
import { access, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import yaml from "js-yaml";

export const REPO = "https://github.com/gacherubini/revy-releases";
export const URL_DO_YML = `${REPO}/releases/latest/download/latest-mac.yml`;
export const PAGINA_DO_RELEASE = `${REPO}/releases/latest`;
export const BUNDLE_ID = "com.revy.desktop";
const PREFIXO_DOS_ARQUIVOS = "/gacherubini/revy-releases/releases/download/";

// --- version ---
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
export function lerVersao(texto) {
  const m = SEMVER.exec(String(texto ?? "").trim().replace(/^v/, ""));
  if (!m) return null;
  return { numeros: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split(".") : [] };
}

// -1, 0 or 1; null if either is not semver. Pre-release (0.4.0-beta.1) comes before the version (0.4.0).
export function compararVersoes(a, b) {
  const x = lerVersao(a), y = lerVersao(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.numeros[i] !== y.numeros[i]) return x.numeros[i] > y.numeros[i] ? 1 : -1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const np = /^\d+$/.test(p), nq = /^\d+$/.test(q);
    if (np && nq) return Number(p) > Number(q) ? 1 : -1;
    if (np !== nq) return np ? -1 : 1;
    return p > q ? 1 : -1;
  }
  return 0;
}
export const eMaisNova = (nova, atual) => compararVersoes(nova, atual) === 1;

// --- latest-mac.yml ---
// What electron-builder writes: version, files[{ url, sha512, size }] (plus path/sha512 of the first, which we do not use).
export function lerYml(texto) {
  let dados;
  try { dados = yaml.load(String(texto), { schema: yaml.JSON_SCHEMA }); } catch { throw new Error("latest-mac.yml ilegível"); }
  const versao = String(dados?.version ?? "");
  if (!lerVersao(versao)) throw new Error(`latest-mac.yml sem versão válida (${versao || "vazia"})`);
  const arquivos = (Array.isArray(dados.files) ? dados.files : [])
    .filter((f) => f && typeof f.url === "string" && typeof f.sha512 === "string" && f.sha512)
    .map((f) => ({ url: f.url, sha512: f.sha512, size: Number(f.size) || null }));
  return { versao, arquivos };
}

// This Mac's .zip: the architecture one (Revy-<versão>-arm64-mac.zip / -x64-mac.zip) or, lacking it, a universal one.
export function escolherArquivo(arquivos, arch) {
  const zips = (arquivos ?? []).filter((f) => /\.zip$/i.test(nomeDaUrl(f.url)));
  const tem = (f, a) => new RegExp(`[-_.]${a}[-_.]`, "i").test(nomeDaUrl(f.url));
  return zips.find((f) => tem(f, arch)) ?? zips.find((f) => tem(f, "universal")) ?? null;
}
const nomeDaUrl = (url) => String(url ?? "").split(/[/?#]/).filter(Boolean).pop() ?? "";

// Only the installers repository, over https, without user or port.
export function dentroDoRepo(url) {
  let u;
  try { u = new URL(String(url)); } catch { return false; }
  return u.protocol === "https:" && u.hostname === "github.com" && !u.port && !u.username && !u.password && u.pathname.startsWith(PREFIXO_DOS_ARQUIVOS);
}

// The download address of a yml file. The yml brings a loose name (electron-builder writes so); a full address
// only passes if from the repository itself. Never follows elsewhere.
export function urlDoArquivo(versao, url) {
  if (!lerVersao(versao)) throw new Error(`versão inválida: ${versao}`);
  const texto = String(url ?? "");
  if (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(texto) && !texto.includes("..")) return `${REPO}/releases/download/v${versao}/${texto}`;
  if (dentroDoRepo(texto)) return new URL(texto).href;
  throw new Error(`endereço recusado no latest-mac.yml: ${texto.slice(0, 120)}`);
}

// The yml sha512 is base64; the computed too. Both must exist and match.
export function hashConfere(esperado, obtido) {
  const a = String(esperado ?? "").trim(), b = String(obtido ?? "").trim();
  return a.length > 0 && a === b;
}

// --- the Revy.app ---
// Info.plist in XML (electron-builder writes so).
export function lerInfoPlist(xml) {
  const chave = (k) => new RegExp(`<key>${k}</key>\\s*<string>([^<]*)</string>`).exec(String(xml))?.[1] ?? null;
  return { id: chave("CFBundleIdentifier"), versao: chave("CFBundleShortVersionString") };
}

// /Applications/Revy.app/Contents/MacOS/Revy → /Applications/Revy.app
export function bundleDoExe(exe) {
  const m = /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(String(exe ?? ""));
  return m ? m[1] : null;
}

// Places where swapping the app makes no sense: the mounted dmg and the copy macOS opens from quarantine (App Translocation).
export function lugarRecusado(bundle) {
  if (!bundle) return "não achei o Revy.app";
  if (bundle.startsWith("/Volumes/")) return "rodando de dentro do dmg";
  if (bundle.includes("/AppTranslocation/")) return "rodando da cópia em quarentena do macOS";
  return null;
}

// The bundle swap, as data: the new is copied beside the current (same disk, for rename to be atomic), current
// becomes .old, new takes place and .old leaves. `desfazer` runs if swap fails after removing current from place.
export function planoDeTroca(atual, extraido) {
  const novo = `${atual}.novo`, velho = `${atual}.old`;
  return {
    atual, novo, velho,
    preparar: [["remover", novo], ["remover", velho], ["copiar", extraido, novo]],
    trocar: [["renomear", atual, velho], ["renomear", novo, atual]],
    desfazer: [["renomear", velho, atual], ["remover", novo]],
    limpar: [["remover", velho]],
  };
}

// Runs the plan. `io`: { remover, copiar, renomear, existe }. Failed preparing or removing current: it stays as
// it was. Failed putting new: .old returns. A leftover .old after swapping is not an error.
export async function trocarBundle(plano, io, log = () => {}) {
  const rodar = ([op, ...args]) => io[op](...args);
  try {
    for (const p of plano.preparar) await rodar(p);
  } catch (e) {
    await io.remover(plano.novo).catch(() => {});
    throw new Error(`não deu para preparar a versão nova: ${e.message}`);
  }
  try {
    await rodar(plano.trocar[0]);
  } catch (e) {
    await io.remover(plano.novo).catch(() => {});
    throw new Error(`não deu para tirar a versão atual do lugar: ${e.message}`);
  }
  try {
    await rodar(plano.trocar[1]);
  } catch (e) {
    if (!(await io.existe(plano.atual))) await rodar(plano.desfazer[0]);
    await rodar(plano.desfazer[1]).catch(() => {});
    throw new Error(`não deu para pôr a versão nova; a atual voltou: ${e.message}`);
  }
  for (const p of plano.limpar) await rodar(p).catch((e) => log(`atualização: sobrou ${plano.velho} (${e.message})`));
}

// --- the updater ---
// `versao`: the app's; `exe`: app.getPath("exe"); `arch`: "arm64" or "x64"; `pasta`: where it downloads and opens the zip.
export function criarAtualizadorMac({ versao, exe, arch, pasta, io, log = () => {} }) {
  const at = new EventEmitter();
  let pronto = null;
  at.acao = "reiniciar";
  at.setFeedURL = () => {}; // the address is fixed (URL_DO_YML)

  at.checkForUpdates = async () => {
    const info = lerYml(await io.buscarTexto(URL_DO_YML));
    if (!eMaisNova(info.versao, versao)) { at.emit("update-not-available", { version: info.versao }); return; }
    at.emit("update-available", { version: info.versao });

    const bundle = bundleDoExe(exe);
    const recusa = lugarRecusado(bundle) ?? ((await io.podeEscrever(bundle)) ? null : `sem permissão para escrever em ${dirname(bundle)}`);
    if (recusa) {
      log(`atualização ${info.versao}: ${recusa}; fica o link para baixar`);
      at.acao = "baixar";
      at.emit("update-downloaded", { version: info.versao });
      return;
    }

    const arquivo = escolherArquivo(info.arquivos, arch);
    if (!arquivo) throw new Error(`latest-mac.yml sem .zip para ${arch}`);
    const url = urlDoArquivo(info.versao, arquivo.url);
    await io.limpar(pasta);
    const zip = join(pasta, "revy.zip");
    const hash = await io.baixar(url, zip);
    if (!hashConfere(arquivo.sha512, hash)) {
      await io.limpar(pasta);
      throw new Error(`o sha512 de ${nomeDaUrl(arquivo.url)} não bate com o latest-mac.yml: recusei`);
    }

    const aberto = join(pasta, "app");
    await io.descompactar(zip, aberto);
    const apps = (await io.listar(aberto)).filter((n) => n.endsWith(".app"));
    if (apps.length !== 1) throw new Error(`o zip devia ter um .app e tem ${apps.length}`);
    const novo = join(aberto, apps[0]);
    const plist = lerInfoPlist(await io.lerTexto(join(novo, "Contents", "Info.plist")));
    if (plist.id !== BUNDLE_ID) throw new Error(`o app baixado é outro (${plist.id})`);
    if (plist.versao !== info.versao || !eMaisNova(plist.versao, versao)) throw new Error(`o app baixado está na versão ${plist.versao}, esperava ${info.versao}`);
    await io.conferirAssinatura(novo);

    pronto = { versao: info.versao, bundle, novo };
    at.acao = "reiniciar";
    at.emit("update-downloaded", { version: info.versao });
  };

  // Swaps the bundle and restarts. Rejects if not swapped (app stays on current version).
  at.quitAndInstall = async () => {
    if (!pronto) throw new Error("nada baixado");
    await trocarBundle(planoDeTroca(pronto.bundle, pronto.novo), io, log);
    log(`atualização ${pronto.versao}: trocada; reiniciando`);
    await io.limpar(pasta).catch(() => {});
    io.reiniciar();
  };
  return at;
}

// --- disk, network and processes, for real (Mac only) ---
const rodarProg = promisify(execFile);
export function ioDoMac({ reiniciar }) {
  return {
    async buscarTexto(url) {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error(`latest-mac.yml: ${r.status}`);
      const texto = await r.text();
      if (texto.length > 64 * 1024) throw new Error("latest-mac.yml grande demais");
      return texto;
    },
    // Writes the file and returns the sha512 in base64, computed on the way.
    async baixar(url, destino) {
      if (!dentroDoRepo(url)) throw new Error(`endereço recusado: ${url}`);
      const r = await fetch(url);
      if (!r.ok || !r.body) throw new Error(`download: ${r.status}`);
      const hash = createHash("sha512");
      const contar = new Transform({ transform(pedaco, _c, feito) { hash.update(pedaco); feito(null, pedaco); } });
      await pipeline(Readable.fromWeb(r.body), contar, createWriteStream(destino));
      return hash.digest("base64");
    },
    async descompactar(zip, pasta) { await mkdir(pasta, { recursive: true }); await rodarProg("ditto", ["-x", "-k", zip, pasta]); },
    listar: (pasta) => readdir(pasta),
    lerTexto: (arquivo) => readFile(arquivo, "utf8"),
    async conferirAssinatura(app) { await rodarProg("codesign", ["--verify", "--deep", "--strict", app]); },
    async podeEscrever(bundle) {
      try { await access(dirname(bundle), constants.W_OK); await access(bundle, constants.W_OK); return true; } catch { return false; }
    },
    async limpar(pasta) { await rm(pasta, { recursive: true, force: true }); await mkdir(pasta, { recursive: true }); },
    remover: (alvo) => rm(alvo, { recursive: true, force: true }),
    copiar: (de, para) => rodarProg("ditto", [de, para]),
    renomear: (de, para) => rename(de, para),
    existe: async (alvo) => existsSync(alvo),
    reiniciar,
  };
}
