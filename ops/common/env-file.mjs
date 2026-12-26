// Writes a variable to the root .env without touching the rest: other lines and comments stay as they are.
// The line for `nome` is replaced in place; if it does not exist, it goes at the end; `null` removes the line.
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const NOME = /^[A-Z_][A-Z0-9_]*$/;

export function definirVariavel(raiz, nome, valor) {
  if (typeof nome !== "string" || !NOME.test(nome)) throw new Error(`nome de variável inválido: ${nome}`);
  if (valor !== null && (typeof valor !== "string" || /[\r\n]/.test(valor))) throw new Error("o valor não pode ter quebra de linha");
  const arquivo = join(raiz, ".env");
  const existe = existsSync(arquivo);
  if (!existe && valor === null) return;
  const linhas = existe ? readFileSync(arquivo, "utf8").split(/\r?\n/) : [];
  if (linhas.length && linhas[linhas.length - 1] === "") linhas.pop();
  const eDela = (l) => new RegExp(`^[ \t]*(export[ \t]+)?${nome}[ \t]*=`).test(l);
  const novas = [];
  let achou = false;
  for (const l of linhas) {
    if (!eDela(l)) { novas.push(l); continue; }
    if (valor === null || achou) continue; // repeated: only the first stays
    novas.push(`${nome}=${valor}`);
    achou = true;
  }
  if (valor !== null && !achou) novas.push(`${nome}=${valor}`);
  const temporario = arquivo + ".tmp";
  writeFileSync(temporario, novas.length ? novas.join("\n") + "\n" : "", { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(temporario, 0o600);
  renameSync(temporario, arquivo);
}

// Reads the root .env variables: name -> value (without outer quotes). Missing file: {}.
export function lerVariaveis(raiz) {
  const arquivo = join(raiz, ".env");
  if (!existsSync(arquivo)) return {};
  const saida = {};
  for (const l of readFileSync(arquivo, "utf8").split(/\r?\n/)) {
    const m = /^[ \t]*(?:export[ \t]+)?([A-Z_][A-Z0-9_]*)[ \t]*=(.*)$/.exec(l);
    if (!m) continue;
    let v = m[2].trim();
    if (v.length >= 2 && /^(["']).*\1$/.test(v)) v = v.slice(1, -1);
    if (!(m[1] in saida)) saida[m[1]] = v;
  }
  return saida;
}
