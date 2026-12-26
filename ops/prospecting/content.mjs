// The `conteudo` block of molde.json: what a mold changes over another's HTML and CSS (the Prospecting agent creates a mold
// this way, without writing HTML or CSS). Closed fields only:
//   textos   [{ de, para }]  swaps the whole text of a body excerpt (between two tags); `para` goes in escaped
//   secoes   [key, ...]      the <main> sections that appear, in this order (section id, otherwise the 1st class); the hero comes first
//   cores    { "--var": "#hex" }            only a :root variable of styles.css that is already a hex color
//   familias { "--var": "'Fonte', serif" }  only a :root variable that is already a font stack
//   fontes   Google Fonts css2 URL (the same rule as the showcase)
//   fotos    [{ slot, arquivo, alt?, credito? }]  `slot` = the src of an <img> of the HTML; `arquivo` = assets/foto-<hex>.jpg of the mold
//            or the photo address at https://images.unsplash.com (hotlink, Unsplash API rule), which requires
//            `credito: { nome, perfil }` (perfil = https://unsplash.com/@user); the site gets the line "Fotos: <name> no Unsplash"
// No parser: string swap over text excerpts and tags, checked against the HTML before counting (`conferirConteudo`).
import { escapar } from "./showcase.mjs";
import { ehObjeto as objetoSimples } from "../common/util.mjs";

