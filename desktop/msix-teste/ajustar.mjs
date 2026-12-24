// As duas mudanças mínimas para a loja, aplicadas só na hora de montar o teste (o código do app no branch não muda).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const trocar = (arquivo, de, para) => {
  const caminho = join(import.meta.dirname, "..", arquivo), texto = readFileSync(caminho, "utf8");
  if (!texto.includes(de)) throw new Error(`não achei o trecho em ${arquivo}`);
  writeFileSync(caminho, texto.replace(de, para));
};
trocar("local/modo-local.mjs", "export function garantirNode(exe) {", `export function garantirNode(exe) {
  if (process.windowsStore) {
    const de = join(process.resourcesPath, "node-real", "node.exe"), pasta = join(process.env.USERPROFILE, ".revy-loja"), para = join(pasta, "node.exe");
    mkdirSync(pasta, { recursive: true });
    if (!existsSync(para) || statSync(para).size !== statSync(de).size) copyFileSync(de, para);
    return para;
  }`);
trocar("main.mjs", "function ligarAtualizacao() {", "function ligarAtualizacao() {\n  if (process.windowsStore) return;");
