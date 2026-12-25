// What the Board card says about the lead: a single sentence, the first that fits, in this order. The stage ("in the queue", "approached"...)
// is the last resort. Pure function: the caller brings the open sends, open pending items and the lead's last message.
import { ROTULO_DA_ETAPA, devidoLembrete, motivoSemFollowUp } from "./etapas.mjs";

const DIA_MS = 24 * 60 * 60 * 1000;

/**
 * @param lead the lead (`canal`, `etapa`, `assumida`, `aguardandoDono`, `motivoPerda`, dates)
 * @param ctx `envios`: `[{ tipo, estado }]` of the lead; `pendencias`: `[{ tipo }]` open of the lead; `mensagens`: `[{ deMim }]`
 *   (only the last counts); `agora`: Date; `dias`: `PROSPECCAO.dias`
 */
export function estadoFino(lead, { envios = [], pendencias = [], mensagens = [], agora = new Date(), dias = {} } = {}) {
  if (lead.etapa === "perdido") return lead.motivoPerda === "pediu para parar" ? "Pediu para parar" : "Perdido";
  if (lead.assumida) return "Você assumiu";
  if (lead.aguardandoDono || pendencias.some((p) => p.tipo !== "envio")) return "Esperando você";
  if (mensagens.length && mensagens[mensagens.length - 1].deMim === false) return "Cliente respondeu";
  if (envios.some((e) => e.estado === "ensaio")) return "Ensaio: pronta para enviar";
  if (envios.some((e) => e.estado === "na-fila" || e.estado === "enviando")) return "Na fila de envio";
  const opcoes = { canal: lead.canal, dias: dias.lembrete ?? 1 };
  if (devidoLembrete(lead, agora, opcoes)) return "Lembrete hoje";
  if (devidoLembrete(lead, new Date(agora.getTime() + DIA_MS), opcoes)) return "Lembrete amanhã";
  if (motivoSemFollowUp(lead, agora) === "cedo") return "Follow-up amanhã";
  return ROTULO_DA_ETAPA[lead.etapa];
}
