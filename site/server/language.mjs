// The language of each request and the translation of what the server writes: the page HTML and response messages.
// Order: the person's choice (config/perfis/), the cookie (counts on the sign-in screen, before knowing who it is), the installation
// language (config/cliente.json > idioma) and, without anything, Portuguese.
import textosDoPainel from '../public/languages/en.mjs';
import textosDoServidor from './language-en.mjs';
import { horarioEmIngles } from './language-schedule.mjs';
import { limiteEmIngles } from '../public/languages/en-agent.mjs';
import { IDIOMAS, LOCALES, diaEmIngles, trocarTextosDoHtml } from '../public/language.mjs';

export const COOKIE_IDIOMA = 'painel_idioma';
const TEXTOS = { en: { ...textosDoPainel, ...textosDoServidor } };
const SO_DO_SERVIDOR = { en: textosDoServidor };
export const idiomaValido = (v) => typeof v === 'string' && Object.hasOwn(IDIOMAS, v);

export function idiomaDoPedido({ cookie = '', pessoa = null, instalacao = null } = {}) {
  const doCookie = new RegExp(`(?:^|;\\s*)${COOKIE_IDIOMA}=([a-z]{2})(?:;|$)`).exec(cookie ?? '')?.[1];
  return [pessoa, doCookie, instalacao].find(idiomaValido) ?? 'pt';
}
export const cookieDoIdioma = (idioma, seguro) => `${COOKIE_IDIOMA}=${idioma}; SameSite=Lax; Path=/; Max-Age=31536000${seguro ? '; Secure' : ''}`;

// Keys with {0} become a pattern, to find the sentence that already arrived with the value inside ("A conta x não existe.").
const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const padroes = Object.fromEntries(Object.entries(TEXTOS).map(([idioma, textos]) => [idioma, Object.keys(textos).filter((c) => /\{\d+\}/.test(c) && (c.replace(/\{\d+\}/g, '').match(/\p{L}/gu) ?? []).length >= 6)
  .sort((a, b) => b.length - a.length)
  .map((chave) => ({ chave, ordem: [...chave.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1])), regex: new RegExp(`^${chave.split(/\{\d+\}/).map(escapar).join('([\\s\\S]+?)')}$`) }))]));

// The value of a {0}. The account that comes with the installation is called "pessoal" in the data and has its own name in each language, as in
// the selector; the account the person named passes as is. The day the server wrote ("25/12, 11:15") changes order.
const valorNaFrase = (textos, chave, i, v) => (v === 'pessoal' && chave.includes(`conta {${i}}`) ? textos.pessoal ?? v : diaEmIngles(v));

export function traduzirFrase(idioma, frase) {
  const textos = TEXTOS[idioma];
  if (!textos || typeof frase !== 'string') return frase;
  if (Object.hasOwn(textos, frase)) return textos[frase];
  const limite = idioma === 'en' ? limiteEmIngles(frase) : frase;
  if (limite !== frase) return limite;
  for (const p of padroes[idioma]) {
    const m = p.regex.exec(frase);
    if (m) return textos[p.chave].replace(/\{(\d+)\}/g, (tudo, i) => valorNaFrase(textos, p.chave, i, m[p.ordem.indexOf(Number(i)) + 1] ?? tudo));
  }
  return frase;
}

// The reason of a stuck card: the dashboard sentence and, inside it, what was missing in the stage. The screen only shows it, so it may come ready.
export function traduzirMotivo(idioma, motivo) {
  const textos = TEXTOS[idioma];
  if (Object.hasOwn(textos, motivo)) return textos[motivo];
  const limite = idioma === 'en' ? limiteEmIngles(motivo) : motivo;
  if (limite !== motivo) return limite;
  for (const p of padroes[idioma]) {
    const m = p.regex.exec(motivo);
    if (m) return textos[p.chave].replace(/\{(\d+)\}/g, (tudo, i) => { const v = m[p.ordem.indexOf(Number(i)) + 1]; return v === undefined ? tudo : diaEmIngles(traduzirFrase(idioma, v)); });
  }
  return motivo;
}

