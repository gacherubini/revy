// The preview mold the Prospecting agent creates: one draft per proposal, in the agent work folder (outside git), at
// <prospecting folder>/moldes-rascunho/<name>.<8 hex>/. It is a copy of the `base` mold with a new molde.json: the base's names and
// city, the whole `vitrine` the agent sent and the `conteudo` (content.mjs). Photos come from <folder>/fotos (photos.mjs): the
// Pexels one goes into assets/; the Unsplash one is never copied, conteudo keeps the address at images.unsplash.com and the credit (Unsplash
// API rule). The record of each goes in creditos.json. Before counting, the draft goes through lerMolde and validarMolde,
// like any mold. Approved on the card, it becomes config/prospeccao/moldes/<name>/ in the workspace, in a normal commit by the owner.
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";
import { erro } from "../common/util.mjs";
import { lerCliente } from "../common/client.mjs";
import { pastaDaProspeccao } from "./config.mjs";
import { secoesDoHtml, validarConteudo } from "./content.mjs";
import { arquivoDaFoto, fichaDaFoto } from "./photos.mjs";
import { lerMolde, moldeDe, validarMolde } from "./screenshot.mjs";
import { tokensDaVitrine, TOKENS_PADRAO } from "./showcase.mjs";

export const NOME_MOLDE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const PASTA_RASCUNHO = /^([a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?)\.([0-9a-f]{8})$/;
const MAX_ARQUIVOS = 200;

/** The agent work folder (the same as the screenshots). */
export const pastaDoAgente = (raiz, agente, casa = homedir()) => pastaDaProspeccao(lerCliente(raiz), casa, agente);
export const pastaDosRascunhos = (pastaAgente) => join(pastaAgente, "moldes-rascunho");
export const pastaDasFotos = (pastaAgente) => join(pastaAgente, "fotos");

/** Copies the mold folder, file by file: symlink, folder too deep or too many files stop everything. */
function copiarPasta(origem, destino) {
  let n = 0;
  const pilha = [[origem, destino, 0]];
  while (pilha.length) {
    const [de, para, fundo] = pilha.pop();
    if (fundo > 3) throw erro(400, "O molde base tem pastas fundas demais.");
    mkdirSync(para, { recursive: true });
    for (const nome of readdirSync(de)) {
      const a = join(de, nome), b = join(para, nome), st = lstatSync(a);
      if (st.isSymbolicLink()) throw erro(400, "O molde base tem um symlink.");
      if (st.isDirectory()) { pilha.push([a, b, fundo + 1]); continue; }
      if (!st.isFile()) continue;
      if (++n > MAX_ARQUIVOS) throw erro(400, "O molde base tem arquivos demais.");
      copyFileSync(a, b);
    }
  }
}

/** A draft's folder, checked: name in format and realpath inside the drafts folder, without symlink. */
export function rascunhoDe(pastaAgente, pasta) {
  if (typeof pasta !== "string" || !PASTA_RASCUNHO.test(pasta)) throw erro(400, "Rascunho de molde inválido.");
  const base = pastaDosRascunhos(pastaAgente);
  let real;
  try {
    const caminho = join(realpathSync(base), pasta);
    if (lstatSync(caminho).isSymbolicLink()) throw new Error("symlink");
    real = realpathSync(caminho);
    if (!lstatSync(real).isDirectory()) throw new Error("não é pasta");
    const rel = relative(realpathSync(base), real);
    if (rel !== pasta || rel.includes(sep)) throw new Error("fora");
  } catch { throw erro(404, "O rascunho desse molde não existe mais."); }
  return real;
}

/** Deletes a draft (the name is checked first). Without it: nothing. */
export function apagarRascunhoDoMolde(pastaAgente, pasta) {
  try { rmSync(rascunhoDe(pastaAgente, pasta), { recursive: true, force: true }); } catch { /* no longer exists */ }
}

/** The whole `vitrine` block: every required token (the 1080×1350 composition always closes), in the showcase.mjs format. */
export function vitrineCompleta(bruto) {
  if (bruto === null || typeof bruto !== "object" || Array.isArray(bruto)) throw erro(400, "Mande a vitrine com todos os tokens: " + Object.keys(TOKENS_PADRAO).join(", ") + ".");
  const falta = Object.keys(TOKENS_PADRAO).filter((k) => !Object.hasOwn(bruto, k));
  if (falta.length) throw erro(400, `Faltam tokens da vitrine: ${falta.join(", ")}.`);
  try { return tokensDaVitrine(bruto); } catch (e) { throw erro(400, e.message.replace(/^molde: /, "")); }
}

const contar = (n, um, varios) => (n ? `${n} ${n === 1 ? um : varios}` : null);
/** The card line: what changes relative to the base. */
export function resumoDoConteudo(conteudo, secoesDaBase = []) {
  const c = conteudo ?? {};
  const ocultas = c.secoes ? secoesDaBase.filter((s) => !c.secoes.includes(s)).length : 0;
  return [
    contar(c.textos?.length, "texto", "textos"), contar(Object.keys(c.cores ?? {}).length, "cor", "cores"),
    contar(Object.keys(c.familias ?? {}).length, "fonte", "fontes"), contar(c.fotos?.length, "foto", "fotos"),
    ocultas ? `${ocultas} ${ocultas === 1 ? "seção oculta" : "seções ocultas"}` : null,
    c.secoes && !ocultas ? "seções reordenadas" : null,
  ].filter(Boolean).join(", ") || "só a vitrine";
}

/**
 * Assembles the draft and checks it as a mold. `args` = { nome, base, atualizar, vitrine, textos, secoes, cores, familias, fontes,
 * fotos: [{ slot, foto, alt }] } (what the agent sent).
 * Returns { pasta, nome, base, atualizar, resumo, creditos }. On failure: deletes what it assembled and throws 400 with the reasons.
 */
export function montarRascunho({ raiz, pastaAgente, args }) {
  const nome = args.nome;
  if (typeof nome !== "string" || !NOME_MOLDE.test(nome)) throw erro(400, "O nome do molde deve ter de 1 a 40 letras minúsculas, números ou hífen (ex.: estetica).");
  const atualizar = args.atualizar === true;
  if (args.atualizar !== undefined && typeof args.atualizar !== "boolean") throw erro(400, "atualizar deve ser true ou false.");
  const existe = (() => { try { moldeDe(raiz, nome); return true; } catch { return false; } })();
  if (existe && !atualizar) throw erro(409, `Já existe um molde ${nome}. Para mudar esse molde, mande atualizar: true; para um molde novo, outro nome.`);
  if (!existe && atualizar) throw erro(400, `Não existe molde ${nome} para atualizar.`);
  let pastaBase;
  try { pastaBase = moldeDe(raiz, typeof args.base === "string" ? args.base : ""); } catch { throw erro(400, "A base deve ser um dos moldes disponíveis."); }
  const molde = lerMolde(pastaBase);
  const vitrine = vitrineCompleta(args.vitrine);

  // The photos: the id buscar_fotos/baixar_foto returned becomes assets/foto-<hash>.jpg (Pexels) or the photo address at
  // images.unsplash.com with the credit (Unsplash: no file); the record goes along.
  const fotosPedidas = args.fotos === undefined ? [] : args.fotos;
  if (!Array.isArray(fotosPedidas)) throw erro(400, "fotos deve ser uma lista de { slot, foto, alt }.");
  const creditos = [], copiar = [];
  const fotos = fotosPedidas.map((f, i) => {
    if (f === null || typeof f !== "object" || Array.isArray(f)) throw erro(400, `fotos[${i}] deve ser { slot, foto, alt }.`);
    const ficha = fichaDaFoto(pastaDasFotos(pastaAgente), f.foto);
    if (!ficha) throw erro(400, `fotos[${i}]: a foto ${String(f.foto ?? "").slice(0, 60)} não foi escolhida; chame baixar_foto antes.`);
    const alt = f.alt !== undefined && { alt: f.alt };
    if (ficha.fonte === "unsplash") {
      creditos.push({ url: ficha.url, slot: f.slot, fonte: "unsplash", autor: ficha.autor, perfil: ficha.perfil, pagina: ficha.pagina, licenca: ficha.licenca });
      return { slot: f.slot, arquivo: ficha.url, ...alt, credito: { nome: ficha.autor, perfil: ficha.perfil } };
    }
    const arquivo = `assets/${arquivoDaFoto(f.foto)}`;
    copiar.push([join(pastaDasFotos(pastaAgente), `${f.foto}.jpg`), arquivo]);
    creditos.push({ arquivo, slot: f.slot, fonte: ficha.fonte, autor: ficha.autor, pagina: ficha.pagina, licenca: ficha.licenca });
    return { slot: f.slot, arquivo, ...alt };
  });
  const bruto = Object.fromEntries(["textos", "secoes", "cores", "familias", "fontes"].filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
  if (fotos.length) bruto.fotos = fotos;
  let conteudo;
  try { conteudo = validarConteudo(bruto); } catch (e) { throw erro(400, e.message); }
  // A base that already has `conteudo` (a mold the agent made): the new one replaces it whole, over the same HTML (ver_molde shows the current one).

  const raizRascunhos = pastaDosRascunhos(pastaAgente);
  mkdirSync(raizRascunhos, { recursive: true });
  const pasta = `${nome}.${randomBytes(4).toString("hex")}`;
  const destino = join(raizRascunhos, pasta);
  try {
    copiarPasta(pastaBase, destino);
    // The base's creditos.json does not apply to this one; the base photos stay (the slot that did not change uses its own).
    rmSync(join(destino, "creditos.json"), { force: true });
    mkdirSync(join(destino, "assets"), { recursive: true });
    for (const [de, para] of copiar) copyFileSync(de, join(destino, para));
    // The base photo every <img> replaced no longer shows (the mold's 3 MB cap counts): leaves, unless the CSS uses it.
    let css = "";
    try { css = readFileSync(join(destino, "styles.css"), "utf8"); } catch { /* no CSS */ }
    for (const f of fotos) if (!css.includes(f.slot.slice("assets/".length))) rmSync(join(destino, f.slot), { force: true });
    const json = { nomes: molde.nomes, cidadeMolde: molde.cidadeMolde, vitrine, ...(conteudo && Object.keys(conteudo).length && { conteudo }) };
    writeFileSync(join(destino, "molde.json"), `${JSON.stringify(json, null, 2)}\n`);
    if (creditos.length) writeFileSync(join(destino, "creditos.json"), `${JSON.stringify(creditos, null, 2)}\n`);
    let conferido;
    try { conferido = validarMolde(destino, lerMolde(destino)); } catch (e) { conferido = { ok: false, avisos: [e.message] }; }
    if (!conferido.ok) throw erro(400, `O molde não passou na conferência: ${conferido.avisos.slice(0, 8).join("; ")}.`);
  } catch (e) {
    rmSync(destino, { recursive: true, force: true });
    throw e;
  }
  let secoesDaBase = [];
  try { secoesDaBase = (secoesDoHtml(readFileSync(join(pastaBase, "index.html"), "utf8")) ?? []).map((s) => s.chave); } catch { /* only the summary */ }
  return { pasta, nome, base: args.base, atualizar, resumo: resumoDoConteudo(conteudo, secoesDaBase), creditos: creditos.map(({ fonte, autor, licenca }) => ({ fonte, autor, licenca })) };
}

/**
 * Puts the approved draft in config/prospeccao/moldes/<name>/. A mold with that name already exists and the proposal was not to update:
 * 409. Copies to a temporary folder beside it and swaps at once (the old one, if any, leaves afterwards). Returns the folder's
 * relative path for the commit.
 */
export function instalarMolde({ raiz, pastaAgente, dados }) {
  const { nome, pasta } = dados ?? {};
  if (typeof nome !== "string" || !NOME_MOLDE.test(nome) || PASTA_RASCUNHO.exec(String(pasta ?? ""))?.[1] !== nome) throw erro(400, "Proposta de molde inválida.");
  const origem = rascunhoDe(pastaAgente, pasta);
  const moldes = join(raiz, "config", "prospeccao", "moldes");
  mkdirSync(moldes, { recursive: true });
  const alvo = join(moldes, nome);
  const existe = existsSync(alvo);
  if (existe && dados.atualizar !== true) throw erro(409, `Já existe um molde ${nome}; a proposta não era de atualizar.`);
  // The existing folder goes through the same check (no symlink, inside moldes/).
  if (existe) { try { moldeDe(raiz, nome); } catch { throw erro(409, `A pasta do molde ${nome} não é confiável; confira à mão.`); } }
  const temp = join(moldes, `.${nome}.${randomBytes(4).toString("hex")}`);
  const velha = `${temp}-velha`;
  try {
    copiarPasta(origem, temp);
    const conferido = validarMolde(temp, lerMolde(temp));
    if (!conferido.ok) throw erro(409, `O rascunho não passou na conferência: ${conferido.avisos.slice(0, 5).join("; ")}.`);
    if (existe) renameSync(alvo, velha);
    renameSync(temp, alvo);
  } catch (e) {
    rmSync(temp, { recursive: true, force: true });
    if (existe && !existsSync(alvo) && existsSync(velha)) renameSync(velha, alvo);
    throw e;
  }
  rmSync(velha, { recursive: true, force: true });
  return { caminho: `config/prospeccao/moldes/${nome}/`, atualizou: existe };
}

/** The approved mold's commit message: English, without agent or person (goes out as the owner, through git-sync). */
export const mensagemDoMolde = ({ nome, atualizou }) => `${atualizou ? "Update" : "Add"} preview mold ${nome}`;

/**
 * Commits only the mold folder, like the proposals approved on the dashboard: `sincronizar` is git-sync (on the dashboard, in a separate process);
 * a busy git retries up to 5 times. "feito", "sem-mudanca", "pendente" (still busy: the timer commits later), "sem-git" or
 * "falhou"; the mold is already written either way.
 */
export async function commitarMolde({ raiz, caminho, nome, atualizou, sincronizar, pausaMs = 1000 }) {
  try {
    let r;
    for (let i = 0; i < 5; i++) {
      if (i && pausaMs) await new Promise((ok) => setTimeout(ok, pausaMs));
      r = await sincronizar({ raiz, mensagem: mensagemDoMolde({ nome, atualizou }), apenas: [caminho] });
      if (r.status !== "ocupado") break;
    }
    return r.status === "ocupado" ? "pendente" : r.status === "limpo" ? "sem-mudanca" : "feito";
  } catch (e) {
    return /not a git repository/i.test(e.message) ? "sem-git" : "falhou";
  }
}
