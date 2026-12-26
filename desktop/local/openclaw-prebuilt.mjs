// The OpenClaw coming ready in the app, in resources/openclaw/ (built by resources.mjs):
//   openclaw-<versão>.tgz    the node_modules npm would install on first opening, in one file
//   openclaw-<versão>.json   { versao, entradas }: how many entries the tgz has, for the bar to move for real
// Extracting 30 thousand files from a tgz takes some seconds; npm takes minutes (downloads ~330 packages and writes each).
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const nomeDoPacote = (versao) => `openclaw-${versao}.tgz`;
export const nomeDaFicha = (versao) => `openclaw-${versao}.json`;

// The asked version package in `pasta`, or null (folder without it, other version, or broken sheet).
export function pacoteDaVersao(pasta, versao, { existe = existsSync, ler = (a) => readFileSync(a, "utf8") } = {}) {
  if (!pasta || !versao) return null;
  const arquivo = join(pasta, nomeDoPacote(versao));
  if (!existe(arquivo)) return null;
  try {
    const ficha = JSON.parse(ler(join(pasta, nomeDaFicha(versao))));
    return ficha.versao === versao ? { arquivo, entradas: Number(ficha.entradas) || 0 } : null;
  } catch {
    return null;
  }
}

// Windows tar (bsdtar, in System32 since Windows 10 1803). Git Bash's, if first in PATH, does not serve.
export const tarDoWindows = (env = process.env) => join(env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
// On Mac tar is bsdtar too, always in /usr/bin (a Homebrew GNU tar would not write "x " lines on stderr).
export const tarDoSistema = (plataforma = process.platform) => (plataforma === "darwin" ? "/usr/bin/tar" : tarDoWindows());

// An `extrair(arquivo, destino)` for the engine's instalarDoPacote. With -v bsdtar writes a line "x <path>" per
// entry on stderr: counted against `entradas`, give the fraction for `aoAndar`. Returns promise of { status, stderr }
// (stderr without "x " lines, up to 4000 characters).
export function extrairComTar({ tar = tarDoSistema(), entradas = 0, aoAndar = () => {}, gerar = spawn } = {}) {
  return (arquivo, destino) => new Promise((ok) => {
    let filho;
    try {
      filho = gerar(tar, ["-xvf", arquivo, "-C", destino], { shell: false, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    } catch (e) { ok({ status: 1, stderr: String(e?.message ?? e) }); return; }
    let resto = "", stderr = "", feitas = 0;
    const linha = (l) => {
      if (!l.trim()) return;
      if (l.startsWith("x ")) {
        feitas++;
        if (entradas > 0) try { aoAndar(Math.min(1, feitas / entradas)); } catch { /* the bar does not break extraction */ }
      } else if (stderr.length < 4000) stderr += `${l}\n`;
    };
    filho.stderr.setEncoding("utf8");
    filho.stderr.on("data", (p) => {
      resto += p;
      const linhas = resto.split(/\r?\n/);
      resto = linhas.pop();
      for (const l of linhas) linha(l);
    });
    filho.on("error", (e) => ok({ status: 1, stderr: `${stderr}${e.message}\n` }));
    filho.on("close", (status) => { linha(resto); ok({ status, stderr }); });
  });
}