// The reason of the card mode, when it is our sentence (progress.mjs): the Grill one is agent text and passes as is. The subject that goes
// inside ("login e senha e banco") is a list: each name is translated, and only then the " e " joining them.
const MODO_NOSSO = ['dono', 'sensivel', 'sem-lista'];
const ASSUNTOS = ['login e senha', 'permissões', 'banco', 'uma parte sensível do projeto'];
function traduzirModo(idioma, motivo) {
  for (const chave of ['Mexe em {0}', 'Este card mexe em {0}. Ele precisa da conferência completa.']) {
    const [antes, depois] = chave.split('{0}');
    if (!motivo.startsWith(antes) || !motivo.endsWith(depois)) continue;
    const nomes = ASSUNTOS.reduce((s, a) => s.replace(a, TEXTOS[idioma][a]), motivo.slice(antes.length, motivo.length - depois.length)).replace(/ e /g, ' and ');
    return TEXTOS[idioma][chave].replace('{0}', () => nomes);
  }
  return traduzirMotivo(idioma, motivo);
}

export function traduzirHtml(idioma, html) {
  if (!TEXTOS[idioma]) return html;
  return trocarTextosDoHtml(html, (s) => traduzirFrase(idioma, s)).replace('<html lang="pt-BR"', `<html lang="${LOCALES[idioma]}"`);
}

// An API response. The top `erro`, `aviso` and `semAcesso` are always the server's. In the rest, only the whole sentence the server writes
// (language-en.mjs): the person's data passes as is. In conversation and card only the ROTULOS fields: the screen reads the rest of their
// text to find the step. From the card, also the `frase` of now and the mode reason, which only the screen reads. The PRONTAS lists are only for
// reading: the card notice and conversation failure come translated.
const SEM_DENTRO = /^\/api\/(esteira|conversas?|agente|claude-code\/(?:mensagem|no-meio|resumir))(\/|$)/;
const ROTULOS = new Set(['aviso', 'dica', 'faz', 'indisponivel']);
const PRONTAS = { avisos: ['texto', 'motivo'], falhas: ['motivo'] };
// A routine's time, written by descreverHorario.
const HORARIOS = new Set(['quando', 'quandoTexto']);
// The Monitor screen only receives our sentence in `erro`: `motivo` is a code ("modelo", "limite"), and conversation title and routine name belong to the person.
const DO_MONITOR = /^\/api\/monitor(\/|$)/;
const soOErro = (idioma, v, campo) => (typeof v === 'string' ? (campo === 'erro' ? traduzirFrase(idioma, v) : v) : Array.isArray(v) ? v.map((x) => soOErro(idioma, x)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, soOErro(idioma, x, k)])) : v);
export function traduzirResposta(idioma, caminho, valor) {
  const frases = SO_DO_SERVIDOR[idioma];
  if (!frases || !valor || typeof valor !== 'object') return valor;
  if (DO_MONITOR.test(caminho)) return soOErro(idioma, valor);
  const soRotulos = SEM_DENTRO.test(caminho), doCard = caminho.startsWith('/api/esteira/');
  const dentro = (v, campo) => {
    if (typeof v === 'string' && idioma === 'en' && HORARIOS.has(campo) && horarioEmIngles(v) !== v) return horarioEmIngles(v);
    if (campo === 'frase' && doCard && typeof v === 'string') return traduzirFrase(idioma, v);
    if (typeof v === 'string') return (!soRotulos || ROTULOS.has(campo)) && Object.hasOwn(frases, v) ? frases[v] : v;
    if (Array.isArray(v)) return v.map((x) => dentro(x, campo));
    if (v && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'string' && ((k === 'motivo' && v.estado === 'travou') || (soRotulos && PRONTAS[campo]?.includes(k))) ? traduzirMotivo(idioma, x) : k === 'motivo' && doCard && MODO_NOSSO.includes(v.por) ? traduzirModo(idioma, x) : dentro(x, k)]));
    return v;
  };
  const saida = dentro(valor);
  const doTopo = ['erro', 'aviso', 'motivo', 'semAcesso'].filter((c) => typeof valor[c] === 'string');
  return doTopo.length ? { ...saida, ...Object.fromEntries(doTopo.map((c) => [c, doCard ? traduzirModo(idioma, valor[c]) : traduzirFrase(idioma, valor[c])])) } : saida;
}
