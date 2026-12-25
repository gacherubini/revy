// Folder of each card. The work happens in estado/esteira/<number>/ (outside git); decisions and spec
// are published in the workspace, in Projects/<project>/esteira/<number>-<title>/ (never in the card repo).
// The check and preparation commands live in the project's INSTRUCOES.md. `sincronizar` is the brain commit
// ({ raiz, mensagem, apenas }), injected so tests do not touch a real git.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { slugDoNome } from "../agente/agentes.mjs";
import { pastaEsteira } from "../comum/caminhos.mjs";
import { gravarAtomico } from "../comum/util.mjs";
import { evento, mudar, vencidosParaLimpar } from "./cards.mjs";
import { repoValido } from "./config.mjs";
import { conferirDesign } from "./etapas.mjs";
import { indexar, tirarDoIndice } from "../empresa/indices.mjs";
import { ARQUIVOS_DO_PLANO, PASTA_DOS_ANEXOS, anexosDaPasta } from "./plano.mjs";
import { comFontes } from "./ver-tela.mjs";

const PROJETO_VALIDO = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));

function exigirProjeto(projeto) {
  if (typeof projeto !== "string" || !PROJETO_VALIDO.test(projeto) || projeto.includes("..")) throw new Error(`projeto inválido: ${projeto}`);
  return projeto;
}
function exigirNumero(numero) {
  if (!Number.isInteger(Number(numero)) || Number(numero) <= 0) throw new Error(`número de card inválido: ${numero}`);
  return Number(numero);
}
const dentro = (base, alvo) => { const r = relative(resolve(base), resolve(alvo)); return r !== "" && r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r); };

export function pastaDeTrabalho(raiz, numero) {
  const pasta = join(pastaEsteira(raiz), String(exigirNumero(numero)));
  mkdirSync(pasta, { recursive: true });
  return pasta;
}

// Owner attachments (screenshots, PDFs): copies in anexos/, inside the folder every stage may already read. Returns the copy paths.
const pastaDosAnexos = (raiz, numero) => join(pastaEsteira(raiz), String(exigirNumero(numero)), PASTA_DOS_ANEXOS);
export function guardarAnexos(raiz, numero, arquivos = []) {
  if (!arquivos?.length) return [];
  const pasta = pastaDosAnexos(raiz, numero);
  mkdirSync(pasta, { recursive: true });
  return arquivos.map((de) => { const para = join(pasta, basename(de)); copyFileSync(de, para); return para; });
}
export const anexosDoCard = (raiz, numero) => anexosDaPasta(join(pastaEsteira(raiz), String(exigirNumero(numero))));

// Browser of the QA stage (own Chromium): the screenshots stay (the dashboard and PR show them); the profile is temporary,
// deleted by rodarEtapa at the end of the stage. Only the paths: whoever runs the stage creates the folders.
export function pastasDoNavegador(raiz, numero) {
  const base = join(pastaEsteira(raiz), String(exigirNumero(numero)));
  return { saida: join(base, "prints"), perfil: join(base, "navegador-perfil") };
}

// Profile left over from an interrupted stage (deploy, dashboard crash): recuperar deletes it before resuming the card.
export function apagarPerfilQueSobrou(raiz, numero) {
  const { perfil } = pastasDoNavegador(raiz, numero);
  if (!existsSync(perfil)) return false;
  rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return true;
}

// Card without a project in the brain (repo no Projects/<slug> cites): there is nowhere to publish.
export const pastaNoBrain = (card) => (card.projeto == null ? null : `Projects/${exigirProjeto(card.projeto)}/esteira/${exigirNumero(card.numero)}-${slugDoNome(card.titulo)}`);

const commit = (r) => (r?.status === "ocupado" ? "pendente" : r?.status === "limpo" ? "sem-mudanca" : "feito");

// `pulados`: the design.html Design would not accept (rewritten later by another stage) stays out of the brain, with the reason.
export async function publicar(raiz, card, { sincronizar, tentativas = 3, pausaMs = 2000 }) {
  const origem = join(pastaEsteira(raiz), String(exigirNumero(card.numero)));
  const rel = pastaNoBrain(card);
  if (rel === null) return { commit: "sem-projeto", pulados: [] };
  const caminhos = [], pulados = [];
  for (const nome of Object.values(ARQUIVOS_DO_PLANO)) {
    const de = join(origem, nome);
    if (!existsSync(de)) continue;
    if (nome === "design.html") {
      const d = conferirDesign(de);
      if (!d.ok) { pulados.push({ arquivo: nome, motivo: d.motivo }); continue; }
    }
    // In the brain the screen is read outside the dashboard: the fonts go inside it.
    gravarAtomico(join(raiz, rel, nome), nome === "design.html" ? comFontes(readFileSync(de, "utf8")) : readFileSync(de));
    caminhos.push(`${rel}/${nome}`);
  }
  if (!caminhos.length) return { commit: "sem-mudanca", pulados };
  // Every brain folder has an index: without it the card folder is a lint error on main, which showed up for every agent.
  caminhos.push(...indexar(raiz, caminhos));
  let r;
  for (let i = 0; i < tentativas; i++) {
    if (i > 0) await dormir(pausaMs);
    r = await sincronizar({ raiz, mensagem: `Update card ${card.numero} decisions and spec`, apenas: caminhos });
    if (r?.status !== "ocupado") break;
  }
  return { commit: commit(r), pulados };
}

const LINHA = (campo) => new RegExp(`^${campo}:[ \\t]*\`(.*)\`[ \\t]*$`, "m");
const arquivoInstrucoes = (raiz, projeto) => join(raiz, "Projects", exigirProjeto(projeto), "INSTRUCOES.md");

