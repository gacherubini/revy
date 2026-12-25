// Weekly cleanup of the brain folder: finds what to propose, touches nothing (proporLimpeza in
// ops/empresa/brain.mjs proposes, on Monday's harvest).
//   repetidas   a MEMORY.md or LEARNINGS.md line repeating another in the same file (date, author and
//               confirmation do not count); the proposal removes the repeated ones and keeps the first
//   paradas     .md of Resources/ or Spaces/ without commit or agent reading for DIAS_PARADO days;
//               the proposal moves it to Archives/, on the same path
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { gravarAtomico } from "../comum/util.mjs";
import { arquivoLeituras } from "../comum/caminhos.mjs";

// ---- Reading log ----
// Last reading of each brain folder file by the agent (brain__ler), so the weekly cleanup
// (below) knows what nobody opens. Kept in estado/leituras.json, outside git: it changes on every read.
// `desde` marks the start of the log; before 90 days of it, "never read" means nothing.
// Several processes (one MCP per person) write the same file; losing a date in a race does not matter.

export function lerLeituras(raiz) {
  try {
    const j = JSON.parse(readFileSync(arquivoLeituras(raiz), "utf8"));
    if (j && typeof j.desde === "string" && j.arquivos && typeof j.arquivos === "object") return j;
  } catch { /* no log yet */ }
  return null;
}

export function marcarLeitura(raiz, caminho, agora = Date.now()) {
  try {
    const rel = posix.normalize(String(caminho ?? "").replace(/\\/g, "/")).replace(/^\.\//, "");
    if (!rel.endsWith(".md") || rel.startsWith("..") || rel.startsWith("/")) return;
    const hoje = new Date(agora).toISOString().slice(0, 10);
    const atual = lerLeituras(raiz) ?? { desde: hoje, arquivos: {} };
    if (atual.arquivos[rel] === hoje) return;
    gravarAtomico(arquivoLeituras(raiz), JSON.stringify({ ...atual, arquivos: { ...atual.arquivos, [rel]: hoje } }) + "\n");
  } catch { /* recording the read never gets in the way of reading */ }
}

// ---- Limpeza ----
export const DIAS_PARADO = 90;
export const MAX_POR_TIPO = 10;
const DIA = 24 * 60 * 60 * 1000;

// The fact without what changes from one copy to another: "- 2026-10-01: X (via @ana) (conf. 2026-10-02)" -> "x".
export const fatoDe = (linha) => linha
  .replace(/^\s*-\s*/, "")
  .replace(/^\d{4}-\d{2}-\d{2}:\s*/, "")
  .replace(/\s*\((via @[^)]*|conf\. [^)]*)\)/g, "")
  .toLowerCase().replace(/\s+/g, " ").replace(/[.;!\s]+$/, "").trim();

// The text without the repeated lines, or null if there is no repeat.
export function semRepetidas(texto) {
  const vistos = new Set();
  let tirou = 0;
  const linhas = texto.split("\n").filter((l) => {
    if (!/^\s*-\s+\S/.test(l)) return true;
    const f = fatoDe(l);
    if (!f) return true;
    if (vistos.has(f)) { tirou++; return false; }
    vistos.add(f);
    return true;
  });
  return tirou ? { texto: linhas.join("\n"), tirou } : null;
}

const git = (raiz, args) => execFileSync("git", args, { cwd: raiz, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
const arquivosNoGit = (raiz) => git(raiz, ["ls-files", "-z", "--", "*.md"]).split("\0").filter(Boolean);
const daEmpresa = (rel) => !/^(privado|ops|config|estado|docs|site|node_modules)\//.test(rel) && !rel.split("/").some((p) => p.startsWith("."));

export function repetidas(raiz, { arquivos = arquivosNoGit(raiz) } = {}) {
  const achados = [];
  for (const rel of arquivos.filter(daEmpresa).filter((r) => /(^|\/)(MEMORY|LEARNINGS)\.md$/.test(r) && !r.startsWith("Archives/"))) {
    let texto;
    try { texto = readFileSync(join(raiz, rel), "utf8"); } catch { continue; }
    const r = semRepetidas(texto);
    if (r) achados.push({ caminho: rel, atual: texto, conteudo: r.texto, tirou: r.tirou });
  }
  return achados.slice(0, MAX_POR_TIPO);
}

// Last commit of each file, in a single pass of the log.
function ultimoCommit(raiz) {
  const datas = new Map();
  let quando = null;
  for (const l of git(raiz, ["log", "--format=@%cI", "--name-only", "--", "Resources", "Spaces"]).split("\n")) {
    if (l.startsWith("@")) quando = Date.parse(l.slice(1));
    else if (l && !datas.has(l)) datas.set(l, quando);
  }
  return datas;
}

export function paradas(raiz, { agora = Date.now(), arquivos = arquivosNoGit(raiz), commits = ultimoCommit(raiz), leituras = lerLeituras(raiz) } = {}) {
  if (!leituras) return [];
  const limite = agora - DIAS_PARADO * DIA;
  const registroVelho = Date.parse(leituras.desde) <= limite;
  return arquivos
    .filter((rel) => /^(Resources|Spaces)\//.test(rel) && daEmpresa(rel) && !/(^|\/)(_indice|MEMORY|LEARNINGS)\.md$/.test(rel))
    .filter((rel) => {
      const mudou = commits.get(rel);
      if (!Number.isFinite(mudou) || mudou > limite) return false;
      const lido = leituras.arquivos[rel];
      return lido ? Date.parse(lido) <= limite : registroVelho;
    })
    .slice(0, MAX_POR_TIPO)
    .map((rel) => ({ caminho: rel, destino: posix.join("Archives", rel), mudouEm: new Date(commits.get(rel)).toISOString().slice(0, 10), lidoEm: leituras.arquivos[rel] ?? null }));
}
