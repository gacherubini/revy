// Conversation context bar and warning before switching model (company agent spec, section 1).
// Calculation only: conversation.js draws. Each reply's `uso` comes from the gateway (site/server/agent.mjs,
// usoDoTurno) or the Telegram copy (ops/channel/history.mjs) and stays on the history message.
import { tx } from './language.mjs';
import { abreviado, dinheiro } from './numbers.mjs';
export const ALERTA = 0.6, CRITICO = 0.85;
const MAX_TOKENS = 10_000_000;
// Where every conversation compacts (JANELA_DE_COMPACTACAO in ops/agent/model.mjs; the browser does not import from ops/). The bar measures
// up to here, not up to the model window: an old reply stored with "of 1,000 thousand" also starts showing 400 thousand.
export const COMPACTA_EM = 400000;

export const usd = v => dinheiro(v, 4);
// 42000 -> "42 thousand"; below 10 thousand, one decimal ("1.5 thousand").
export const mil = n => abreviado(n, n < 10000 ? 1 : 0);

// What came from the database or browser: only numbers in the bar format; the rest vanishes.
export function usoValido(m) {
  const u = m?.uso;
  if (!u || typeof u !== 'object' || Array.isArray(u) || !Number.isInteger(u.contexto) || u.contexto < 0 || u.contexto > MAX_TOKENS) return {};
  const janela = Number.isInteger(u.janela) && u.janela > 0 && u.janela <= MAX_TOKENS ? Math.min(u.janela, COMPACTA_EM) : null;
  const cache = Number.isFinite(u.cache) && u.cache >= 0 && u.cache <= 1 ? u.cache : null;
  return { uso: { contexto: u.contexto, janela, cache } };
}

export const ultimoUso = msgs => msgs.findLast(m => m.role === 'assistant' && m.uso)?.uso ?? null;

// Context bar color by the window fraction.
const nivelDaFracao = f => f >= CRITICO ? 'critico' : f >= ALERTA ? 'alerta' : 'ok';

export function nivelDoContexto(uso) {
  if (!uso?.janela) return null;
  return nivelDaFracao(uso.contexto / uso.janela);
}

// "Context 42 thousand of 400 thousand · 88% cached · US$ 0.03 in this conversation". Without use, only the cost; without anything, null.
// `texto` is the whole read (screen reader); `partes` is what the screen draws, number highlighted and the rest dimmed.
export function barraDeContexto(msgs) {
  const uso = ultimoUso(msgs), comCusto = msgs.filter(m => Number.isFinite(m.custo));
  const partes = [];
  if (uso) {
    partes.push({ tipo: 'contexto', valor: mil(uso.contexto), resto: uso.janela ? tx`de ${mil(uso.janela)}` : tx('de contexto') });
    if (uso.cache !== null) partes.push({ tipo: 'cache', valor: `${Math.round(uso.cache * 100)}%`, resto: tx('em cache') });
  }
  if (comCusto.length) partes.push({ tipo: 'custo', valor: usd(comCusto.reduce((s, m) => s + m.custo, 0)), resto: tx('nesta conversa') });
  if (!partes.length) return null;
  const nivel = nivelDoContexto(uso);
  const frases = partes.map(p => `${p.valor} ${p.resto}`);
  if (uso) frases[0] = tx`Contexto ${mil(uso.contexto)}${uso.janela ? tx` de ${mil(uso.janela)}` : ''}`;
  return { texto: frases.join(' · '), partes, nivel, fracao: uso?.janela ? uso.contexto / uso.janela : null };
}

// A new model does not have this conversation's cache: the next reply rereads the whole context at full price.
export function avisoDeTroca(msgs, modelo) {
  const uso = ultimoUso(msgs);
  if (!uso || !modelo) return null;
  const preco = Number.isFinite(modelo.entrada) ? tx`, cerca de ${usd(uso.contexto * modelo.entrada / 1e6)}` : '';
  return tx`Trocar para ${modelo.nome} recomeça o cache: a próxima resposta relê ${mil(uso.contexto)} tokens sem desconto${preco}. Continuar?`;
}
