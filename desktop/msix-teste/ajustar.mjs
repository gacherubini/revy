// As duas mudanças mínimas para a loja, aplicadas só na hora de montar o teste (o código do app no branch não muda).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const trocar = (arquivo, de, para) => {
  const caminho = join(import.meta.dirname, "..", arquivo), texto = readFileSync(caminho, "utf8");
  if (!texto.includes(de)) throw new Error(`não achei o trecho em ${arquivo}`);
  writeFileSync(caminho, texto.replace(de, para));
};
trocar("local/modo-local.mjs", "export function garantirNode(exe) {", 'export function garantirNode(exe) {\n  if (process.windowsStore) return join(dirname(exe), "node.exe");');
trocar("main.mjs", "function ligarAtualizacao() {", "function ligarAtualizacao() {\n  if (process.windowsStore) return;");
