// Prospecting agent leads in Postgres (prospeccao_leads and neighbors). The lead comes out in camelCase, in the format
// ops/prospecting/stages.mjs expects: every date field (`*Em`, `criado`, `atualizado`) is an ISO string, never Date, because
// the ported rules compare these strings with each other (a Date against a string turns off the follow-up lock without error).
// Every function first receives any `{ consultar }`: the database of ops/common/database.mjs or `{ consultar: q }` of an
// already open transaction.
import { erro } from "../common/util.mjs";
import { PROSPECCAO_PADRAO } from "./config.mjs";
import { registrarEvento } from "./events.mjs";
import { COLUNAS, ETAPAS, colunaDoLead, devidoLembrete, enviosQueContamHoje, motivoSemFollowUp, tetoDoDia } from "./stages.mjs";
import { chaveTelefone, iso, normalizar } from "./rules.mjs";

// Lead field → column. `id`, `criado` and `atualizado` are read only.
const CAMPOS = {
  agente: "agente", canal: "canal", placeId: "place_id", instagram: "instagram", telefone: "telefone",
  chaveTelefone: "chave_telefone", telefoneRepetido: "telefone_repetido", nicho: "nicho", nome: "nome",
  nomeExibicao: "nome_exibicao", artigo: "artigo", cidade: "cidade", categoria: "categoria", site: "site",
  endereco: "endereco", nota: "nota", avaliacoes: "avaliacoes", foto: "foto", grupo: "grupo", motivo: "motivo",
  etapa: "etapa", motivoPerda: "motivo_perda", precoAtual: "preco_atual", assumida: "assumida",
  aguardandoDono: "aguardando_dono", previa: "previa", print: "print",
  abordadaEm: "abordada_em", lembreteEm: "lembrete_em", followUpEm: "follow_up_em", exemploEm: "exemplo_em",
  printEm: "print_em", ultimaDelaEm: "ultima_dela_em", audioEm: "audio_em",
  respostaDe: "resposta_de", enviadasPelaIA: "enviadas_pela_ia", notas: "notas", importado: "importado",
};
const SO_LEITURA = new Set(["id", "criado", "atualizado"]);
const JSON_CAMPOS = new Set(["aguardandoDono", "previa", "print", "enviadasPelaIA"]);

function paraLead(r) {
  if (!r) return null;
  const l = { id: Number(r.id) };
  for (const [campo, coluna] of Object.entries(CAMPOS)) l[campo] = r[coluna];
  for (const campo of Object.keys(CAMPOS)) if (campo.endsWith("Em")) l[campo] = iso(l[campo]);
  l.nota = l.nota == null ? null : Number(l.nota);
  l.criado = iso(r.criado);
  l.atualizado = iso(r.atualizado);
  return l;
}

const valor = (campo, v) => (JSON_CAMPOS.has(campo) && v != null ? JSON.stringify(v) : v);

/** Database message → format of `conferir`/`devolver` (`{ de: 'eu'|'ela', texto, peloServidor }`). */
export const paraLeitura = (m) => ({ de: m.deMim ? "eu" : "ela", texto: m.texto, peloServidor: m.servidor != null });

/** Writes a new lead and returns the id, or null if it already exists (place_id, phone or Instagram). Does not abort the transaction. */
export async function inserirLead(banco, lead) {
  const l = { ...lead };
  if (l.chaveTelefone === undefined) l.chaveTelefone = chaveTelefone(l.telefone);
  const colunas = [];
  const valores = [];
  for (const [campo, v] of Object.entries(l)) {
    if (v === undefined) continue;
    if (!CAMPOS[campo]) throw new Error(`campo do lead desconhecido: ${campo}`);
    colunas.push(CAMPOS[campo]);
    valores.push(valor(campo, v));
  }
  const { rows } = await banco.consultar(
    `insert into prospeccao_leads (${colunas.join(", ")}) values (${valores.map((_, i) => `$${i + 1}`).join(", ")})
     on conflict do nothing returning id`, valores);
  return rows[0] ? Number(rows[0].id) : null;
}

export async function lerLead(banco, id) {
  return paraLead((await banco.consultar("select * from prospeccao_leads where id = $1", [id])).rows[0]);
}

export async function listarLeads(banco, { agente, nicho, canal, etapas } = {}) {
  const onde = ["agente = $1"];
  const valores = [agente];
  if (nicho) { valores.push(nicho); onde.push(`nicho = $${valores.length}`); }
  if (canal) { valores.push(canal); onde.push(`canal = $${valores.length}`); }
  if (etapas?.length) { valores.push(etapas); onde.push(`etapa = any($${valores.length})`); }
  const { rows } = await banco.consultar(`select * from prospeccao_leads where ${onde.join(" and ")} order by id`, valores);
  return rows.map(paraLead);
}

// Without `transacao`, the database is already an open transaction (`{ consultar: q }`): runs in it.
export const emTransacao = (banco, fazer) => (banco.transacao ? banco.transacao((q) => fazer({ consultar: q })) : fazer(banco));

/**
 * Locks the lead, applies `fn` to it (the stages.mjs functions) and writes only the changed fields. If `fn` throws, nothing
 * is written. A changed phone takes the key along.
 */
