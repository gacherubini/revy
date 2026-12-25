#!/usr/bin/env node
// Joins the source code of GPL and LGPL programs the Windows installer carries (Git, bash and those coming with them), at exact
// version, in dist/Revy-<versão>-codigo-fonte-de-terceiros.tar. Licenses ask it to sit beside the installer. On Mac,
// that of git and libiconv going in the dmg, in ...-codigo-fonte-de-terceiros-mac.tar. Runs after resources.mjs. An unresponsive address stops all: no publishing without sources.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tarDoSistema } from "./local/openclaw-prebuilt.mjs";
import { FONTES_DO_MAC, enderecosDosFontes } from "./third-party.mjs";

const MAC = process.platform === "darwin";
const DESKTOP = dirname(fileURLToPath(import.meta.url)), MINGIT = join(DESKTOP, "recursos", "mingit");
const { version } = JSON.parse(readFileSync(join(DESKTOP, "package.json"), "utf8"));
const enderecos = MAC ? FONTES_DO_MAC : enderecosDosFontes({
  pacotes: readFileSync(join(MINGIT, "etc", "package-versions.txt"), "utf8"),
  runtime: execFileSync(join(MINGIT, "usr", "bin", "uname.exe"), ["-r"], { encoding: "utf8" }),
});
const pasta = join(DESKTOP, "dist", "fontes"), saida = join(DESKTOP, "dist", `Revy-${version}-codigo-fonte-de-terceiros${MAC ? "-mac" : ""}.tar`);
rmSync(pasta, { recursive: true, force: true });
mkdirSync(pasta, { recursive: true });

// mingw and msys have same-named packages (gcc, gettext): mingw already brings the prefix in the file.
const nomeDe = (url) => /^https:\/\/github\.com\/[^/]+\/([^/]+)\/archive\//.test(url) ? `${RegExp.$1}-${basename(url)}` : basename(url);
async function baixar(url) {
  for (let vez = 1; ; vez++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) });
      if (!r.ok) throw new Error(String(r.status));
      const dados = Buffer.from(await r.arrayBuffer());
      if (dados.length < 10_000) throw new Error(`só ${dados.length} bytes`);
      writeFileSync(join(pasta, nomeDe(url)), dados);
      return console.log(`fontes: ${nomeDe(url)} (${(dados.length / 1e6).toFixed(1)} MB)`);
    } catch (e) {
      if (vez === 3) throw new Error(`fontes: ${url}: ${e.message}`);
      await new Promise((ok) => setTimeout(ok, 5000 * vez));
    }
  }
}
const fila = [...enderecos];
await Promise.all(Array.from({ length: 4 }, async () => { while (fila.length) await baixar(fila.shift()); }));
writeFileSync(join(pasta, "README.txt"), `Source code of the GPL, LGPL and MPL programs inside Revy ${version} for ${MAC ? "macOS (Git and\nlibiconv)" : "Windows (Git for Windows, bash and what comes with\nthem)"}, exactly the versions shipped. Revy does not change any of them. Where each file came from:\n\n${enderecos.join("\n")}\n`);
execFileSync(tarDoSistema(), ["-cf", saida, "-C", pasta, "."]);
rmSync(pasta, { recursive: true, force: true });
console.log(`fontes: ${enderecos.length} arquivos em ${saida}`);
