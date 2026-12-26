// A queue item, drawn the same on every agent: in common chat (the browser queue, `send-queue.mjs`) and in card conversation
// (the message already sent to the pipeline waiting for the agent to read between steps). Clicking opens Run now, Edit and Remove.
// What each action does belongs to the caller; here only the drawing. Stateless: the caller keeps whether the item is open.

import { tx } from './language.mjs';
const criar = (doc, tag, texto, classe) => {
  const n = doc.createElement(tag);
  if (texto != null) n.textContent = texto;
  if (classe) n.className = classe;
  return n;
};

export const ACOES_DA_FILA = Object.freeze([
  ['agora', tx('Rodar agora'), 'cv-fila-agora'],
  ['editar', tx('Editar'), 'cv-fila-editar'],
  ['tirar', tx('Tirar'), 'cv-fila-tirar'],
]);

// The tip of an item that may pass ahead. On keyboard it is Esc; on touch (or narrow screen, where it is almost always touch) there is
// no Esc, and tapping the item counts, which opens Run now.
export const TOQUE = '(hover: none), (max-width: 520px)';
export const dicaRodarAgora = (janela = globalThis) => (janela.matchMedia?.(TOQUE).matches ? tx('Na fila · toque para rodar agora') : tx('Na fila · Esc para rodar agora'));

// The item attachments on a discreet line: format and name of each. `anexos`: [{ nome, formato }].
export function linhaDeAnexos(doc, anexos) {
  const ul = criar(doc, 'ul', null, 'cv-fila-anexos');
  ul.setAttribute('aria-label', anexos.length === 1 ? tx('1 anexo') : tx`${anexos.length} anexos`);
  for (const a of anexos) {
    const li = criar(doc, 'li', null, 'cv-fila-anexo');
    li.append(criar(doc, 'span', String(a.formato || '').toUpperCase().slice(0, 4), 'cv-fila-anexo-selo'), criar(doc, 'span', a.nome, 'cv-fila-anexo-nome'));
    li.title = a.nome;
    ul.append(li);
  }
  return ul;
}

// Builds the item inside `alvo` (the common queue <li> or the card message bubble) and returns { gatilho, acoes }.
// - `texto`: the item is not yet in the conversation and the dashed bubble is its own (common chat). Without `texto`, the target already shows the
//   message (card): the tip enters at its bubble end (`.cv-corpo`), with class `cv-fila-card`, and tapping the bubble counts
//   as tapping the tip. In both the drawing is one: text, attachments and tip inside the same dashed bubble.
// - `anexos`: [{ nome, formato }] going along when the item runs. On the card, their line only shows while the message
//   waits (conversation.css); read, the message shows the usual thumbnails again.
// - `acoes`: { agora, editar, tirar }, functions. The missing one does not show; with none, the tip stays still.
// - `aberto` and `aoAlternar`: the caller decides whether actions show.
// - `citada`: the question `texto` answers (question card), small above it.
export function itemDaFila(alvo, { texto, citada, anexos = [], dica, aberto = false, acoes = {}, aoAlternar } = {}) {
  const doc = alvo.ownerDocument;
  const temAcoes = ACOES_DA_FILA.some(([chave]) => typeof acoes[chave] === 'function');
  let gatilho;
  if (texto != null) {
    gatilho = criar(doc, 'button', null, 'cv-fila-bolha');
    if (citada) gatilho.append(criar(doc, 'span', citada, 'cv-citada'));
    if (texto) gatilho.append(criar(doc, 'span', texto, 'cv-fila-texto'));
    if (anexos.length) gatilho.append(linhaDeAnexos(doc, anexos));
    gatilho.append(criar(doc, 'small', dica, 'cv-fila-dica'));
  } else {
    gatilho = criar(doc, 'button', dica, 'cv-fila-card cv-fila-dica');
    const bolha = bolhaDaMensagem(alvo);
    // The caller may draw the item again (the notice did not go): the previous attachments and tip lines leave.
    bolha.querySelectorAll(':scope > .cv-fila-anexos, :scope > .cv-fila-linha').forEach((n) => n.remove());
    if (anexos.length) bolha.append(linhaDeAnexos(doc, anexos));
    // The tip on its own line; whoever removes the tip (`.cv-fila-card`) leaves the line empty, taking no height.
    const linha = criar(doc, 'span', null, 'cv-fila-linha');
    linha.append(gatilho);
    bolha.append(linha);
    bolha.addEventListener('click', (e) => { if (gatilho.isConnected && !gatilho.disabled && !e.target.closest('a,button')) gatilho.click(); });
  }
  gatilho.type = 'button';
  gatilho.disabled = !temAcoes;
  if (temAcoes) gatilho.setAttribute('aria-expanded', String(aberto));
  alvo.classList.toggle('aberto', Boolean(aberto && temAcoes));
  const caixa = criar(doc, 'div', null, 'cv-fila-acoes');
  for (const [chave, rotulo, classe] of ACOES_DA_FILA) {
    if (typeof acoes[chave] !== 'function') continue;
    const b = criar(doc, 'button', rotulo, classe);
    b.type = 'button';
    b.addEventListener('click', (e) => { e.stopPropagation(); acoes[chave](); });
    caixa.append(b);
  }
  gatilho.addEventListener('click', () => {
    if (!temAcoes) return;
    const abrir = !alvo.classList.contains('aberto');
    alvo.classList.toggle('aberto', abrir);
    gatilho.setAttribute('aria-expanded', String(abrir));
    aoAlternar?.(abrir);
  });
  if (texto != null) alvo.append(gatilho);
  if (temAcoes) alvo.append(caixa);
  return { gatilho, acoes: caixa };
}

// The card message bubble. An attachment-only message has no bubble (conversation.js montarFala): gets one, which only shows
// while the message waits (`cv-fila-so-anexo`, conversation.css).
function bolhaDaMensagem(alvo) {
  const corpo = alvo.querySelector('.cv-corpo');
  if (corpo) return corpo;
  const nova = criar(alvo.ownerDocument, 'div', null, 'cv-corpo cv-fila-so-anexo');
  (alvo.querySelector('.cv-user-col') ?? alvo).append(nova);
  return nova;
}
