// The Queue: reads gosom's CSV, evaluates each store by the niche and agent list criteria, classifies and audits the
// site and reads its HTML safely. Port of the old system's lib/criterios.mjs (refusal order, constants and
// reason texts unchanged); site reading comes from the old fila.mjs's buscarUmaVez/buscarHtml, now
// without following redirect by itself and never talking to a private or loopback address.
// A site's HTML is third-party data: here it is only read by regular expression, never executed; whatever goes further
// (screen, round) goes through `textoDoHtml`.
import { request as pedirHttp } from "node:http";
import { request as pedirHttps } from "node:https";
import { Script, createContext } from "node:vm";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { ehEnderecoPublico, lookupPublico, urlPermitida } from "../comum/endereco-publico.mjs";
import { PROSPECCAO_PADRAO } from "./config.mjs";
import { marcarPerdido } from "./etapas.mjs";
import { LISTAS_PADRAO, compilar } from "./nichos.mjs";
import { chaveTelefone, ehCelular, normalizar, paraE164 } from "./regras.mjs";

/**
 * @typedef {Object} Loja
 * @property {string} id place_id (or cid)
 * @property {string} nome
 * @property {string} categoria
 * @property {string|null} site
 * @property {string|null} telefone E.164, or null if empty/invalid
 * @property {number} avaliacoes
 * @property {number} nota 0 when empty or invalid
 * @property {string|null} foto Maps thumbnail at large size
 * @property {string} cidade
 * @property {string} endereco
 */

// Whole word: without a letter or digit glued before or after. The term is owner text, not regex: goes escaped.
const LETRA = String.raw`[\p{L}\d]`;
const escapar = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const regexFranquia = (f) => new RegExp(`(?<!${LETRA})${escapar(f.trim())}(?!${LETRA})`, "iu");

// Compiled once per niche and per list, not once per store.
const regexesDoNicho = new WeakMap();
const regexesDasFranquias = new WeakMap();
const trechosIgnorados = new WeakMap();
function memo(mapa, chave, fazer) {
  if (!mapa.has(chave)) mapa.set(chave, fazer(chave));
  return mapa.get(chave);
}

// The niche expressions are owner text and run in the dashboard process. `validarNicho` refuses the worst; the remaining
// run in `vm`, which interrupts an expression midway when time is up. The store name is data: goes in as a value.
const TEMPO_DAS_EXPRESSOES = 250;
const MAX_TEXTO = 200;
const caixa = createContext(Object.create(null));
const conferir = new Script("!corta.some((r) => r.test(tipo)) && entra.some((r) => r.test(tipo))");
function categoriaServe(nicho, tipo) {
  Object.assign(caixa, memo(regexesDoNicho, nicho, compilar), { tipo });
  try {
    return conferir.runInContext(caixa, { timeout: TEMPO_DAS_EXPRESSOES });
  } catch {
    // Timed out, or the expression is too big to run.
    throw Object.assign(new Error(`A busca parou: uma expressão do nicho "${nicho.nome}" é pesada demais para conferir os nomes das lojas. No Configurar do agente, em Fila, simplifique "Quem entra na fila" e "Quem fica de fora".`), { paraODono: true });
  }
}

/** RFC 4180 parser: quoted fields may have commas, double quotes and line breaks. */
function parsearCsv(texto) {
  const linhas = [];
  let campo = "";
  let linha = [];
  let aspas = false;
  const t = texto.replace(/^﻿/, "");
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (aspas) {
      if (c === '"') {
        if (t[i + 1] === '"') { campo += '"'; i++; } else aspas = false;
      } else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === ",") { linha.push(campo); campo = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      linha.push(campo); campo = "";
      linhas.push(linha); linha = [];
    } else campo += c;
  }
  if (campo !== "" || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas.filter((l) => l.length > 1 || l[0] !== "");
}