// `arquivo`: the instructions the owner approved, on a chat task (plano-do-dono.mjs); null is no instructions. Without it, the project's apply.
export function lerComandos(raiz, projeto, arquivo = undefined) {
  if (projeto == null || arquivo === null) return { checagem: "", preparo: "" };
  let texto = "";
  try { texto = readFileSync(arquivo ?? arquivoInstrucoes(raiz, projeto), "utf8"); } catch { /* without a file: all empty */ }
  return { checagem: texto.match(LINHA("Checagem"))?.[1] ?? "", preparo: texto.match(LINHA("Preparo"))?.[1] ?? "" };
}

export function instrucoesDoProjeto(raiz, projeto) {
  if (projeto == null || typeof projeto !== "string" || !PROJETO_VALIDO.test(projeto) || projeto.includes("..")) return null;
  const arquivo = arquivoInstrucoes(raiz, projeto);
  return existsSync(arquivo) ? arquivo : null;
}

const escapar = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LINHA_REPO = /^\s*[-*]?\s*Repos?:/i;

function lerTexto(arquivo) { try { return readFileSync(arquivo, "utf8"); } catch { return ""; } }

const nomesDosProjetos = (raiz) => {
  let nomes = [];
  try { nomes = readdirSync(join(raiz, "Projects"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { /* without Projects */ }
  return nomes.filter((n) => n.toLowerCase() !== "repos" && PROJETO_VALIDO.test(n) && !n.includes("..")).sort();
};
function citaORepo(raiz, projeto, slug) {
  const pasta = join(raiz, "Projects", projeto);
  try {
    const j = JSON.parse(lerTexto(join(pasta, "projeto.json")));
    const lista = [j?.repo, ...(Array.isArray(j?.repos) ? j.repos : [])];
    if (lista.some((r) => typeof r === "string" && r.trim().toLowerCase() === slug)) return true;
  } catch { /* without projeto.json or unreadable: falls back to INSTRUCOES.md */ }
  const palavra = new RegExp(`(^|[\\s\`(,/])${escapar(slug)}(?=$|[\\s\`),;:]|\\.(?:\\s|$))`, "i");
  return lerTexto(join(pasta, "INSTRUCOES.md")).split(/\r?\n/).some((l) => LINHA_REPO.test(l) && palavra.test(l));
}

// The workspace projects with the repos each one names (projeto.json or the Repo:/Repos: line); [] for one that says none.
export function projetosComRepos(raiz) {
  return nomesDosProjetos(raiz).map((nome) => {
    const pasta = join(raiz, "Projects", nome), achados = [];
    try { const j = JSON.parse(lerTexto(join(pasta, "projeto.json"))); achados.push(j?.repo, ...(Array.isArray(j?.repos) ? j.repos : [])); } catch { /* without projeto.json */ }
    for (const l of lerTexto(join(pasta, "INSTRUCOES.md")).split(/\r?\n/)) if (LINHA_REPO.test(l)) achados.push(...l.replace(/https?:\/\/(?:www\.)?github\.com\//gi, "").split(/[\s`(),;:]+/).map((x) => x.replace(/\.git$|\.$/i, "")));
    return { nome, repos: [...new Map(achados.map((r) => (typeof r === "string" ? repoValido(r.trim()) : null)).filter(Boolean).map((r) => [r.toLowerCase(), r])).values()] };
  });
}

// Projects/<slug> whose projeto.json or the Repo:/Repos: line of INSTRUCOES.md names the repo. The Projects/repos index never matches.
export function projetoDoRepo(raiz, slug) {
  const alvo = String(slug ?? "").trim().toLowerCase();
  if (!alvo) return { projeto: null, outros: [] };
  const achados = nomesDosProjetos(raiz).filter((n) => citaORepo(raiz, n, alvo));
  return { projeto: achados[0] ?? null, outros: achados.slice(1) };
}

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };

export async function limpar(raiz, banco, agora, { sincronizar }) {
  const base = real(pastaEsteira(raiz));
  let apagados = 0;
  const removidos = [];
  for (const card of await vencidosParaLimpar(banco, agora)) {
    try {
      const semProjeto = card.projeto == null;
      if (!semProjeto) exigirProjeto(card.projeto);
      const numero = exigirNumero(card.numero);
      const baseBrain = semProjeto ? null : real(join(raiz, "Projects", card.projeto, "esteira"));
      const trabalho = join(base, String(numero));
      // Only deletes inside Projects/<project>/esteira/ and estado/esteira/ (real paths).
      const alvos = [];
      let nomes = [];
      try { if (baseBrain) nomes = readdirSync(baseBrain); } catch { /* without folder */ }
      for (const n of nomes) if (n.startsWith(`${numero}-`) && dentro(baseBrain, join(baseBrain, n))) alvos.push(n);
      if (!dentro(base, trabalho)) throw new Error("pasta de trabalho fora de estado/esteira");
      for (const n of alvos) {
        rmSync(join(baseBrain, n), { recursive: true, force: true });
        const rel = `Projects/${card.projeto}/esteira/${n}`, indice = tirarDoIndice(raiz, rel);
        removidos.push(`${rel}/`, ...(indice && !removidos.includes(indice) ? [indice] : []));
      }
      rmSync(trabalho, { recursive: true, force: true });
      await evento(banco, card.numero, "limpo", { brain: alvos });
      await mudar(banco, card.numero, { limpoEm: agora });
      apagados++;
    } catch (e) {
      console.warn(`limpeza do card ${card.numero} falhou: ${e.message}`);
      await evento(banco, card.numero, "erro", { limpeza: e.message }).catch(() => {});
      await mudar(banco, card.numero, { limpoEm: agora }).catch(() => {});
    }
  }
  if (removidos.length) await sincronizar({ raiz, mensagem: "Remove pipeline folders of finished cards", apenas: removidos });
  return { apagados };
}
