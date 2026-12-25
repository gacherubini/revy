// The `_indice.md` of each workspace folder: one line per item. Lint demands it (ops/skills/lint.mjs), and whoever writes a new file through the
// server (the Claude Code conversation, the approved proposal, the pipeline) calls `indexar`, which adds only what is missing: a line already
// written never changes.
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { gravarAtomico } from "../common/util.mjs";

// Folders that require `_indice.md`. Skills/ stays out: its index is SKILLS.md.
export const COM_INDICE = ["Spaces", "Projects", "Resources", "Archives"];
export const DATADO = /^\d{4}-\d{2}-\d{2}/;
// Where each folder is a project the line is a link: that is how the index comes out without the projects the person or agent does not see (filtrarLinks).
const DE_PROJETOS = ["Projects", "Archives/projetos"];
const SLUG = /^[A-Za-z0-9][\w.-]*$/;

const cabeNaLinha = (nome) => !/[`\r\n]/.test(nome);
const precisaDeLinha = (nome) => !/^[._]/.test(nome) && !DATADO.test(nome);
/** The folder items its index must cite. */
export const itensDoIndice = (pasta) => readdirSync(pasta).filter(precisaDeLinha).sort();

/** What the index cites: name -> line number. */
export function citadosNoIndice(texto) {
  const citados = new Map();
  texto.split(/\r?\n/).forEach((linha, i) => {
    const m = linha.match(/^\s*-\s*`([^`]+)`/);
    if (m) citados.set(m[1].replace(/\/$/, ""), i + 1);
    // A project index cites the folder by the link (`- [Name](slug/INSTRUCOES.md)`).
    const link = linha.match(/^\s*-\s*\[[^\]]+\]\(([^)/]+)\/INSTRUCOES\.md\)/);
    if (link) citados.set(link[1], i + 1);
  });
  return citados;
}

// Puts the line at the end of the section block (creates the section if missing), before the final blank lines.
export function inserirNaSecao(linhas, secao, nova) {
  let i = linhas.findIndex((l) => l.trim() === secao);
  if (i < 0) { while (linhas.length && !linhas.at(-1).trim()) linhas.pop(); linhas.push("", secao, ""); i = linhas.length - 2; }
  let fim = i + 1;
  while (fim < linhas.length && !linhas[fim].startsWith("## ")) fim++;
  let ult = fim;
  while (ult > i + 1 && !linhas[ult - 1].trim()) ult--;
  if (ult === i + 1) { linhas.splice(i + 1, 0, "", nova); } else linhas.splice(ult, 0, nova);
  return linhas;
}

const tipo = (caminho) => { try { return lstatSync(caminho); } catch { return null; } };
function linhaDe(raiz, pasta, nome) {
  const ehPasta = tipo(join(raiz, pasta, nome))?.isDirectory() === true;
  return ehPasta && DE_PROJETOS.includes(pasta) && SLUG.test(nome) ? `- [${nome}](${nome}/INSTRUCOES.md)` : `- \`${nome}${ehPasta ? "/" : ""}\``;
}
function comLinha(pasta, texto, linha) {
  const fim = texto.includes("\r\n") ? "\r\n" : "\n";
  if (pasta === "Projects" && /^## Ativos\s*$/m.test(texto)) return inserirNaSecao(texto.split(/\r?\n/), "## Ativos", linha).join(fim);
  return `${texto}${!texto || texto.endsWith("\n") ? "" : fim}${linha}${fim}`;
}

/**
 * Puts in the indexes what is missing to find these files: in each folder of the path, the item line; without `_indice.md`, the file is born
 * with everything in it. `caminhos` are relative to the root. `pode(indice)`: false leaves that index as is. `nota` goes in the file
 * line. A folder that is a link is not followed. Returns the indexes it wrote.
 */
export function indexar(raiz, caminhos, { pode = () => true, nota = "" } = {}) {
  const mexidos = new Set();
  for (const caminho of caminhos) {
    const partes = caminho.split("/");
    if (!COM_INDICE.includes(partes[0])) continue;
    for (let i = 1; i < partes.length; i++) {
      const pasta = partes.slice(0, i).join("/"), nome = partes[i], indice = posix.join(pasta, "_indice.md"), arquivo = join(raiz, indice);
      if (partes[i - 1].startsWith(".") || !tipo(join(raiz, pasta))?.isDirectory()) break;
      if (!pode(indice)) continue;
      const atual = tipo(arquivo), final = (n) => linhaDe(raiz, pasta, n) + (nota && n === nome && i === partes.length - 1 ? ` — ${nota}` : "");
      if (!atual) {
        gravarAtomico(arquivo, [`# ${partes[i - 1]}`, "", ...itensDoIndice(join(raiz, pasta)).filter(cabeNaLinha).map(final), ""].join("\n"));
      } else {
        if (!atual.isFile() || !precisaDeLinha(nome) || !cabeNaLinha(nome)) continue;
        const texto = readFileSync(arquivo, "utf8");
        if (citadosNoIndice(texto).has(nome)) continue;
        gravarAtomico(arquivo, comLinha(pasta, texto, final(nome)));
      }
      mexidos.add(indice);
    }
  }
  return [...mexidos];
}

/** Removes from the folder index the line of an item that left it. Returns the index it wrote, or null. */
export function tirarDoIndice(raiz, caminho) {
  const indice = posix.join(posix.dirname(caminho), "_indice.md"), arquivo = join(raiz, indice);
  if (!tipo(arquivo)?.isFile()) return null;
  const texto = readFileSync(arquivo, "utf8"), linha = citadosNoIndice(texto).get(posix.basename(caminho));
  if (!linha) return null;
  const linhas = texto.split("\n");
  linhas.splice(linha - 1, 1);
  gravarAtomico(arquivo, linhas.join("\n"));
  return indice;
}