// Maps sometimes sends the city without accent ("Sao Leopoldo").
function mesmaCidade(a, b) {
  const tira = (t) => normalizar(t).normalize("NFD").replace(/\p{M}/gu, "");
  return tira(a) === tira(b);
}

function cidadeDe(completeAddress) {
  try {
    return String(JSON.parse(completeAddress).city || "");
  } catch {
    return "";
  }
}

/** Swaps the Google thumbnail size (=w408-h521) for a large one; other URLs stay as they are. */
export function fotoGrande(url) {
  if (!url) return null;
  if (!/googleusercontent\.com/i.test(url)) return url;
  return url.replace(/=w\d+-h\d+/, "=w1200-h900");
}

/** @returns {Loja[]} */
export function lerCsvGosom(texto) {
  const [cab, ...linhas] = parsearCsv(texto);
  const col = (nome) => cab.indexOf(nome);
  const get = (l, nome) => (col(nome) >= 0 ? (l[col(nome)] ?? "").trim() : "");
  return linhas.map((l) => {
    const fone = get(l, "phone");
    return {
      id: get(l, "place_id") || get(l, "cid"),
      nome: get(l, "title"),
      categoria: get(l, "category"),
      site: get(l, "website") || null,
      telefone: fone ? paraE164(fone) : null,
      avaliacoes: Number(get(l, "review_count")) || 0,
      nota: Number(get(l, "review_rating")) || 0,
      foto: fotoGrande(get(l, "thumbnail")),
      cidade: cidadeDe(get(l, "complete_address")),
      endereco: get(l, "address"),
    };
  });
}

export function classificarSite(url) {
  if (!url) return "sem-site";
  if (/(^|\/\/|\.)(instagram\.com|facebook\.com|fb\.com|linktr\.ee|linktree\.com|wa\.me)(\/|$)/i.test(url)) {
    return "rede-social";
  }
  return "checar";
}

