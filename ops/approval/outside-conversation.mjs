// The agent's out-of-conversation message (the "I did not do it" after 30 min and a routine's question): through which channel and to whom. On Telegram, the bot owner keeps the usual private chat. With telegramMultipessoa (piece 4), each person receives in their own chat, checked against the registry. WhatsApp follows piece 3.
import { pessoaDaEntrada } from "../agent/agents.mjs";
import { alvoDaConversa, alvoDaPessoa, contaDaEntrada, enviarAPessoaNoTelegram, enviarPeloBotDoAgente } from "../channel/telegram-people.mjs";
import { formasDoNumero, numeroParaEnvio, whatsappAtivo } from "../channel/whatsapp.mjs";
import { lerPessoas } from "../people/person.mjs";

// Channel and destination of a routine's question, for the person who owns it.
export function destinoDaRotina(raiz, pessoa, { estado }) {
  const alvo = alvoDaPessoa(raiz, pessoa);
  const dona = lerPessoas(raiz)[pessoa];
  if (alvo?.chat) return { canal: "telegram", destino: { chat: String(alvo.chat) } };
  if (alvo) return { canal: "telegram", destino: { chat: String(dona.telegram.id) } };
  if (dona?.numero && whatsappAtivo(raiz)) return { canal: "whatsapp", destino: { chat: numeroParaEnvio(estado, dona.numero) } };
  return { canal: null, destino: null };
}

// Agent entry (`person--agent`, only when the conversation was with its bot): the message goes out through the same bot, never Revy's.
const doBotDoAgente = (entrada) => typeof entrada === "string" && entrada.includes("--");

// The entry of a conversation with an agent's bot, by the session key (agent:<person>--<agent>:telegram:direct:<id>);
// undefined in any other conversation. The plugin passes this entry in the "I did not do it" so the notice goes out through the same bot.
export function entradaDoBotDaChave(chave) {
  return /^agent:([^:]+--[^:]+):telegram:direct:\d+$/.exec(String(chave ?? ""))?.[1];
}

export async function enviarForaDaConversa(raiz, { canal, pessoa, destino, entrada }, texto, { enviarAoDono, enviarPeloZap, enviarAPessoa = (alvo, t) => enviarAPessoaNoTelegram(raiz, alvo, t), enviarPeloBot = (alvo, t) => enviarPeloBotDoAgente(raiz, alvo, t) }) {
  if (canal === "whatsapp") {
    // Conversation with an agent's number: only through its account, never through Revy's number.
    if (doBotDoAgente(entrada) && !destino?.conta) throw new Error("conversa do WhatsApp de um agente sem a conta dele");
    return enviarPeloZap(destino, texto);
  }
  if (canal !== "telegram") return;
  if (doBotDoAgente(entrada)) {
    if (pessoaDaEntrada(entrada) !== pessoa) throw new Error("conversa do Telegram fora do cadastro");
    return enviarPeloBot({ entrada, chat: destino?.chat }, texto);
  }
  const alvo = alvoDaConversa(raiz, pessoa, destino?.chat);
  if (alvo?.chat) return enviarAPessoa(alvo, texto);
  if (alvo) return enviarAoDono(texto);
  throw new Error("conversa do Telegram fora do cadastro");
}

// Is the destination of a conversation the person's own? Telegram: their registered chat (the owner's only applies to the owner); WhatsApp:
// the registered number, in either of the two forms. A conversation key may come from a file or from an agent: without this
// check, a forged key would take an agent's reply to another number. With an agent `entrada` (conversation with its
// bot): the entry belongs to the person, the bot is on and the chat is their registered id, with or without telegramMultipessoa.
export function destinoEhDaPessoa(raiz, pessoa, { canal, destino, entrada }) {
  const perfil = lerPessoas(raiz)[pessoa];
  if (!perfil) return false;
  if (doBotDoAgente(entrada)) return canal === "telegram" && pessoaDaEntrada(entrada) === pessoa && contaDaEntrada(raiz, entrada) !== null && Number.isSafeInteger(perfil.telegram?.id) && String(destino) === String(perfil.telegram.id);
  if (canal === "whatsapp") return typeof perfil.numero === "string" && formasDoNumero(perfil.numero).includes(String(destino));
  if (canal !== "telegram") return false;
  const alvo = alvoDaConversa(raiz, pessoa, destino);
  return Boolean(alvo && (alvo.chat != null || (alvo.para === "dono" && perfil.dono === true)));
}
