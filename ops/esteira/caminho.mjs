// Where a task notice opens. One born in chat (with esteira.chat on) opens the chat with its popup; if the owner deleted the chat, or
// if it came from Telegram and has none, the board with the popup. The others stay out of the map: the caller goes on with the card conversation, as always.
import { nasceuNoChat } from "./cards.mjs";
import { linkDoCard, linkDoPainel } from "./avisos.mjs";
import { chatLigado } from "./tarefas-tools.mjs";

/** Map number -> dashboard path. One trip to the database for all, and none when there is no chat task. */
export async function caminhosDasTarefas({ raiz, banco }, cards) {
  const doChat = cards.filter((c) => nasceuNoChat(c) && chatLigado(raiz, c.agente));
  if (!doChat.length) return new Map();
  const origens = [...new Set(doChat.map((c) => c.origem).filter(Boolean))];
  const { rows } = origens.length ? await banco.consultar("select id, pessoa from conversas where id = any($1::uuid[]) and not oculta", [origens]) : { rows: [] };
  const vivos = new Set(rows.map((r) => `${r.pessoa} ${r.id}`));
  return new Map(doChat.map((c) => {
    const agente = encodeURIComponent(c.agente);
    return [c.numero, vivos.has(`${c.pessoa} ${c.origem}`) ? `/conversa?agente=${agente}&abrir=${encodeURIComponent(c.origem)}&popup=${c.numero}` : `/quadro?agente=${agente}&tarefa=${c.numero}`];
  }));
}
export const caminhoDaTarefa = async (onde, card) => (await caminhosDasTarefas(onde, [card])).get(card?.numero) ?? null;
/** The whole link, with the dashboard address: the popup one, or the card conversation one. null without an address. */
export const linkDaTarefa = async (onde, card, env = process.env) => linkDoPainel(await caminhoDaTarefa(onde, card), env) ?? linkDoCard(card.conversa, env);