export function auditarHtml(status, html) {
  const sinais = [];
  if (status === 0) return { fraco: true, sinais: ["inacessivel"] };
  if (status >= 400) sinais.push("fora-do-ar");
  if (!/<meta[^>]+name=["']?viewport/i.test(html)) sinais.push("sem-viewport");
  if (!/wa\.me|api\.whatsapp\.com|whatsapp:\/\//i.test(html)) sinais.push("sem-whatsapp");
  // Down: the HTML is an error page, the rest of the signals say nothing.
  if (sinais[0] === "fora-do-ar") return { fraco: true, sinais: ["fora-do-ar"] };
  return { fraco: sinais.length > 0, sinais };
}

/** The Queue limit: the niche's, otherwise the agent `prospeccao` block's (`limites`), otherwise `PROSPECCAO_PADRAO.fila`. */
const limiteDe = (campo, nicho, limites) => nicho?.[campo] ?? limites?.[campo] ?? PROSPECCAO_PADRAO.fila[campo];

/**
 * Criteria in the old order. Before everything, a name containing a `listas.ignorar` excerpt comes out as "already approached"
 * (the baits of the old fila.mjs:57-59, now data). Then: category, franchise, region, reviews, rating, mobile,
 * already approached (id or normalized name in `jaVistos`) and, last, "repeated phone" (`tel:<key>` in `jaVistos`).
 * Throws (with `paraODono`) if the niche expressions exceed the time. An empty region does not filter. Minimum rating, minimum reviews and requires mobile: see `limiteDe`.
 */
export function avaliarLoja(loja, { nicho, listas = LISTAS_PADRAO, limites, jaVistos = new Set() }) {
  const nomeN = normalizar(loja.nome);
  const ignorados = memo(trechosIgnorados, listas.ignorar ?? [], (l) => l.map(normalizar).filter(Boolean));
  if (ignorados.some((p) => nomeN.includes(p))) return { entra: false, motivo: "já abordada" };
  const tipo = `${loja.categoria.slice(0, MAX_TEXTO)} ${loja.nome.slice(0, MAX_TEXTO)}`;
  if (!categoriaServe(nicho, tipo)) return { entra: false, motivo: "categoria fora do alvo" };
  const franquias = memo(regexesDasFranquias, listas.franquias ?? [], (l) => l.filter((f) => f.trim()).map(regexFranquia));
  if (franquias.some((r) => r.test(loja.nome))) return { entra: false, motivo: "franquia" };
  const regiao = listas.regiao ?? [];
  if (regiao.length && !regiao.some((c) => mesmaCidade(c, loja.cidade))) {
    return { entra: false, motivo: "fora da região liberada" };
  }
  const notaMin = limiteDe("notaMin", nicho, limites);
  const avaliacoesMin = limiteDe("avaliacoesMin", nicho, limites);
  const exigeCelular = limiteDe("exigeCelular", nicho, limites);
  if (loja.avaliacoes < avaliacoesMin) return { entra: false, motivo: "poucas avaliações" };
  if (!(loja.nota >= notaMin)) return { entra: false, motivo: "nota baixa" };
  if (exigeCelular && (!loja.telefone || !ehCelular(loja.telefone))) {
    return { entra: false, motivo: "telefone não é celular" };
  }
  if (jaVistos.has(loja.id) || jaVistos.has(nomeN)) return { entra: false, motivo: "já abordada" };
  const chave = chaveTelefone(loja.telefone);
  if (chave && jaVistos.has(`tel:${chave}`)) return { entra: false, motivo: "telefone repetido" };
  return { entra: true, motivo: "passou nos critérios" };
}

export function ordenarFila(itens) {
  const peso = (g) => (g === "sem-site" ? 0 : 1);
  return [...itens].sort(
    (a, b) => peso(a.grupo) - peso(b.grupo) || b.loja.avaliacoes - a.loja.avaliacoes,
  );
}

/**
 * Writes rating, reviews and photo on the `fila` leads whose store came back in the search (by `placeId`); rating below the minimum
 * (`limiteDe`: niche, agent, default 4) comes out as 'nota baixa'. Changes the received leads themselves; whoever is not in `fila` does not change. The caller writes.
 * @param {Object[]} leadsNaFila
 * @param {Loja[]} lojas
 * @param {{ nicho?: Object, limites?: Object }} [opcoes] the leads' niche and the agent `fila` block
 * @returns {{ mudados: Object[], cortados: number[] }}
 */
export function completarFila(leadsNaFila, lojas, { nicho, limites } = {}) {
  const notaMin = limiteDe("notaMin", nicho, limites);
  const porLugar = new Map(leadsNaFila.filter((l) => l.placeId).map((l) => [l.placeId, l]));
  const mudados = new Set();
  const cortados = [];
  for (const loja of lojas) {
    const l = porLugar.get(loja.id);
    if (!l || l.etapa !== "fila") continue;
    l.nota = loja.nota;
    l.avaliacoes = loja.avaliacoes;
    l.foto = loja.foto ?? null;
    mudados.add(l);
    if (!(loja.nota >= notaMin)) { marcarPerdido(l, "nota baixa"); cortados.push(l.id); }
  }
  return { mudados: [...mudados], cortados };
}

// --- safe site reading ---

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const FALHA = Object.freeze({ status: 0, html: "" });

export { ehEnderecoPublico };

function descomprimir(res) {
  const codificacao = String(res.headers["content-encoding"] ?? "").trim().toLowerCase();
  const fazer = { gzip: createGunzip, "x-gzip": createGunzip, deflate: createInflate, br: createBrotliDecompress }[codificacao];
  return fazer ? res.pipe(fazer()) : res;
}

// One request, without following redirect: returns `{ status, location }` on a redirect, otherwise `{ status, html }` cut at
// `maxBytes` (counted after decompressing). Rejects on network or decompression error or when `sinal` aborts.
// Every exit goes through `fim`, which tears down decompressor, response and request and releases the signal: nothing keeps
// decompressing or stays with an open socket after the request returns.
function pedir(alvo, { lookup, sinal, maxBytes }) {
  return new Promise((resolver, rejeitar) => {
    let pronto = false;
    let res = null;
    let corpo = null;
    const fim = (fazer, valor) => {
      if (pronto) return;
      pronto = true;
      sinal.removeEventListener("abort", abortar);
      corpo?.destroy();
      res?.destroy();
      req.destroy();
      fazer(valor);
    };
    const abortar = () => fim(rejeitar, new Error("tempo esgotado"));
    const pedirCom = alvo.protocol === "https:" ? pedirHttps : pedirHttp;
    const req = pedirCom(alvo, {
      method: "GET", agent: false, lookup,
      headers: { "user-agent": UA, accept: "text/html,*/*;q=0.8", "accept-encoding": "gzip, deflate, br" },
    }, (resposta) => {
      res = resposta;
      res.on("error", (e) => fim(rejeitar, e));
      const status = res.statusCode;
      if (REDIRECTS.has(status) && res.headers.location) {
        fim(resolver, { status, location: res.headers.location });
        return;
      }
      corpo = descomprimir(res);
      const partes = [];
      let total = 0;
      const entregar = () => { if (!pronto) fim(resolver, { status, html: Buffer.concat(partes).toString("utf8") }); };
      corpo.on("data", (pedaco) => {
        if (pronto) return;
        const resta = maxBytes - total;
        partes.push(pedaco.length > resta ? pedaco.subarray(0, resta) : pedaco);
        total += Math.min(pedaco.length, resta);
        if (total >= maxBytes) entregar();
      });
      corpo.on("end", entregar);
      corpo.on("error", (e) => fim(rejeitar, e));
    });
    req.on("error", (e) => fim(rejeitar, e));
    if (sinal.aborted) abortar();
    else sinal.addEventListener("abort", abortar, { once: true });
    req.end();
  });
}

// A whole attempt, redirects included, within `tempo` ms. Error, refusal or time = status 0.
async function buscarUmaVez(url, { lookup, tempo, maxBytes }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), tempo);
  try {
    let alvo = urlPermitida(url);
    for (let salto = 0; alvo; salto++) {
      const r = await pedir(alvo, { lookup, sinal: ctrl.signal, maxBytes });
      if (r.location === undefined) return { status: r.status, html: r.html };
      if (salto === MAX_REDIRECTS) return FALHA;
      alvo = urlPermitida(r.location, alvo);
    }
    return FALHA;
  } catch {
    return FALHA;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reads the HTML of a site from Maps. Only http(s); a private or loopback IP literal is refused before connecting, and
 * a name is resolved by `lookup` (default `lookupPublico`). Manual redirect, up to 5, each hop under the same rules.
 * Network error, refusal or time = `{ status: 0 }`, and status 0 gets the next attempt.
 */
export async function buscarHtml(url, { lookup = lookupPublico, tempo = 10_000, tentativas = 2, maxBytes = 1_048_576 } = {}) {
  let r = FALHA;
  for (let i = 0; i < tentativas && r.status === 0; i++) r = await buscarUmaVez(url, { lookup, tempo, maxBytes });
  return r;
}

const ENTIDADES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function entidade(inteira, nome) {
  if (nome[0] !== "#") return ENTIDADES[nome.toLowerCase()] ?? inteira;
  const n = nome[1] === "x" || nome[1] === "X" ? parseInt(nome.slice(2), 16) : parseInt(nome.slice(1), 10);
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : inteira;
}

/** Third-party HTML → text only: no comment, script, style or markup, spaces joined, up to `max` characters. */
export function textoDoHtml(html, max = 20_000) {
  return String(html ?? "")
    .replace(/<!--[\s\S]*?(-->|$)/g, " ")
    .replace(/<(script|style|noscript|template|svg|iframe|object)\b[\s\S]*?(<\/\1\s*>|$)/gi, " ")
    .replace(/<[^>]*>?/g, " ")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, entidade)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
