// The Developer's card proposal in the loose Telegram conversation. When the owner's message does not point at a card
// (site/servidor/telegram-painel.mjs returns "not from here"), it goes to the gateway and Dev talks normally. If it
// notices a work request on the repo, it writes the block at the end of the reply
//
//   ```card
//   {"pedido": "the request, as the owner would write it in New request"}
//   ```
//
// The plugin (ops/agente/plugin/index.js) removes the block from the reply, puts the fixed question in its place and keeps the proposal
// in process memory, per conversation. The owner's next message carries it to the dashboard: "sim" (or "pode abrir", "abre o
// card") creates the card through the same route as New request; anything else discards it. It is valid for 30 min and for one message only.
// Nothing here creates a card: without the owner's confirmation, the proposal vanishes.
// The owner sees everything that becomes a card: the question shows the whole request, and the saved request is the same text shown. So the
// request has a cap (what exceeds it does not become a proposal) and loses invisible characters, which would hide text on screen.
import { tx } from "../comum/texto.mjs";
export const VALIDADE_PROPOSTA_MS = 30 * 60_000;
export const MAX_PEDIDO = 1500;
const BLOCO = /```card[ \t]*\n([\s\S]*?)\n?```/g;
// Controls (except line break and tab) and invisible formatting (zero width space, text direction swap).
const INVISIVEIS = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;
const normal = (t) => String(t ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
// "sim" and the variations that say yes. A loose conversation word ("ok", "isso", "beleza") does not open a card.
// The dashboard chat approves a request with the same list (site/publico/sim-do-chat.mjs; the test there checks they are equal), and the
// Telegram and WhatsApp "sim" imports it (ops/aprovacao/aprovacao.mjs, respostaDeTexto).
export const SIM = new Set(["sim", "s", "pode", "pode sim", "sim pode", "yes"]);
// The ones that say to open the card: they count even with something else waiting for the owner (site/servidor/telegram-painel.mjs).
const ABRIR = new Set(["pode abrir", "abre", "abrir", "abre sim", "abre o card", "abra", "abra o card", "pode criar", "cria o card", "criar o card",
  "pode abrir o card", "pode criar o card", "sim abre", "sim abre o card", "sim pode abrir", "sim pode abrir o card", "sim pode criar",
  "open", "open it", "open the card", "create it", "create the card", "yes open it", "yes open the card"]);

/** The proposal's valid request (without invisible characters, without extra blank lines), or null. Too big: null. */
export function pedidoValido(p) {
  if (typeof p?.pedido !== "string") return null;
  const pedido = p.pedido.replace(/\r\n?/g, "\n").replace(INVISIVEIS, (c) => (c === "\n" || c === "\t" ? c : "")).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return pedido && pedido.length <= MAX_PEDIDO ? pedido : null;
}

const longoDemais = () => tx`(O Dev quis propor um card, mas o pedido passou de ${MAX_PEDIDO} caracteres e não cabe inteiro aqui. Para abrir, escreva "novo pedido:" e o pedido.)`;

/** { text without the card blocks, request of the last valid block or null }. A malformed block leaves the text and does not count; a too long one warns. */
export function lerPropostaDeCard(fala) {
  const original = typeof fala === "string" ? fala : "";
  let pedido = null, achou = false, longo = false;
  const texto = original.replace(BLOCO, (_, corpo) => {
    achou = true;
    try {
      const lido = JSON.parse(corpo), valido = pedidoValido(lido);
      if (valido) { pedido = valido; longo = false; } else if (typeof lido?.pedido === "string" && lido.pedido.trim()) longo = true;
    } catch { /* malformed: dropped from the text */ }
    return "";
  });
  if (!achou) return { texto: original, pedido: null };
  const limpo = texto.replace(/\n{3,}/g, "\n\n").trim();
  return { texto: !pedido && longo ? [limpo, longoDemais()].filter(Boolean).join("\n\n") : limpo, pedido };
}

/** The reply reaching the owner: the speech without the block and the fixed question with the whole request, as it will be on the card. */
export function textoComProposta(texto, pedido) {
  return [texto, `${tx("Posso abrir um card com este pedido:")}\n"${pedido}"\n\n${tx('Responda "sim" para abrir.')}`].filter(Boolean).join("\n\n");
}

/** The owner said yes to the proposal ("sim", "pode abrir", "abre o card"...). */
export const ehConfirmacao = (texto) => { const n = normal(texto); return SIM.has(n) || ABRIR.has(n); };
/** The yes talks about opening the card ("abre o card", "pode abrir"), and is not a "yes" that could answer something else. */
export const confirmaAbrir = (texto) => ABRIR.has(normal(texto));

/** Is the stored proposal still valid (up to 30 min)? */
export const propostaViva = (p, agora = Date.now()) => Boolean(p && pedidoValido(p) && Number.isFinite(p.em) && agora - p.em < VALIDADE_PROPOSTA_MS);

// The rule for Dev's prompt when the owner talks to it over Telegram.
export const REGRA_DA_PROPOSTA = `Conversa pelo Telegram com o dono. O trabalho de código (card, spec, PR) roda na esteira do painel, não aqui: você não mexe no repo por esta conversa.
Converse normalmente. Quando a mensagem for um pedido de trabalho num repo (corrigir, criar, mudar algo no código), não faça: proponha abrir um card. Para isso, termine a resposta com o bloco abaixo, com o pedido escrito como o dono escreveria (o repo ou a URL dele no texto, se você souber), e não pergunte você mesmo: o sistema mostra a pergunta e abre o card só se o dono disser sim.
\`\`\`card
{"pedido": "..."}
\`\`\`
Um bloco por resposta, só para pedido de trabalho. Para falar de um card que já existe, o dono começa a mensagem com # e o número (ex.: #12 muda a cor).`;
