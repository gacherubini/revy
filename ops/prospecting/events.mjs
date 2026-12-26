// The "Work" events that have no time in another table (prospeccao_eventos): the lead stage change (written by
// `mudarLead`, in the same transaction), the send the dispatch refused and the queue stopped by hours or cap. No import of
// another prospecting module: leads.mjs and dispatch.mjs call from here without a cycle. `dados` never carries phone or lead text.
import { erro } from "../common/util.mjs";

export const TIPOS_DE_EVENTO = ["etapa", "recusado", "parado"];

/**
 * Writes an event. `unico`: list of `dados` keys; with it, one event of the same agent and type with the same values
 * in those keys is enough (the queue stopping at 18h with 8 sends becomes a single event).
 */
export async function registrarEvento(banco, { agente, lead = null, tipo, dados = {}, unico = null }) {
  if (!TIPOS_DE_EVENTO.includes(tipo)) throw erro(400, "O tipo do evento é inválido.");
  if (typeof agente !== "string" || !agente) throw erro(400, "Falta o agente do evento.");
  const valores = [agente, lead, tipo, JSON.stringify(dados)];
  const iguais = (unico ?? []).map((chave) => {
    valores.push(chave, dados[chave] == null ? null : String(dados[chave]));
    return `dados->>$${valores.length - 1}::text is not distinct from $${valores.length}::text`;
  });
  const filtro = iguais.length
    ? `where not exists (select 1 from prospeccao_eventos where agente = $1 and tipo = $3 and ${iguais.join(" and ")})` : "";
  await banco.consultar(
    `insert into prospeccao_eventos (agente, lead, tipo, dados) select $1, $2::bigint, $3, $4::jsonb ${filtro}`, valores);
}
