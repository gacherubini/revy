// Prospecting agent runs (prospeccao_rodadas), only the token part. A run is born `rodando` and carries a token
// the MCP uses on the loopback route; the database keeps only the hash, and the token dies when the run closes. The queue and the other
// types come in delivery 2a.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { erro } from "../comum/util.mjs";
import { TEMPO_MAX_DO_TURNO_MS } from "../claude-code/tempo-do-turno.mjs";

const TIPOS = ["pedido", "respostas", "construtor"];
const FINS = ["pronta", "interrompida", "falhou"];
// The token does not last beyond the life of the `claude` carrying it, with 1 min slack. Round (replies): the executor cuts at 25 min.
// Owner chat (`pedido`): the chat turn cap (tempo-do-turno.mjs, the tempoMax of `rodar`).
export const VALIDADE_DO_TOKEN_MS = 31 * 60_000;
export const VALIDADE_DO_CHAT_MS = TEMPO_MAX_DO_TURNO_MS + 60_000;
const VALIDADE_SQL = "(case when tipo = 'pedido' then $3 else $2 end)::bigint * interval '1 millisecond'";

export const novoToken = () => randomBytes(32).toString("base64url");
const hashDe = (token) => createHash("sha256").update(token).digest("hex");

/** Opens a run already `rodando`. A second request of the same agent: 409 (unique index prospeccao_rodadas_um_pedido). */
export async function abrirExecucao(banco, { agente, conversa = null, tipo = "pedido", pessoa = null }) {
  if (!TIPOS.includes(tipo)) throw erro(400, "O tipo da execução é inválido.");
  const token = novoToken();
  // An agent run that passed the age cap and is still `rodando` (closing failed): closes it first, otherwise the 409 never goes away.
  await banco.consultar(
    `update prospeccao_rodadas set estado = 'interrompida', fim = now(), token_hash = null where agente = $1 and estado = 'rodando' and inicio <= now() - ${VALIDADE_SQL}`,
    [agente, VALIDADE_DO_TOKEN_MS, VALIDADE_DO_CHAT_MS]);
  try {
    const { rows } = await banco.consultar(
      "insert into prospeccao_rodadas (agente, pessoa, tipo, estado, conversa, token_hash, inicio) values ($1, $2, $3, 'rodando', $4, $5, now()) returning id",
      [agente, pessoa, tipo, conversa, hashDe(token)]);
    return { id: Number(rows[0].id), token };
  } catch (e) {
    if (e.code === "23505") throw erro(409, "Este agente está ocupado com outra conversa. Espere ele terminar e mande de novo.");
    throw e;
  }
}

/** Closes the run and erases the hash: from there on the token is no longer valid. A state off the list closes as `interrompida`
 *  (throwing in a `finally` would leave the run open). Returns whether it closed. */
export async function fecharExecucao(banco, id, estado = "pronta", motivo = null) {
  const fim = FINS.includes(estado) ? estado : "interrompida";
  const { rowCount } = await banco.consultar(
    "update prospeccao_rodadas set estado = $2, fim = now(), token_hash = null, erro = coalesce($3, erro) where id = $1 and estado = 'rodando'", [id, fim, motivo]);
  return rowCount > 0;
}

/** On dashboard start: what was left `rodando` died with the previous process. Closes as `interrompida` and erases the hash. */
export async function recuperarExecucoes(banco) {
  const { rowCount } = await banco.consultar(
    "update prospeccao_rodadas set estado = 'interrompida', fim = now(), token_hash = null where estado = 'rodando'");
  return rowCount;
}

