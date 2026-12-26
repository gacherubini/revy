// "sim" typed in the dashboard chat: the same words that say yes on Telegram (ops/channel/card-proposal.mjs, SIM).
// The page does not read ops/, so the list is repeated here; chat-approval.test.mjs checks both are equal.
// A loose conversation word ("ok", "beleza", "aceitei") does not approve: goes to the agent like any message.
import { tx } from './language.mjs';
export const SIM = ['sim', 's', 'pode', 'pode sim', 'sim pode', 'yes'];
const normal = (t) => String(t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
export const ehSim = (texto) => SIM.includes(normal(texto));

// With how many requests waiting the "sim" decides: one approves by the card; more than one, none (owner picks on the card).
export function alvoDoSim(lista) {
  // Merge and test release are only decided on their buttons.
  const pendentes = lista.filter((p) => p.caminho !== 'engine');
  if (!pendentes.length) return { tipo: 'nenhum' };
  if (pendentes.length === 1) return { tipo: 'um', id: pendentes[0].id };
  return { tipo: 'varios', aviso: tx`${pendentes.length} pedidos esperam o seu sim nesta conversa. Aceite no cartão de cada um.` };
}
