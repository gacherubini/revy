// Restart with history. The conversation lives in the dashboard database; the engine session (the Claude Code transcript, the
// gateway session) is another copy, which may vanish: Claude Code does not find the conversation on --resume, the gateway has no session for it,
// or the conversation switched engine in the selector. Before, the model restarted from zero and said it did not know what the owner had
// asked. Now it receives the last messages of the conversation, read from the database, before the request.
//
// Only the text: attachments, steps, screenshots and the rest of `dados` do not leave the database (conversas.historico reads only role and text, and only
// from the person's own conversation). Cuts: the last MAX_TROCAS exchanges, each message up to MAX_POR_MENSAGEM characters and the
// whole up to MAX_TOTAL, keeping the newest. The secrets mask passes over everything.
import { mascarar } from '../../ops/comum/mascara.mjs';
import { semFormatoDoPainel } from '../publico/formato-do-painel.mjs';

export const MAX_TROCAS = 20;
export const MAX_POR_MENSAGEM = 2_000;
export const MAX_TOTAL = 16_000;
// What the owner reads at the start of the reply when the history went in.
export const AVISO_RETOMOU = '_Retomei a conversa a partir do histórico salvo._';
const ABERTURA = '[Painel: a sessão anterior desta conversa não estava disponível, então ela foi retomada com as últimas mensagens salvas no painel, abaixo, da mais antiga para a mais nova (só o texto). É o que já foi conversado: use como contexto e siga dali, sem dizer que não sabe o que o dono pediu antes. Se algo daqui já estiver no seu contexto, ignore a repetição. A mensagem nova do dono vem depois do histórico.]';
const CORTE = ' […]';
// Notices the dashboard put in replies of previous restarts: they do not return to the model.
const AVISOS_DO_PAINEL = [AVISO_RETOMOU, '_O Claude não achou a conversa anterior; comecei uma nova, sem o histórico dela._'];

const limpar = (papel, texto) => {
  let t = String(texto ?? '');
  if (papel === 'user') t = semFormatoDoPainel(t);
  else for (const a of AVISOS_DO_PAINEL) t = t.split(a).join('');
  return t.trim();
};
const cortar = (t, max) => (t.length > max ? t.slice(0, Math.max(0, max - CORTE.length)).trimEnd() + CORTE : t);

// `mensagens`: [{ papel: 'user'|'assistant', texto }], oldest to newest (conversas.historico). `atual`: what the
// owner just sent; if the browser already stored it, the last database message is it and leaves (goes as request, not as past).
// Returns { nota, mensagens } (how many went in) or null when there is nothing to tell.
export function notaDoHistorico(mensagens, { atual = '', segredos = [], maxTrocas = MAX_TROCAS, maxPorMensagem = MAX_POR_MENSAGEM, maxTotal = MAX_TOTAL, abertura = ABERTURA } = {}) {
  let lista = (Array.isArray(mensagens) ? mensagens : [])
    .filter((m) => (m?.papel === 'user' || m?.papel === 'assistant') && typeof m.texto === 'string')
    .map((m) => ({ papel: m.papel, texto: limpar(m.papel, m.texto) }))
    .filter((m) => m.texto);
  const pedido = limpar('user', atual);
  if (pedido && lista.at(-1)?.papel === 'user' && lista.at(-1).texto === pedido) lista = lista.slice(0, -1);
  lista = lista.slice(-maxTrocas * 2);
  if (!lista.length) return null;
  const linhas = [];
  let total = 0;
  for (let i = lista.length - 1; i >= 0; i--) {
    const m = lista[i];
    const linha = `${m.papel === 'user' ? 'Pessoa' : 'Você'}: ${cortar(m.texto, maxPorMensagem)}`;
    if (linhas.length && total + linha.length > maxTotal) break;
    linhas.unshift(linha.length > maxTotal ? cortar(linha, maxTotal) : linha);
    total += linha.length;
  }
  const fora = lista.length - linhas.length;
  const nota = [
    abertura,
    ...(fora > 0 ? [`(${fora} ${fora === 1 ? 'mensagem mais antiga ficou' : 'mensagens mais antigas ficaram'} de fora.)`] : []),
    '<historico>',
    ...linhas,
    '</historico>',
  ].join('\n');
  return { nota: mascarar(nota, segredos), mensagens: linhas.length };
}

// Searches the database and builds the note; a database failure never brings down the turn (without history, the restart goes on as before).
export async function lerNotaDoHistorico(historico, { pessoa, conversa, atual, segredos = [] }) {
  if (typeof historico !== 'function') return null;
  try {
    return notaDoHistorico(await historico(pessoa, conversa, { limite: MAX_TROCAS * 2 + 1 }), { atual, segredos });
  } catch (e) {
    console.error(`Painel: não li o histórico da conversa ${conversa}: ${e?.message ?? e}`);
    return null;
  }
}
