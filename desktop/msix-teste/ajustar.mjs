// As mudanças para a loja, aplicadas só na hora de montar o teste (o código do app no branch não muda). Dentro do MSIX,
// um programa do pacote não roda a partir de um neto do app: então os programas saem para %USERPROFILE%\.revy-loja e os
// dados vão para lá também (fora do AppData, que só o pacote enxerga).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const trocar = (arquivo, de, para) => {
  const caminho = join(import.meta.dirname, "..", arquivo), texto = readFileSync(caminho, "utf8");
  if (!texto.includes(de)) throw new Error(`não achei o trecho em ${arquivo}`);
  writeFileSync(caminho, texto.replace(de, () => para));
};
trocar("local/caminhos.mjs", 'import { existsSync } from "node:fs";', 'import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";');
trocar("local/caminhos.mjs", "export function recursos({ resourcesPath = process.resourcesPath, existe = existsSync } = {}) {", `export function foraDoPacote() {
  const versao = JSON.parse(readFileSync(join(DESKTOP, "package.json"), "utf8")).version;
  const base = join(process.env.USERPROFILE, ".revy-loja", versao), pronto = join(base, ".pronto");
  if (!existsSync(pronto)) {
    const antes = Date.now();
    rmSync(base, { recursive: true, force: true });
    for (const p of ["motor", "postgres", "mingit", "npm", "openclaw", "node-real"]) cpSync(join(process.resourcesPath, p), join(base, p), { recursive: true });
    writeFileSync(pronto, String(Date.now() - antes));
  }
  return base;
}

export function recursos({ resourcesPath = process.windowsStore ? foraDoPacote() : process.resourcesPath, existe = existsSync } = {}) {`);
trocar("local/modo-local.mjs", 'import { gitDoMinGit } from "./caminhos.mjs";', 'import { foraDoPacote, gitDoMinGit } from "./caminhos.mjs";');
trocar("local/modo-local.mjs", "export function garantirNode(exe) {", 'export function garantirNode(exe) {\n  if (process.windowsStore) return join(foraDoPacote(), "node-real", "node.exe");');
trocar("main.mjs", 'if (process.env.REVY_DADOS) app.setPath("userData", process.env.REVY_DADOS);', 'if (process.env.REVY_DADOS) app.setPath("userData", process.env.REVY_DADOS);\nelse if (process.windowsStore) app.setPath("userData", join(process.env.USERPROFILE, ".revy-loja", "dados"));');
trocar("main.mjs", "function ligarAtualizacao() {", "function ligarAtualizacao() {\n  if (process.windowsStore) return;");