const COR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const FAMILIA = /^[A-Za-z0-9 ,'-]{1,120}$/;
const FONTES = /^https:\/\/fonts\.googleapis\.com\/css2\?[A-Za-z0-9+:;@,.&=_%-]{1,400}$/;
const VARIAVEL = /^--[a-z][a-z0-9-]{0,39}$/;
const CHAVE_SECAO = /^[a-z][a-z0-9-]{0,39}$/;
const ARQUIVO_FOTO = /^assets\/foto-[0-9a-f]{12}\.jpg$/;
const FOTO_UNSPLASH = /^https:\/\/images\.unsplash\.com\/[A-Za-z0-9._~-]{1,120}\?[A-Za-z0-9._~=&%-]{1,400}$/;
const PERFIL_UNSPLASH = /^https:\/\/unsplash\.com\/@[A-Za-z0-9_.-]{1,60}$/;
/** The app name on Unsplash, in the utm parameters of credit links (API rule). */
export const APP_UNSPLASH = "brain_prospeccao";
const UTM = `utm_source=${APP_UNSPLASH}&utm_medium=referral`;
const SLOT = /^assets\/[a-z0-9][a-z0-9._-]{0,80}\.(?:webp|jpe?g|png|avif)$/;
const CONTROLE = /[\u0000-\u0008\u000b-\u001f\u007f<>]/;
const PILHA_DE_FONTE = /\b(?:serif|sans-serif|monospace|system-ui|cursive)\b/;
const MAX = { textos: 200, de: 400, para: 600, secoes: 30, cores: 30, familias: 6, fotos: 40, alt: 200, autor: 80 };
const CAMPOS = ["textos", "secoes", "cores", "familias", "fontes", "fotos"];

/** Unsplash photo address for hotlink: only https://images.unsplash.com, without port, user or fragment, already canonical. */
export function fotoDoUnsplash(v) {
  if (typeof v !== "string" || !FOTO_UNSPLASH.test(v)) return false;
  let u;
  try { u = new URL(v); } catch { return false; }
  return u.protocol === "https:" && u.hostname === "images.unsplash.com" && !u.port && !u.username && !u.password && !u.hash && u.href === v;
}
/** Unsplash photographer profile: https://unsplash.com/@user. */
export const perfilDoUnsplash = (v) => typeof v === "string" && PERFIL_UNSPLASH.test(v);

const falha = (msg) => { const e = new Error(`conteúdo: ${msg}`); e.status = 400; return e; };
const textoCurto = (v, max, rotulo, { vazio = false } = {}) => {
  if (typeof v !== "string" || v.length > max || (!vazio && !v.trim()) || CONTROLE.test(v)) throw falha(`${rotulo} deve ser um texto de até ${max} caracteres, sem < > nem quebra estranha`);
  return v;
};

/** The `conteudo` block with type, size and format checked. Absent: null. Unknown field or out of format: error 400. */
export function validarConteudo(bruto) {
  if (bruto === undefined || bruto === null) return null;
  if (!objetoSimples(bruto)) throw falha("deve ser um objeto");
  for (const k of Object.keys(bruto)) if (!CAMPOS.includes(k)) throw falha(`campo ${k} desconhecido`);
  const c = {};
  if (bruto.textos !== undefined) {
    if (!Array.isArray(bruto.textos) || bruto.textos.length > MAX.textos) throw falha(`textos deve ser uma lista de até ${MAX.textos}`);
    c.textos = bruto.textos.map((t, i) => {
      if (!objetoSimples(t) || Object.keys(t).some((k) => k !== "de" && k !== "para")) throw falha(`textos[${i}] deve ter só de e para`);
      return { de: textoCurto(t.de, MAX.de, `textos[${i}].de`), para: textoCurto(t.para, MAX.para, `textos[${i}].para`) };
    });
    const vistos = new Set();
    for (const t of c.textos) { const k = normalizarTexto(t.de); if (vistos.has(k)) throw falha(`o trecho "${t.de.slice(0, 60)}" aparece duas vezes`); vistos.add(k); }
  }
  if (bruto.secoes !== undefined) {
    if (!Array.isArray(bruto.secoes) || !bruto.secoes.length || bruto.secoes.length > MAX.secoes) throw falha(`secoes deve ser uma lista de 1 a ${MAX.secoes} chaves`);
    if (bruto.secoes.some((s) => typeof s !== "string" || !CHAVE_SECAO.test(s))) throw falha("cada seção é a chave dela (letras minúsculas, números e hífen)");
    if (new Set(bruto.secoes).size !== bruto.secoes.length) throw falha("seção repetida");
    c.secoes = [...bruto.secoes];
  }
  for (const [campo, confere, rotulo] of [["cores", (v) => COR.test(v), "uma cor #hex"], ["familias", (v) => FAMILIA.test(v), "uma pilha de fonte (letras, números, espaço, vírgula, aspa simples, hífen)"]]) {
    if (bruto[campo] === undefined) continue;
    if (!objetoSimples(bruto[campo]) || Object.keys(bruto[campo]).length > MAX[campo]) throw falha(`${campo} deve ser um objeto de até ${MAX[campo]} variáveis`);
    for (const [k, v] of Object.entries(bruto[campo])) {
      if (!VARIAVEL.test(k)) throw falha(`${campo}: ${k.slice(0, 40)} não é uma variável CSS (--nome)`);
      if (typeof v !== "string" || !confere(v)) throw falha(`${campo}.${k} deve ser ${rotulo}`);
    }
    c[campo] = { ...bruto[campo] };
  }
  if (bruto.fontes !== undefined) {
    if (typeof bruto.fontes !== "string" || !FONTES.test(bruto.fontes)) throw falha("fontes deve ser uma URL https://fonts.googleapis.com/css2?...");
    c.fontes = bruto.fontes;
  }
  if (bruto.fotos !== undefined) {
    if (!Array.isArray(bruto.fotos) || bruto.fotos.length > MAX.fotos) throw falha(`fotos deve ser uma lista de até ${MAX.fotos}`);
    c.fotos = bruto.fotos.map((f, i) => {
      if (!objetoSimples(f) || Object.keys(f).some((k) => !["slot", "arquivo", "alt", "credito"].includes(k))) throw falha(`fotos[${i}] deve ter só slot, arquivo, alt e credito`);
      if (typeof f.slot !== "string" || !SLOT.test(f.slot)) throw falha(`fotos[${i}].slot deve ser o src de uma foto do molde (assets/...)`);
      const remota = fotoDoUnsplash(f.arquivo);
      if (!remota && (typeof f.arquivo !== "string" || !ARQUIVO_FOTO.test(f.arquivo))) throw falha(`fotos[${i}].arquivo fora do formato`);
      let credito;
      if (remota) {
        const c = f.credito;
        if (!objetoSimples(c) || Object.keys(c).some((k) => k !== "nome" && k !== "perfil")) throw falha(`fotos[${i}].credito deve ser { nome, perfil } (foto do Unsplash)`);
        if (!perfilDoUnsplash(c.perfil)) throw falha(`fotos[${i}].credito.perfil deve ser https://unsplash.com/@usuario`);
        credito = { nome: textoCurto(c.nome, MAX.autor, `fotos[${i}].credito.nome`), perfil: c.perfil };
      } else if (f.credito !== undefined) throw falha(`fotos[${i}].credito só vale para foto do Unsplash`);
      return { slot: f.slot, arquivo: f.arquivo, ...(f.alt !== undefined && { alt: textoCurto(f.alt, MAX.alt, `fotos[${i}].alt`, { vazio: true }) }), ...(credito && { credito }) };
    });
    if (new Set(c.fotos.map((f) => f.slot)).size !== c.fotos.length) throw falha("o mesmo slot de foto aparece duas vezes");
  }
  return c;
}

// ---- HTML reading: text excerpts, sections and photos ----

const ENTIDADES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", "#39": "'" };
const decodificar = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
  const k = e.toLowerCase();
  if (Object.hasOwn(ENTIDADES, k)) return ENTIDADES[k];
  const n = k.startsWith("#x") ? parseInt(k.slice(2), 16) : k.startsWith("#") ? Number(k.slice(1)) : NaN;
  return Number.isInteger(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
});
/** The text as the agent sees it and as `de` is compared: entities decoded, spaces joined. */
export const normalizarTexto = (s) => decodificar(String(s)).replace(/\s+/g, " ").trim();

