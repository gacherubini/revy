// Aging memory (company agent spec, section 5). Each MEMORY.md fact (company,
// Spaces/, Projects/) has the date of the last confirmation: "(conf. YYYY-MM-DD)" at the end of the line.
// A line without "(conf. ...)" counts as confirmed on the day of the last commit that touched it (git blame);
// without git, the date that opens the line counts. The date that opens the line ("- YYYY-MM-DD: fact", which lint
// requires) is when the fact came in and does not change: only the "(conf. ...)" is renewed.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { erro, gravarAtomico } from "../common/util.mjs";
import { escreverFato, fatosDe, lerFato, UNICOS } from "./facts.mjs";
import { noFuso } from "../common/timezone.mjs";

export const PRAZO_DIAS = 60;
const DIA_MS = 24 * 60 * 60 * 1000;
const CONF = /\s*\(conf\. (\d{4}-\d{2}-\d{2})\)\s*$/;
const DATA_DA_LINHA = /^- (\d{4}-\d{2}-\d{2}): \S/;
const FUSO = noFuso("en-CA", {});

export const diaDe = (ms) => FUSO.format(new Date(ms));
export const ehMemoria = (rel) => rel === "MEMORY.md" || /^(Spaces|Projects)\/[^/]+\/MEMORY\.md$/.test(rel);

export const comConf = (linha, dia) => `${linha.replace(CONF, "")} (conf. ${dia})`;

// The commit day of each line (index 0 = line 1). File outside git or git missing: null.
export function blameDasLinhas(raiz, rel) {
  try {
    const saida = execFileSync("git", ["blame", "--line-porcelain", "--", rel], { cwd: raiz, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 16 * 1024 * 1024 });
    return saida.split(/\r?\n/).filter((l) => l.startsWith("committer-time ")).map((l) => diaDe(Number(l.slice(15)) * 1000));
  } catch {
    return null;
  }
}

function arquivosDeMemoria(raiz) {
  const achados = existsSync(join(raiz, "MEMORY.md")) ? ["MEMORY.md"] : [];
  for (const pasta of ["Spaces", "Projects"]) {
    if (!existsSync(join(raiz, pasta))) continue;
    for (const e of readdirSync(join(raiz, pasta), { withFileTypes: true })) {
      if (e.isDirectory() && existsSync(join(raiz, pasta, e.name, "MEMORY.md"))) achados.push(`${pasta}/${e.name}/MEMORY.md`);
    }
  }
  return achados;
}

// All facts ("- YYYY-MM-DD: ...") with the last confirmation day.
// `blame(rel)` can be swapped in tests.
export function fatosComConfirmacao(raiz, { blame = (rel) => blameDasLinhas(raiz, rel) } = {}) {
  const fatos = [];
  for (const rel of arquivosDeMemoria(raiz)) {
    const linhas = readFileSync(join(raiz, rel), "utf8").split(/\r?\n/);
    let datas;
    linhas.forEach((texto, i) => {
      const m = DATA_DA_LINHA.exec(texto);
      if (!m) return;
      let confirmadoEm = CONF.exec(texto)?.[1];
      if (!confirmadoEm) {
        datas ??= blame(rel) ?? [];
        confirmadoEm = datas[i] ?? m[1];
      }
      fatos.push({ rel, linha: i + 1, texto, confirmadoEm });
    });
  }
  return fatos;
}

export function vencidos(raiz, agora = Date.now(), { prazoDias = PRAZO_DIAS, blame } = {}) {
  const limite = Date.parse(diaDe(agora)) - prazoDias * DIA_MS;
  return fatosComConfirmacao(raiz, blame ? { blame } : undefined).filter((f) => Date.parse(f.confirmadoEm) < limite);
}

// Swap or remove a line by exact text. A line that changed since the proposal: null.
function mexer(conteudo, texto, fazer) {
  const linhas = conteudo.split("\n");
  const i = linhas.findIndex((l) => l.replace(/\r$/, "") === texto);
  if (i < 0) return null;
  const novo = fazer(linhas[i].replace(/\r$/, ""));
  if (novo === null) linhas.splice(i, 1); else linhas[i] = novo;
  return linhas.join("\n");
}
export const renovarLinha = (conteudo, texto, dia) => mexer(conteudo, texto, (l) => comConf(l, dia));
export const removerLinha = (conteudo, texto) => mexer(conteudo, texto, () => null);

// Typed fact (see facts.mjs): writing appends at the end; acting (confirm, resolve, postpone, delete) rewrites the line in place.
const lerArquivo = (raiz, caminho) => { const abs = join(raiz, caminho); return existsSync(abs) ? readFileSync(abs, "utf8") : ""; };
const maisDias = (dia, n) => new Date(Date.parse(dia) + n * DIA_MS).toISOString().slice(0, 10);

// MEMORY.md with CRLF line endings: lerFato does not read a line ending in CR, so the text is normalized first.
export const fatosDoArquivo = (raiz, caminho) => fatosDe(lerArquivo(raiz, caminho).split(/\r?\n/).join("\n"));

// Unique type (owner, stage, contract): the previous live one gets "substituído <today>".
export function gravarFato(raiz, caminho, fato, { hoje }) {
  const f = { data: hoje, ...fato };
  const linhas = lerArquivo(raiz, caminho).split(/\r?\n/);
  if (linhas.at(-1) === "") linhas.pop();
  if (UNICOS.includes(f.tipo)) {
    linhas.forEach((l, i) => {
      const v = lerFato(l);
      if (v && v.tipo === f.tipo && !v.substituido && !v.resolvido) linhas[i] = escreverFato({ ...v, substituido: hoje });
    });
  }
  const linha = escreverFato(f);
  gravarAtomico(join(raiz, caminho), [...linhas, linha].join("\n") + "\n");
  return { mexidos: [caminho], linha };
}

const ACOES = ["conferir", "resolver", "adiar", "apagar"];
export function agirFato(raiz, caminho, { linha, acao }, { hoje }) {
  const linhas = lerArquivo(raiz, caminho).split("\n");
  const i = linhas.findIndex((l) => l.replace(/\r$/, "") === linha);
  if (i < 0) throw erro(409, "a linha mudou ou não existe mais");
  if (!ACOES.includes(acao)) throw erro(400, `ação desconhecida: ${acao}`);
  if (acao === "apagar") linhas.splice(i, 1);
  else {
    const f = lerFato(linha);
    if (!f) throw erro(409, "a linha não é um fato");
    // Note (line without type): confirming renews the "(conf. ...)", like "still valid?"; on a typed fact it only removes "não conferido".
    if (acao === "conferir" && f.tipo === "nota") linhas[i] = comConf(linha, hoje);
    else {
      if (acao === "conferir") f.conferido = true;
      else if (acao === "resolver") f.resolvido = hoje;
      else f.ate = maisDias(hoje, 7);
      linhas[i] = escreverFato(f);
    }
  }
  gravarAtomico(join(raiz, caminho), linhas.join("\n"));
  return { mexidos: [caminho] };
}
