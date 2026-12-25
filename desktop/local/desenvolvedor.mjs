// What the Developer agent needs on a computer that has only Revy: logged-in GitHub CLI (clone, push, PR), QA
// Chromium and Node for projects. Each piece says state and installs with one click on the app screen
// (paginas/desenvolvedor.html). Nothing uses the app owner's account: login is the person's own GitHub, by device code
// (no pasted token). Node is the app's own (`node` beside it + npm from data folder), already on the services' PATH.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tarDoSistema } from "./openclaw-pronto.mjs";

export const GH = Object.freeze({
  versao: "2.108.0",
  url: "https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_windows_amd64.zip",
  sha256: "fbf16c540c4c167fd0b55da15e52cd62ee47a36bdb54e3092583699eff301ef7",
});
// On Mac zip files sit inside a folder named with the version (`tirar`).
export const GH_MAC = Object.freeze({
  arm64: { versao: GH.versao, tirar: 1, url: "https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_macOS_arm64.zip", sha256: "1d64e18a3b08c9c22109179b4c7e71efee59851afdcf36a67f0dbedbb77dc509" },
  x64: { versao: GH.versao, tirar: 1, url: "https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_macOS_amd64.zip", sha256: "6cbee34b495083414c5d24539741b1cd0628ac96f8ee1007ca205f1a4a3f50c4" },
});
export const ghDaPlataforma = (plataforma = process.platform, arch = process.arch) => (plataforma === "darwin" ? GH_MAC[arch] : GH);
export const PAGINA_DO_CODIGO = "https://github.com/login/device";
export const ghDaPasta = (pasta, plataforma = process.platform) => join(pasta, "bin", plataforma === "darwin" ? "gh" : "gh.exe");

// "! One-time code (5BC6-5C40) copied to clipboard" (2.108) or "First copy your one-time code: 5BC6-5C40".
export const codigoDoGh = (texto) => /one-time code\W*([A-Z0-9]{4}-[A-Z0-9]{4})/i.exec(String(texto))?.[1] ?? null;

// gh never opens the browser by itself: the screen shows the code first and opens GitHub by a button. No outside token.
export const ambienteDoGh = (env, plataforma = process.platform) => {
  const e = { ...env, GH_BROWSER: plataforma === "darwin" ? "true" : "cmd /c rem", GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" };
  delete e.GH_TOKEN; delete e.GITHUB_TOKEN;
  return e;
};

// Downloads gh (official zip, sha256 checked) into `pasta`. Already downloaded at this version, does nothing.
export async function baixarGh({ pasta, fonte = ghDaPlataforma(), buscar = fetch, tar = tarDoSistema(), extrair = (zip, destino) => spawnSync(tar, ["-xf", zip, "-C", destino, ...(fonte.tirar ? ["--strip-components", String(fonte.tirar)] : [])], { windowsHide: true }) }) {
  const marca = join(pasta, `versao-${fonte.versao}`);
  if (existsSync(ghDaPasta(pasta)) && existsSync(marca)) return { baixou: false };
  const r = await buscar(fonte.url);
  if (!r.ok) throw new Error(`o GitHub respondeu ${r.status} ao baixar o gh`);
  const zip = Buffer.from(await r.arrayBuffer());
  const hash = createHash("sha256").update(zip).digest("hex");
  if (hash !== fonte.sha256) throw new Error("o gh baixado não confere (sha256); tente de novo");
  const tmp = `${pasta}.baixando`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const arquivo = join(dirname(pasta), "gh.zip");
  writeFileSync(arquivo, zip);
  try {
    const x = extrair(arquivo, tmp);
    if (x.status !== 0 || !existsSync(ghDaPasta(tmp))) throw new Error("não deu para abrir o zip do gh");
    writeFileSync(join(tmp, `versao-${fonte.versao}`), "");
    rmSync(pasta, { recursive: true, force: true });
    renameSync(tmp, pasta);
  } finally { rmSync(arquivo, { force: true }); rmSync(tmp, { recursive: true, force: true }); }
  return { baixou: true };
}

// { gh, logado, conta }. Without gh downloaded, not logged in.
export function estadoDoGithub({ gh, env, rodar = spawnSync }) {
  if (!existsSync(gh)) return { gh: false, logado: false, conta: null };
  const r = rodar(gh, ["auth", "status", "--hostname", "github.com"], { env: ambienteDoGh(env), encoding: "utf8", windowsHide: true, timeout: 20_000 });
  const texto = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  return { gh: true, logado: r.status === 0, conta: r.status === 0 ? (/account\s+(\S+)/.exec(texto)?.[1] ?? /as\s+(\S+)/.exec(texto)?.[1] ?? null) : null };
}

// Login by device code. `aoCodigo(code)` as soon as gh gives the code; resolves when the person authorizes
// on GitHub, after wiring gh as git credential helper (push over https). `cancelar` kills the wait.
export function entrarNoGithub({ gh, env, aoCodigo = () => {}, gerar = spawn, rodar = spawnSync }) {
  const e = ambienteDoGh(env);
  const p = gerar(gh, ["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web", "--skip-ssh-key", "--scopes", "workflow"], { env: e, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  let saida = "", avisado = false;
  const ler = (d) => {
    saida += d;
    const c = codigoDoGh(saida);
    if (c && !avisado) { avisado = true; aoCodigo(c); }
  };
  p.stdout.on("data", ler);
  p.stderr.on("data", ler);
  const fim = new Promise((ok, falha) => {
    p.on("error", falha);
    p.on("exit", (codigo) => {
      if (codigo !== 0) return falha(new Error(saida.trim().split(/\r?\n/).pop() || "o login do GitHub não terminou"));
      const s = rodar(gh, ["auth", "setup-git", "--hostname", "github.com"], { env: e, encoding: "utf8", windowsHide: true, timeout: 20_000 });
      if (s.status !== 0) return falha(new Error(`entrou, mas o git não ficou ligado ao GitHub: ${(s.stderr ?? "").trim()}`));
      ok({ ok: true });
    });
  });
  return { fim, cancelar: () => { try { p.kill(); } catch { /* already gone */ } } };
}

// QA's Chromium (the engine's Playwright) in `pasta`. Ready = there is a chromium* folder inside.
export const navegadorPronto = (pasta) => { try { return readdirSync(pasta).some((n) => /^chromium/i.test(n)); } catch { return false; } };

// Downloads with the engine's own Playwright (the same version the QA MCP uses). `aoLinha` gets progress.
export function baixarNavegador({ node, motor, pasta, env, aoLinha = () => {}, gerar = spawn }) {
  const cli = join(motor, "node_modules", "playwright", "cli.js");
  const p = gerar(node, [cli, "install", "chromium"], { env: { ...env, PLAYWRIGHT_BROWSERS_PATH: pasta }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let ultima = "";
  const ler = (d) => { for (const l of String(d).split(/\r?\n|\r/)) if (l.trim()) { ultima = l.trim(); aoLinha(ultima); } };
  p.stdout.on("data", ler);
  p.stderr.on("data", ler);
  return new Promise((ok, falha) => {
    p.on("error", falha);
    p.on("exit", (c) => (c === 0 && navegadorPronto(pasta) ? ok({ ok: true }) : falha(new Error(ultima || "o navegador não foi baixado"))));
  });
}