const TOKEN = /<!--[\s\S]*?-->|<[^>]*>/g;
const CRU = /^<(script|style|textarea|title)\b/i;

/**
 * Walks the <body>: calls `aoTexto(excerpt)` on each text between tags (outside comment, script, style) and returns the HTML with what
 * it returns in place. Outside <body>, nothing changes.
 */
function mapearTextos(html, aoTexto) {
  const inicio = html.search(/<body\b[^>]*>/i);
  if (inicio < 0) return html;
  const corpo = html.indexOf(">", inicio) + 1;
  let out = html.slice(0, corpo), pos = corpo, cru = null;
  TOKEN.lastIndex = corpo;
  for (let m; (m = TOKEN.exec(html));) {
    const texto = html.slice(pos, m.index);
    out += cru ? texto : aoTexto(texto);
    out += m[0];
    if (cru) { if (new RegExp(`^</${cru}\\s*>`, "i").test(m[0])) cru = null; }
    else { const c = CRU.exec(m[0]); if (c && !m[0].endsWith("/>")) cru = c[1].toLowerCase(); }
    pos = m.index + m[0].length;
  }
  return out + (cru ? html.slice(pos) : aoTexto(html.slice(pos)));
}

/** The body's text excerpts, normalized, without repetition, in order; only those with a letter. */
export function textosDoHtml(html) {
  const vistos = new Set(), lista = [];
  mapearTextos(html, (t) => { const n = normalizarTexto(t); if (/\p{L}/u.test(n) && !vistos.has(n)) { vistos.add(n); lista.push(n); } return t; });
  return lista;
}

const MAIN = /(<main\b[^>]*>)([\s\S]*)(<\/main>)/i;
const SECAO = /<section\b[^>]*>[\s\S]*?<\/section>/gi;
const atributo = (tag, nome) => new RegExp(`\\s${nome}="([^"]*)"`, "i").exec(tag)?.[1] ?? null;
const chaveDaSecao = (bloco) => {
  const tag = bloco.slice(0, bloco.indexOf(">") + 1);
  return atributo(tag, "id") ?? (atributo(tag, "class") ?? "").trim().split(/\s+/)[0] ?? "";
};

/** The first-level sections of <main>: { chave, bloco }. A nested section or repeated key: null (the mold does not serve for `secoes`). */
export function secoesDoHtml(html) {
  const main = MAIN.exec(html);
  if (!main) return null;
  const blocos = main[2].match(SECAO) ?? [];
  if (blocos.some((b) => /<section\b/i.test(b.slice(8)))) return null;
  if ((main[2].match(/<section\b/gi) ?? []).length !== blocos.length) return null;
  const secoes = blocos.map((bloco) => ({ chave: chaveDaSecao(bloco), bloco }));
  if (secoes.some((s) => !CHAVE_SECAO.test(s.chave)) || new Set(secoes.map((s) => s.chave)).size !== secoes.length) return null;
  return secoes;
}

