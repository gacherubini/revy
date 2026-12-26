// Bell notices: one open per lead and type. Telegram reuses ./telegram-notice.mjs.
import { erro } from "../common/util.mjs";

export { avisarDoAgente, avisarNoTelegram } from "./telegram-notice.mjs";

export const TIPOS_DE_AVISO = ["respondeu", "esperando", "desistiu", "sem-print", "sem-link", "desconectado", "nao-enviado", "respostas-paradas", "respostas-sem-modelo", "molde-ruim"];

const FRASES = {
  respondeu: (n) => `${n} respondeu.`,
  esperando: (n) => `${n} está esperando você.`,
  desistiu: (n) => `Não consegui responder ${n} sozinho.`,
  "nao-enviado": (n) => `Não enviei a mensagem para ${n}.`,
  "sem-print": (n) => `${n} está sem print.`,
  "sem-link": (n) => `O nicho de ${n} está sem link.`,
  "respostas-paradas": () => "As respostas automáticas estão paradas. Confira o painel.",
  "respostas-sem-modelo": () => "As respostas automáticas precisam do modelo DeepSeek no Configurar.",
  "molde-ruim": () => "O molde de prévia de um nicho não passou na conferência. Confira o nicho no Configurar.",
  desconectado: () => "O WhatsApp da prospecção desconectou.",
};

/** Fixed sentence per type. `nomeExibicao` already went through `limparNome`; nothing of phone or lead text. */
export function textoDoAviso(tipo, { nomeExibicao } = {}) {
  if (!FRASES[tipo]) throw erro(400, "O tipo do aviso é inválido.");
  return FRASES[tipo](nomeExibicao || "O lead");
}

const lido = (r) => ({
  id: Number(r.id), agente: r.agente, lead: r.lead === null ? null : Number(r.lead), tipo: r.tipo,
  criado: r.criado.toISOString(), atualizado: r.atualizado.toISOString(),
  visto: r.visto?.toISOString() ?? null, vistoPor: r.visto_por,
});

// The `esperando` notice counts while the lead waits for the owner. A lead attended (left "Waiting for you") or that went back to waiting
// after the notice was opened (new handoff) closes the old notice: the bell removes the item by itself, and the new handoff opens another and
// notifies again. An unreadable `desde` (imported lead) counts as old: the notice stays.
const DESDE = "case when l.aguardando_dono->>'desde' ~ '^\\d{4}-\\d{2}-\\d{2}T' then (l.aguardando_dono->>'desde')::timestamptz else '-infinity'::timestamptz end";
async function fecharAtendidos(banco, { agente = null, lead = null } = {}) {
  await banco.consultar(
    `update prospeccao_avisos a set visto = now(), visto_por = 'sistema'
     where a.tipo = 'esperando' and a.visto is null and a.lead is not null and ($1::text is null or a.agente = $1) and ($2::bigint is null or a.lead = $2)
       and not exists (select 1 from prospeccao_leads l where l.id = a.lead and l.aguardando_dono is not null and ${DESDE} <= a.criado)`,
    [agente, lead],
  );
}

/** Opens the lead and type notice, or renews the already open one. `novo` is true only when it opened. */
export async function avisar(banco, { agente, lead = null, tipo, agora = new Date() }) {
  if (!TIPOS_DE_AVISO.includes(tipo)) throw erro(400, "O tipo do aviso é inválido.");
  if (tipo === "esperando" && lead !== null) await fecharAtendidos(banco, { lead });
  const alvo = lead === null ? "(agente, tipo) where visto is null and lead is null" : "(lead, tipo) where visto is null and lead is not null";
  const { rows } = await banco.consultar(
    `insert into prospeccao_avisos (agente, lead, tipo, criado, atualizado) values ($1, $2, $3, $4, $4)
     on conflict ${alvo} do update set atualizado = excluded.atualizado
     returning id, (xmax = 0) as novo`,
    [agente, lead, tipo, agora],
  );
  return { id: Number(rows[0].id), novo: rows[0].novo };
}

export async function listarAvisos(banco, { agente } = {}) {
  await fecharAtendidos(banco, { agente: agente ?? null });
  const { rows } = await banco.consultar(
    `select * from prospeccao_avisos where visto is null and ($1::text is null or agente = $1) order by atualizado desc, id desc`,
    [agente ?? null],
  );
  return rows.map(lido);
}

export async function marcarVisto(banco, id, por) {
  if (typeof por !== "string" || por === "") throw erro(400, "Falta dizer quem viu.");
  const { rowCount } = await banco.consultar(
    "update prospeccao_avisos set visto = now(), visto_por = $2 where id = $1 and visto is null", [id, por]);
  if (!rowCount) throw erro(404, "Aviso não encontrado.");
}
