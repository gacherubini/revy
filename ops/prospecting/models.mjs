// The text templates of the stepped opening and the render. A template is a text with `{{nome}}` markers; variations
// are separated by a line with only `---`. The render runs when dispatching, not when queueing.
//   abertura      step 1: short and natural, without link; rotation without repeating the neighbor.
//   apresentacao  step 2: who it is, what they do, the preview. With screenshot it is the caption (1st variation for rating >= 4.5, 2nd
//                 for the rest); without screenshot uses the 3rd variation (if any) with the niche's `{{link}}`. Goes out as
//                 `segunda` when they answer step 1 and as `lembrete` when they do not.
//   follow-up     only one, after the link.
// Unknown marker, `{{pix}}` or marker without value throws `falha("modelo", ...)`.
import { erro } from "../common/util.mjs";
import { falha } from "./stages.mjs";
import { FUSO, normalizar } from "./rules.mjs";

export const MARCADORES = Object.freeze(["saudacao", "persona", "nome", "artigo", "cidade", "link", "busca", "publico", "nota", "avaliacoes", "qualidade"]);

const NOTA_ALTA = 4.5;
const AVALIACOES_CONHECIDA = 100;
const RE_MARCADOR = /\{\{\s*([^{}]*?)\s*\}\}/g;
const RE_NOME = /^[\p{L}\p{N} &'.,-]+$/u;
const RE_SUFIXO = /[\s,]+(?:ltda\.?|me|eireli|s\/a|s\.a\.)\s*$/i;

/** A template's variations: pieces separated by a line with only `---`, without the empty ones. */
export function variacoes(texto) {
  return String(texto ?? "").split(/^[ \t]*---[ \t]*$/m).map((v) => v.trim()).filter(Boolean);
}

/** 1-40 characters of letter, number, space and `& ' . , -`; never `{{`. The name goes inside the sent text. */
export function validarNomeExibicao(v) {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length < 1 || s.length > 40 || !RE_NOME.test(s)) throw erro(400, "O nome de exibição deve ter de 1 a 40 letras, números, espaços e & ' . , -.");
  return s;
}

const reEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Name the way we say the store: without slogan, city or company suffix. `regiao`: the cities removed from the end. */
export function nomeDeExibicao(nome, { regiao = [] } = {}) {
  const cidades = regiao.filter((c) => typeof c === "string" && c.trim()).map((c) => reEsc(c.trim()));
  const reCidade = cidades.length ? new RegExp(`[\\s,]+(?:em\\s+)?(?:${cidades.join("|")})\\s*$`, "i") : null;
  let n = String(nome).split(/ \| | - /)[0].trim();
  for (let ant = null; ant !== n;) {
    ant = n;
    if (reCidade) n = n.replace(reCidade, "");
    n = n.replace(RE_SUFIXO, "").trim();
  }
  return n || String(nome).trim();
}

export function fraseNota(nota, avaliacoes) {
  if (nota >= NOTA_ALTA) return `nota ${nota.toFixed(1).replace(".", ",")} em ${avaliacoes} avaliações`;
  return `${avaliacoes} avaliações`;
}

/** "Good morning" before 12h SP, "Good afternoon" after. */
export function saudacao(agora) {
  const hora = Number(new Intl.DateTimeFormat("en-US", { timeZone: FUSO, hour: "numeric", hour12: false }).format(agora)) % 24;
  return hora < 12 ? "Bom dia" : "Boa tarde";
}

// "da Arpa", "do Reino da Madeira": guess by the first word when the lead does not bring the article.
function artigoDe(nome) {
  const w = normalizar(nome).split(" ")[0];
  if (w.endsWith("as")) return "das";
  if (w.endsWith("os")) return "dos";
  return w.endsWith("a") ? "da" : "do";
}

function valores({ chave, lead, nicho, listas, agora }) {
  const nome = lead.nomeExibicao || (lead.nome ? nomeDeExibicao(lead.nome, { regiao: listas?.regiao ?? [] }) : null);
  const nota = typeof lead.nota === "number" ? lead.nota : null;
  const avaliacoes = Number.isFinite(lead.avaliacoes) ? lead.avaliacoes : null;
  return {
    saudacao: saudacao(agora),
    persona: listas?.persona ?? null,
    nome,
    artigo: lead.artigo || (nome ? artigoDe(nome) : null),
    cidade: lead.cidade ?? null,
    link: nicho?.link ?? null,
    busca: nicho?.trechos?.busca ?? null,
    publico: nicho?.trechos?.publico ?? null,
    nota: nota == null ? null : nota.toFixed(1).replace(".", ","),
    avaliacoes: avaliacoes == null ? null : String(avaliacoes),
    qualidade: avaliacoes == null ? null : avaliacoes >= AVALIACOES_CONHECIDA ? "conhecida" : "avaliada",
  };
}

// Which variation goes out. Presentation: by screenshot and rating; the rest: the one after the last used, never the same.
function escolher({ chave, lista, lead, nicho, rodizio }) {
  if (chave === "apresentacao") {
    if (!lead.print) {
      if (!nicho?.link) throw falha("modelo", "sem print e sem link do nicho: a apresentação não tem o que mostrar");
      const i = lista.length >= 3 ? 2 : 0;
      if (!/\{\{\s*link\s*\}\}/.test(lista[i])) throw falha("modelo", "sem print, a apresentação precisa da variação com {{link}}");
      return i;
    }
    return lead.nota >= NOTA_ALTA || lista.length < 2 ? 0 : 1;
  }
  const ultima = typeof rodizio === "object" && rodizio !== null ? rodizio[chave] : rodizio;
  return Number.isInteger(ultima) ? (ultima + 1) % lista.length : 0;
}

/**
 * Builds the text of a step. `rodizio`: the index of the last used variation (or the `controle.rodizio` object).
 * → `{ texto, variacao }`, `variacao` = used index (the dispatch keeps it for the next rotation).
 */
export function render({ chave, modelo, lead, nicho = null, listas = null, rodizio = null, agora = new Date() }) {
  const lista = variacoes(modelo);
  if (!lista.length) throw falha("modelo", `o modelo ${chave} está vazio`);
  const variacao = escolher({ chave, lista, lead, nicho, rodizio });
  const v = valores({ chave, lead, nicho, listas, agora });
  const texto = lista[variacao].replace(RE_MARCADOR, (_, m) => {
    if (!MARCADORES.includes(m)) throw falha("modelo", `o modelo ${chave} usa o marcador desconhecido {{${m.slice(0, 20)}}}`);
    if (v[m] == null || v[m] === "") throw falha("modelo", `o modelo ${chave} precisa de {{${m}}} e este lead não tem`);
    return v[m];
  });
  return { texto, variacao };
}