/** The src of the body <img>s (the photo slots), with each one's alt. */
export function fotosDoHtml(html) {
  const vistos = new Map();
  for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
    const src = atributo(tag, "src");
    if (src && SLOT.test(src) && !vistos.has(src)) vistos.set(src, normalizarTexto(atributo(tag, "alt") ?? ""));
  }
  return [...vistos].map(([slot, alt]) => ({ slot, alt }));
}

/** The variables of the CSS's first `:root{...}`: those that are hex colors and those that are font stacks. */
export function variaveisDoCss(css) {
  const bloco = /:root\s*\{([^}]*)\}/.exec(String(css ?? ""))?.[1] ?? "";
  const cores = {}, familias = {};
  for (const [, nome, valor] of bloco.matchAll(/(--[a-z][a-z0-9-]*)\s*:\s*([^;]+);?/gi)) {
    const v = valor.trim();
    if (COR.test(v)) cores[nome] = v;
    else if (PILHA_DE_FONTE.test(v) && !/var\(|calc\(/.test(v)) familias[nome] = v;
  }
  return { cores, familias };
}

/** What the agent can change in a mold: the sections, texts, photos and color and font variables. */
export function mapaDoMolde(html, css) {
  return { secoes: (secoesDoHtml(html) ?? []).map((s) => s.chave), textos: textosDoHtml(html), fotos: fotosDoHtml(html), ...variaveisDoCss(css) };
}

/**
 * The problems of `conteudo` against the mold's HTML and CSS (empty list = fits). `nomes` are the mold's store names: an excerpt that
 * has one of them only swaps if `para` also has it, otherwise the preview loses the lead name.
 */
export function conferirConteudo(html, css, conteudo, nomes = []) {
  if (!conteudo) return [];
  const problemas = [];
  const textos = new Set(textosDoHtml(html));
  for (const t of conteudo.textos ?? []) {
    if (!textos.has(normalizarTexto(t.de))) { problemas.push(`texto não encontrado no molde: "${t.de.slice(0, 60)}"`); continue; }
    for (const n of nomes) if (n && t.de.includes(n) && !t.para.includes(n)) problemas.push(`o texto "${t.de.slice(0, 60)}" tem o nome da loja (${n}): mantenha-o no para`);
  }
  if (conteudo.secoes) {
    const secoes = secoesDoHtml(html);
    if (!secoes) problemas.push("este molde não tem seções que dê para reordenar");
    else {
      const chaves = new Set(secoes.map((s) => s.chave));
      for (const s of conteudo.secoes) if (!chaves.has(s)) problemas.push(`seção desconhecida: ${s}`);
      if (conteudo.secoes[0] !== secoes[0].chave) problemas.push(`a primeira seção deve ser ${secoes[0].chave}`);
    }
  }
  const vars = variaveisDoCss(css);
  for (const campo of ["cores", "familias"]) for (const k of Object.keys(conteudo[campo] ?? {})) if (!Object.hasOwn(vars[campo], k)) problemas.push(`${campo}: ${k} não existe no :root do molde`);
  const slots = new Set(fotosDoHtml(html).map((f) => f.slot));
  for (const f of conteudo.fotos ?? []) if (!slots.has(f.slot)) problemas.push(`foto: o slot ${f.slot} não existe no molde`);
  return problemas;
}

const ESTILO_CREDITO = ".fotos-credito{margin:0;padding:10px 16px;font:12px/1.4 system-ui,sans-serif;text-align:center;color:#555;background:#fff}.fotos-credito a{color:inherit;text-decoration:underline}";

/**
 * The Unsplash photo credit line (API rule): "Fotos: <a>Ana</a>, <a>Leo</a> no <a>Unsplash</a>", with the
 * profile and unsplash.com links and the app's utm. Without an Unsplash photo: "".
 */
export function creditosDoUnsplash(fotos) {
  const porPerfil = new Map();
  for (const f of fotos ?? []) if (f.credito && !porPerfil.has(f.credito.perfil)) porPerfil.set(f.credito.perfil, f.credito.nome);
  if (!porPerfil.size) return "";
  const link = (href, texto) => `<a href="${escapar(`${href}?${UTM}`)}" rel="noopener nofollow" target="_blank">${escapar(texto)}</a>`;
  const nomes = [...porPerfil].map(([perfil, nome]) => link(perfil, nome)).join(", ");
  return `<p class="fotos-credito">Fotos: ${nomes} no ${link("https://unsplash.com/", "Unsplash")}</p>`;
}

/** The HTML with `conteudo` applied. Only swaps what `conferirConteudo` accepted; what does not match stays as it was. */
export function aplicarConteudo(html, conteudo) {
  if (!conteudo) return html;
  let out = html;
  if (conteudo.textos?.length) {
    const trocas = new Map(conteudo.textos.map((t) => [normalizarTexto(t.de), t.para]));
    out = mapearTextos(out, (t) => {
      const para = trocas.get(normalizarTexto(t));
      if (para === undefined) return t;
      const [, antes, , depois] = /^(\s*)([\s\S]*?)(\s*)$/.exec(t);
      return `${antes}${escapar(para)}${depois}`;
    });
  }
  if (conteudo.fotos?.length) {
    const porSlot = new Map(conteudo.fotos.map((f) => [f.slot, f]));
    out = out.replace(/<img\b[^>]*>/gi, (tag) => {
      const f = porSlot.get(atributo(tag, "src"));
      if (!f) return tag;
      let t = tag.replace(/\s+(?:srcset|sizes)="[^"]*"/gi, "").replace(/\ssrc="[^"]*"/i, () => ` src="${escapar(f.arquivo)}"`);
      if (f.alt !== undefined) t = /\salt="/i.test(t) ? t.replace(/\salt="[^"]*"/i, () => ` alt="${escapar(f.alt)}"`) : t.replace(/^<img\b/i, () => `<img alt="${escapar(f.alt)}"`);
      return t;
    });
    // The old hero preload no longer serves.
    out = out.replace(/<link\b[^>]*rel="preload"[^>]*>/gi, (tag) => (porSlot.has(atributo(tag, "href")) ? "" : tag));
    const linha = creditosDoUnsplash(conteudo.fotos);
    if (linha) out = out.replace(/<\/head>/i, () => `<style>${ESTILO_CREDITO}</style></head>`).replace(/<\/body>/i, () => `${linha}</body>`);
  }
  if (conteudo.secoes) {
    const secoes = secoesDoHtml(out);
    if (secoes) {
      const porChave = new Map(secoes.map((s) => [s.chave, s.bloco]));
      out = out.replace(MAIN, (_, abre, miolo, fecha) => {
        const primeira = miolo.indexOf(secoes[0].bloco), ultima = secoes.at(-1).bloco;
        const fim = miolo.lastIndexOf(ultima) + ultima.length;
        const escolhidas = conteudo.secoes.filter((k) => porChave.has(k)).map((k) => porChave.get(k));
        return abre + miolo.slice(0, primeira) + escolhidas.join("\n\n") + miolo.slice(fim) + fecha;
      });
      // A link to a hidden section (menu, "See projects" button) goes along: otherwise the preview shows a dead link.
      for (const { chave } of secoes) {
        if (conteudo.secoes.includes(chave)) continue;
        const alvo = `href="#${chave}"`;
        out = out.replace(/<li\b[^>]*>\s*<a\b[^>]*>[\s\S]*?<\/a>\s*<\/li>/gi, (li) => (li.includes(alvo) ? "" : li))
          .replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, (a) => (a.slice(0, a.indexOf(">")).includes(alvo) ? "" : a));
      }
    }
  }
  const vars = [...Object.entries(conteudo.cores ?? {}), ...Object.entries(conteudo.familias ?? {})];
  if (vars.length || conteudo.fontes) {
    const link = conteudo.fontes ? `<link href="${escapar(conteudo.fontes)}" rel="stylesheet">` : "";
    const estilo = vars.length ? `<style>:root{${vars.map(([k, v]) => `${k}:${v}`).join(";")}}</style>` : "";
    out = out.replace(/<\/head>/i, () => `${link}${estilo}</head>`);
  }
  return out;
}
