// The chat shape (spec of 19 Dec 2026, approved mockup): time separator between blocks, the reply's first sentence
// as headline, the "N steps · X failed" line, the table copied as Markdown or CSV and the font size. No DOM.

import { tx } from './language.mjs';
import { FUSO } from './timezone.mjs';
const DIAS = [tx('dom.'), tx('seg.'), tx('ter.'), tx('qua.'), tx('qui.'), tx('sex.'), tx('sáb.')];
const MESES = [tx('jan'), tx('fev'), tx('mar'), tx('abr'), tx('mai'), tx('jun'), tx('jul'), tx('ago'), tx('set'), tx('out'), tx('nov'), tx('dez')];
const BLOCO_MS = 10 * 60_000;
const partes = (ms, fuso) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: fuso, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  .formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
const SEMANA = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// Between two speeches: null if the same block (under 10 min, same day). Same day: "14:37". Another day or first speech:
// "Fri, 18 Dec · 14:27"; another year takes the year. Without a valid time (old speech), there is no separator.
export function separadorDeHora(anteriorMs, atualMs, { fuso = FUSO, agora = Date.now() } = {}) {
  if (!Number.isFinite(atualMs) || atualMs <= 0) return null;
  const a = partes(atualMs, fuso), hora = `${a.hour}:${a.minute}`;
  const temAnterior = Number.isFinite(anteriorMs) && anteriorMs > 0;
  const antes = temAnterior ? partes(anteriorMs, fuso) : null;
  const mesmoDia = antes && antes.day === a.day && antes.month === a.month && antes.year === a.year;
  if (mesmoDia) return atualMs - anteriorMs >= BLOCO_MS ? hora : null;
  const ano = a.year !== partes(agora, fuso).year ? ` ${a.year}` : '';
  return `${DIAS[SEMANA[a.weekday]]}, ${Number(a.day)} ${MESES[Number(a.month) - 1]}${ano} · ${hora}`;
}

// The first sentence of the first paragraph becomes bold (the reply headline). Only in running text paragraphs: a title,
// list, table, quote, code or a paragraph already starting in bold stay as is. A sentence over 200 characters
// is not a headline, nor the sentence that is the whole reply. The sentence end is ". ", "! " or "? " (or paragraph end), outside `code` and [link](...).
export function manchete(texto) {
  if (typeof texto !== 'string') return texto;
  const inicio = texto.search(/\S/);
  if (inicio < 0) return texto;
  const fimPar = texto.indexOf('\n', inicio);
  const par = texto.slice(inicio, fimPar < 0 ? undefined : fimPar);
  if (/^(#|[-*+]\s|\d+[.)]\s|>|\||```|\*\*|__)/.test(par)) return texto;
  let fim = -1, codigo = false, colchete = 0, parenteses = 0;
  for (let i = 0; i < par.length; i++) {
    const c = par[i];
    if (c === '`') { codigo = !codigo; continue; }
    if (codigo) continue;
    if (c === '[') colchete++;
    else if (c === ']') colchete = Math.max(0, colchete - 1);
    else if (c === '(' && par[i - 1] === ']') parenteses++;
    else if (c === ')' && parenteses) parenteses--;
    else if (!colchete && !parenteses && /[.!?]/.test(c) && (i === par.length - 1 || /\s/.test(par[i + 1]))) { fim = i + 1; break; }
  }
  if (fim < 0) fim = par.length;
  const frase = par.slice(0, fim).trimEnd();
  if (frase.length > 200 || /\*|_{2}/.test(frase.replace(/`[^`]*`/g, '')) || codigo) return texto;
  // A one-sentence reply gets no headline: the bold would be the whole reply.
  if (!texto.slice(inicio + frase.length).trim()) return texto;
  return `${texto.slice(0, inicio)}**${frase}**${texto.slice(inicio + frase.length)}`;
}

// The line of the finished turn: "6 steps" and "1 failed". Only tool steps count (text, stage and comment do not), and the
// step the approval request held (`decisao`, steps.mjs comDecisao) is not a failure.
export function resumoDosPassos(passos) {
  const feitos = (Array.isArray(passos) ? passos : []).filter((p) => p && !p.texto && !p.divisor && !p.comentario && !p.reinicio);
  const n = feitos.length, falhas = feitos.filter((p) => p.ok === false && !p.decisao).length;
  return { n, falhas, texto: n ? (n === 1 ? tx('1 passo') : tx`${n} passos`) : '', falhou: falhas ? (falhas === 1 ? tx('1 falhou') : tx`${falhas} falharam`) : '' };
}

const MARCA = { left: '---', right: '---:', center: ':---:' };
const linhaMd = (celulas) => `| ${celulas.map((c) => String(c).replace(/(?<!\\)\|/g, '\\|')).join(' | ')} |`;
// The table read (markdown.mjs, lerTabela) back into pipe markdown.
export function tabelaEmMarkdown(t) {
  return [linhaMd(t.cab), `| ${t.cab.map((_, k) => MARCA[t.alinhos?.[k]] ?? '---').join(' | ')} |`, ...t.corpo.map(linhaMd)].join('\n');
}

// Clean cell text: without bold, italic, code or link (the link text stays).
const limpo = (c) => String(c).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/`([^`]*)`/g, '$1').replace(/(\*\*|__)(.*?)\1/g, '$2').replace(/(\*|_)(.*?)\1/g, '$2').trim();
// A cell starting with = or @ (or + and - before a non-number) would become a formula in the spreadsheet: gets an apostrophe.
const celulaCsv = (c) => {
  let v = limpo(c);
  if (/^[=@]/.test(v) || /^[+-][^\d\s.,]/.test(v)) v = `'${v}`;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};
export function tabelaEmCsv(t) {
  return [t.cab, ...t.corpo].map((l) => l.map(celulaCsv).join(',')).join('\r\n');
}

// A source's icon: the initial of the site (without www) or the file name.
export function letraDaFonte(texto) {
  const s = String(texto ?? '').trim();
  if (!s) return '·';
  let base = s;
  try { if (/^https?:\/\//i.test(s)) base = new URL(s).hostname.replace(/^www\./, ''); } catch { /* the text stays */ }
  if (base.includes('/') && !/\s/.test(base)) base = base.split('/').filter(Boolean).pop() ?? base;
  const letra = base.match(/[\p{L}\p{N}]/u);
  return letra ? letra[0].toUpperCase() : '·';
}

// The model selector icon: by the model family, not the engine (Claude Code with DeepSeek shows DeepSeek).
export function familiaDoModelo(ref, nome = '') {
  const s = `${ref ?? ''} ${nome ?? ''}`.toLowerCase();
  if (s.includes('ember')) return 'ember';
  if (s.includes('deepseek')) return 'deepseek';
  if (/claude|opus|sonnet|haiku/.test(s)) return 'claude';
  return 'outro';
}
// "alto" -> "High": the selector shows "Claude · High".
export const maiuscula = (t) => (typeof t === 'string' && t ? t[0].toUpperCase() + t.slice(1) : '');