export function mudarLead(banco, id, fn) {
  return emTransacao(banco, async (tx) => {
    const atual = paraLead((await tx.consultar("select * from prospeccao_leads where id = $1 for update", [id])).rows[0]);
    if (!atual) throw erro(404, "Lead não encontrado.");
    const lead = structuredClone(atual);
    await fn(lead);
    if (lead.telefone !== atual.telefone && lead.chaveTelefone === atual.chaveTelefone) lead.chaveTelefone = chaveTelefone(lead.telefone);
    const sets = [];
    const valores = [id];
    for (const [campo, v] of Object.entries(lead)) {
      const igual = JSON.stringify(v) === JSON.stringify(atual[campo]);
      if (SO_LEITURA.has(campo)) { if (!igual) throw new Error(`campo do lead só de leitura: ${campo}`); continue; }
      if (!CAMPOS[campo]) throw new Error(`campo do lead desconhecido: ${campo}`);
      if (igual) continue;
      valores.push(valor(campo, v ?? null));
      sets.push(`${CAMPOS[campo]} = $${valores.length}`);
    }
    if (!sets.length) return atual;
    const { rows } = await tx.consultar(
      `update prospeccao_leads set ${sets.join(", ")}, atualizado = now() where id = $1 returning *`, valores);
    const novo = paraLead(rows[0]);
    // The stage change goes to the Work view of the agent chat, in the same transaction (undone together).
    if (novo.etapa !== atual.etapa) {
      const dados = { de: atual.etapa, para: novo.etapa, ...(novo.etapa === "perdido" && novo.motivoPerda && { motivo: String(novo.motivoPerda).slice(0, 120) }) };
      await registrarEvento(tx, { agente: novo.agente, lead: novo.id, tipo: "etapa", dados });
    }
    return novo;
  });
}

/** Everything the Queue refuses as already seen, across the whole installation: place_id, normalized name and `tel:<key>`. */
export async function jaVistos(banco) {
  const { rows } = await banco.consultar("select place_id, nome, chave_telefone from prospeccao_leads");
  const vistos = new Set();
  for (const r of rows) {
    if (r.place_id) vistos.add(r.place_id);
    vistos.add(normalizar(r.nome));
    if (r.chave_telefone) vistos.add(`tel:${r.chave_telefone}`);
  }
  return vistos;
}

/** The `ultimas` messages of the lead's conversations, oldest to newest. */
export async function mensagensDoLead(banco, leadId, { ultimas = 100 } = {}) {
  const { rows } = await banco.consultar(
    `select m.de_mim, m.texto, m.ts, m.servidor from prospeccao_mensagens m
     join prospeccao_conversas c on c.id = m.conversa
     where c.lead = $1 order by m.ts desc, m.id desc limit $2`, [leadId, ultimas]);
  return rows.reverse().map((r) => ({ deMim: r.de_mim, texto: r.texto, ts: Number(r.ts), servidor: r.servidor }));
}

/** Sends that went out (or are going out) through the channel, `{ data: 'YYYY-MM-DD' SP, tipo }`. Without channel = WhatsApp. */
export async function enviosDoAgente(banco, agente, canal) {
  const { rows } = await banco.consultar(
    `select data::text as data, tipo from prospeccao_envios
     where agente = $1 and coalesce(canal, 'whatsapp') = $2 and estado in ('enviado', 'enviando') and data is not null
     order by data, id`, [agente, canal]);
  return rows.map((r) => ({ data: r.data, tipo: r.tipo }));
}

/**
 * The Board's Today strip. Cap and sent count for WhatsApp in this delivery (the split by channel comes in 2a).
 * `dias` is the config `dias` block (reminder deadline).
 */
export async function resumoDoAgente(banco, agente, { agora, ritmo = PROSPECCAO_PADRAO.ritmo, dias = PROSPECCAO_PADRAO.dias }) {
  const leads = await listarLeads(banco, { agente });
  // A lead of a non-active niche has no due reminder or follow-up: its cold side is stopped.
  const { rows: semFrio } = await banco.consultar("select slug from prospeccao_nichos where agente = $1 and estado <> 'ativo'", [agente]);
  const parados = new Set(semFrio.map((r) => r.slug));
  const porEtapa = Object.fromEntries(ETAPAS.map((e) => [e, 0]));
  const porColuna = Object.fromEntries(COLUNAS.map((c) => [c.id, 0]));
  const devidos = { lembrete: 0, followUp: 0 };
  let aguardandoVoce = 0;
  for (const l of leads) {
    porEtapa[l.etapa]++;
    porColuna[colunaDoLead(l)]++;
    if (!parados.has(l.nicho) && devidoLembrete(l, agora, { canal: l.canal ?? "whatsapp", dias: dias.lembrete })) devidos.lembrete++;
    if (!parados.has(l.nicho) && !l.assumida && motivoSemFollowUp(l, agora) === null) devidos.followUp++;
    if (l.aguardandoDono) aguardandoVoce++;
  }
  const envios = await enviosDoAgente(banco, agente, "whatsapp");
  const { rows: [contas] } = await banco.consultar(
    `select
       (select count(*)::int from prospeccao_envios where agente = $1 and estado = 'na-fila') as fila,
       (select count(*)::int from prospeccao_conversas c join prospeccao_leads l on l.id = c.lead
         where c.agente = $1 and l.etapa <> 'perdido' and not l.assumida
           and (select m.de_mim from prospeccao_mensagens m where m.conversa = c.id order by m.ts desc, m.id desc limit 1) = false
       ) as respostas`, [agente]);
  return {
    porEtapa, porColuna,
    enviadasHoje: enviosQueContamHoje(envios, agora),
    teto: tetoDoDia(envios, agora, ritmo.whatsapp),
    filaDeEnvio: contas.fila,
    devidos,
    respostasEsperando: contas.respostas,
    aguardandoVoce,
  };
}
