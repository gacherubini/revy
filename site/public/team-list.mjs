// Team list rules, without DOM: the order (Revy, loose, groups) and the short time of the last message.
import { locale, tx } from './language.mjs';
const DIAS = [tx('dom'), tx('seg'), tx('ter'), tx('qua'), tx('qui'), tx('sex'), tx('sáb')];
const doisDigitos = (n) => String(n).padStart(2, '0');
export const meiaNoite = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

// Today "20:24"; yesterday "yesterday"; 2 to 6 days ago the short day ("thu"); before that "07/12" ("12/07" in English). Unreadable date: empty.
export function horaCurta(quando, agora = new Date()) {
  const d = new Date(quando);
  if (!quando || Number.isNaN(d.getTime())) return '';
  const dias = Math.round((meiaNoite(new Date(agora)) - meiaNoite(d)) / 86400000);
  if (dias <= 0) return `${doisDigitos(d.getHours())}:${doisDigitos(d.getMinutes())}`;
  if (dias === 1) return tx('ontem');
  if (dias < 7) return DIAS[d.getDay()];
  return d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });
}

const chave = (g) => g.trim().toLocaleLowerCase(locale);

// Revy on top and outside groups; then agents without group; then groups in alphabetical order (pt-BR).
// Within each the order the API returned counts (creation). "Trabalho" and "trabalho" are the same group.
export function organizar(agentes) {
  const lista = Array.isArray(agentes) ? agentes : [];
  const revy = lista.find((a) => a.revy === true || a.id === 'revy') ?? null;
  const demais = lista.filter((a) => a !== revy);
  const grupos = new Map();
  const soltos = [];
  for (const a of demais) {
    const g = typeof a.grupo === 'string' ? a.grupo.trim() : '';
    if (!g) { soltos.push(a); continue; }
    if (!grupos.has(chave(g))) grupos.set(chave(g), { nome: g, agentes: [] });
    grupos.get(chave(g)).agentes.push(a);
  }
  return { revy, soltos, grupos: [...grupos.values()].sort((a, b) => a.nome.localeCompare(b.nome, locale, { sensitivity: 'base' })) };
}

// The preview is one line of text: without the reply markdown marks (_italic_, **bold**, `code`, headings,
// lists, quote and [label](link)), and with breaks turned into spaces.
export function textoCorrido(texto) {
  return String(texto ?? "")
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, "$1")
    .replace(/^[ \t]*(#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gm, "")
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(?<![\p{L}\p{N}_*])([*_])(?=\S)([^*_\n]*?\S)\1(?![\p{L}\p{N}_*])/gu, "$2")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
// The last message in one line that says something. The server cuts at 140 letters and puts "…" (MAX_PREVIA, ops/company/conversations.mjs):
// the cut text stops at the last whole sentence or, without one saying something, the last whole word. A single word ("ok") or
// only a number says nothing: empty. Long text without space (link, Japanese) stays.
const CORTADO = 130;
const FIM_DE_FRASE = /(?<!\b(?:dra?|sra?|av|ex|etc|mrs?|ms|vs))[.!?…]+["”')\]]*(?=\s)/giu;
const palavras = (t) => t.split(' ').filter((p) => /[\p{L}\p{N}]/u.test(p));
const dizAlgo = (t) => /\p{L}/u.test(t) && (palavras(t).length > 1 || t.length > 24);
export function semRuido(texto) {
  const bruto = String(texto ?? '').trim(), t = textoCorrido(bruto);
  if (!dizAlgo(t)) return '';
  if (!bruto.endsWith('…') || bruto.length < CORTADO) return t;
  const fim = [...t.matchAll(FIM_DE_FRASE)].at(-1), frases = fim ? t.slice(0, fim.index + fim[0].length) : '';
  return dizAlgo(frases) ? frases : `${t.slice(0, -1).replace(/\s+\S*$/, '')}…`;
}

// The bottom line: the last message (with "You:" when it was the person) or, without conversation or anything to say in it, what the
// agent does. `hora` only comes empty when there is no message.
export function resumo(a, agora = new Date()) {
  const u = a.ultima, faz = a.faz || '';
  if (!u || typeof u.texto !== 'string' || !u.texto.trim()) return { texto: faz, hora: '', quando: '' };
  const texto = semRuido(u.texto);
  return { texto: texto ? (u.minha ? tx('Você: ') : '') + texto : faz, hora: horaCurta(u.quando, agora), quando: u.quando };
}
