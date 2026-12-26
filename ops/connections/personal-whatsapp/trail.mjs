// What the agent read on WhatsApp stays in the conversation where the person asked, and only there. These filters remove those conversations
// from the nightly reflection (it becomes a skill and commit) and from general search. Two signals, because none covers everything: the step saved on the
// dashboard message and the read time, which the MCP notes (Telegram and delegation do not save a step).
import { pessoaValida } from "./common.mjs";

export const ROTULO_LER = "Olhando o seu WhatsApp";
export const ROTULO_ENVIAR = "Mandando a mensagem no WhatsApp";

export const anotarLeitura = (banco, pessoa, agora = Date.now()) => {
  if (!pessoaValida(pessoa)) throw new Error("pessoa inválida");
  return banco.consultar("insert into whatsapp_pessoal_leituras (pessoa, quando) values ($1, $2)", [pessoa, new Date(agora)]);
};

// SQL pieces with the caller's aliases `c` (conversas) and `m` (mensagens). No outside value: only constants from here.
const COM_PASSO = (m) => `(${m}.dados->'passos' @> '[{"rotulo":"${ROTULO_LER}"}]'::jsonb or ${m}.dados->'passos' @> '[{"rotulo":"${ROTULO_ENVIAR}"}]'::jsonb)`;
const LEU_NA_CONVERSA = `exists (select 1 from whatsapp_pessoal_leituras l where l.pessoa = c.pessoa and l.quando between c.criada - interval '1 minute' and c.atualizada + interval '1 minute')`;
const HORA = "(case when jsonb_typeof(m.dados->'quando') = 'number' then to_timestamp((m.dados->>'quando')::numeric / 1000.0) end)";

// The whole conversation, for reflection.
export const CONVERSA_COM_WHATSAPP = `(exists (select 1 from mensagens w where w.conversa = c.id and ${COM_PASSO("w")}) or ${LEU_NA_CONVERSA})`;
// Only the reply, for search. Without a time on the message, the conversation's counts.
export const RESPOSTA_COM_WHATSAPP = `(m.papel = 'assistant' and (${COM_PASSO("m")} or case when ${HORA} is null then ${LEU_NA_CONVERSA}
  else exists (select 1 from whatsapp_pessoal_leituras l where l.pessoa = c.pessoa and l.quando between ${HORA} - interval '15 minutes' and ${HORA} + interval '1 minute') end))`;