/** The token's run, `{ id, agente, tipo, pessoa }`, or null: crooked id, wrong token or a run that is not `rodando`. */
export async function conferirToken(banco, id, token) {
  if (typeof token !== "string" || token === "" || token.length > 200 || !/^\d{1,15}$/.test(String(id))) return null;
  const { rows: [r] } = await banco.consultar(
    `select id, agente, tipo, pessoa, token_hash from prospeccao_rodadas where id = $1 and estado = 'rodando' and token_hash is not null and inicio > now() - ${VALIDADE_SQL}`, [Number(id), VALIDADE_DO_TOKEN_MS, VALIDADE_DO_CHAT_MS]);
  if (!r) return null;
  const certo = Buffer.from(r.token_hash, "hex"), dado = Buffer.from(hashDe(token), "hex");
  if (certo.length !== dado.length || !timingSafeEqual(certo, dado)) return null;
  return { id: Number(r.id), agente: r.agente, tipo: r.tipo, pessoa: r.pessoa };
}

export const CANAL_DA_RODADA = "prospeccao_rodada";
const MAX_LOTE = 50;

/** The replies round batch: `[{ lead, jid, ateMensagem }]`. Only what the executor and prompt need; no lead text. */
function validarLote(lote) {
  if (!Array.isArray(lote) || lote.length < 1 || lote.length > MAX_LOTE) throw erro(400, "O lote da rodada deve ter de 1 a 50 leads.");
  return lote.map((l) => {
    if (!Number.isSafeInteger(l?.lead) || l.lead < 1 || typeof l.jid !== "string" || l.jid === "" || l.jid.length > 100 || !Number.isFinite(l.ateMensagem)) throw erro(400, "Item inválido no lote da rodada.");
    return { lead: l.lead, jid: l.jid, ateMensagem: l.ateMensagem };
  });
}

/**
 * Writes the `respostas` round in the queue (the batch goes in `jids`) and wakes the dashboard with NOTIFY, in the same transaction as the insert.
 * Only one open (`na-fila` or `rodando`) per agent: the second gives 409.
 */
export async function pedirRespostas(banco, { agente, lote }) {
  const itens = validarLote(lote);
  const trabalho = async (q) => {
    let rows;
    try {
      ({ rows } = await q(
      `insert into prospeccao_rodadas (agente, tipo, estado, jids) select $1, 'respostas', 'na-fila', $2::jsonb
       where not exists (select 1 from prospeccao_rodadas where agente = $1 and tipo = 'respostas' and estado in ('na-fila', 'rodando')) returning id`,
      [agente, JSON.stringify(itens)]));
    } catch (e) { if (e.code === "23505") throw erro(409, "Já há uma rodada de respostas aberta."); throw e; }
    if (!rows[0]) throw erro(409, "Já há uma rodada de respostas aberta.");
    await q("select pg_notify($1, $2)", [CANAL_DA_RODADA, String(rows[0].id)]);
    return { rodada: Number(rows[0].id) };
  };
  return banco.transacao ? banco.transacao(trabalho) : trabalho((sql, v) => banco.consultar(sql, v));
}

/**
 * Takes the oldest queued `respostas` round (`for update skip locked`: two dashboards do not take the same) and sets it `rodando` with
 * a new token. `{ id, agente, lote, token }` or null. The caller already has the claude slot: without a round, releases it.
 */
export async function pegarRodada(banco) {
  const token = novoToken();
  const pegou = await banco.transacao(async (q) => {
    const { rows: [r] } = await q("select id, agente, jids from prospeccao_rodadas where tipo = 'respostas' and estado = 'na-fila' order by id for update skip locked limit 1");
    if (!r) return null;
    await q("update prospeccao_rodadas set estado = 'rodando', inicio = now(), token_hash = $2 where id = $1", [r.id, hashDe(token)]);
    return r;
  });
  return pegou ? { id: Number(pegou.id), agente: pegou.agente, lote: pegou.jids ?? [], token } : null;
}

/** The round as the service follows it: state and batch. null if it does not exist. */
export async function lerRodada(banco, id) {
  const { rows: [r] } = await banco.consultar("select id, agente, tipo, estado, jids from prospeccao_rodadas where id = $1", [id]);
  return r ? { id: Number(r.id), agente: r.agente, tipo: r.tipo, estado: r.estado, lote: r.jids ?? [] } : null;
}
