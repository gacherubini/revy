// The "Work" view of the Prospecting agent chat: what it did, in order and with time, one block per day (SP time).
// Read only: the sends that went out (prospeccao_envios.enviado_em), the rehearsals that were born (send prospeccao_pendencias), the
// messages the leads sent (prospeccao_mensagens), stage changes, refusals and stopped queues (prospeccao_eventos),
// searches (prospeccao_buscas) and bell notices (prospeccao_avisos). Outputs the lead's clean name (`nomeSeguro`), never the
// phone; the lead's text goes only as a short preview, which the screen puts in by textContent.
import { textoDoAviso } from "./avisos.mjs";
import { nomeSeguro } from "./chegada.mjs";
import { ROTULO_DA_ETAPA, motivoEmPalavras } from "./etapas.mjs";
import { lerListas } from "./nichos.mjs";
import { FUSO, dataLocal } from "./regras.mjs";

export const DIAS_MAX = 7;
export const LIMITE = 300;
const DIA_MS = 86_400_000;
const PREVIA = 70;
// Several messages in a row from the same lead become a single row.
const JUNTAR_MS = 5 * 60_000;
// Stages already shown by another event (the sent opening, their message): not repeated as a stage change.
const ETAPAS_CALADAS = new Set(["fila", "abordada", "respondeu"]);
// Notices the Work view already shows through another source.
const AVISOS_DE_FORA = ["respondeu", "nao-enviado"];

const iso = (d) => new Date(d).toISOString();
const curto = (t, n) => { const s = String(t ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

// The refusal reason in words: the code ("etapa: ...") leaves; the rest is our sentence, never lead text.
function motivoDaRecusa(m) {
  const s = String(m ?? "");
  if (s === "pix") return "falava de pagamento";
  return curto(s.replace(/^[a-z][a-z-]*: /, ""), 120);
}

/** The SP day `dias - 1` before today, and the instant it starts (SP is UTC-3 all year). */
export function janela(agora, dias) {
  const n = Math.min(DIAS_MAX, Math.max(1, Number.isInteger(dias) ? dias : 2));
  const inicio = dataLocal(new Date(agora.getTime() - (n - 1) * DIA_MS));
  return { dias: n, inicio, desde: new Date(`${inicio}T03:00:00Z`), hoje: dataLocal(agora) };
}

/**
 * `{ hoje, dias: [{ data, resumo, eventos }] }`, days from oldest to today and events from oldest to newest, at
 * most `LIMITE` events in total (the newest stay).
 */
export async function trabalhoDoAgente(banco, { agente, agora, dias = 2 }) {
  const j = janela(agora, dias);
  const q = (sql, extra = []) => banco.consultar(sql, [agente, j.desde, LIMITE, ...extra]).then((r) => r.rows);
  const [listas, enviados, ensaios, mensagens, eventos, buscas, avisos] = await Promise.all([
    lerListas(banco, agente),
    q(`select e.tipo, e.enviado_em as em, e.lead, l.nome, l.nome_exibicao from prospeccao_envios e left join prospeccao_leads l on l.id = e.lead
       where e.agente = $1 and e.estado in ('enviado', 'enviando') and e.enviado_em >= $2 order by e.enviado_em desc limit $3`),
    q(`select p.criada as em, p.dados->>'tipo' as tipo, l.id as lead, l.nome, l.nome_exibicao from prospeccao_pendencias p
       left join prospeccao_leads l on p.dados->>'lead' ~ '^[0-9]{1,15}$' and l.id = (p.dados->>'lead')::bigint and l.agente = p.agente
       where p.agente = $1 and p.tipo = 'envio' and p.criada >= $2 order by p.criada desc limit $3`),
    // Only conversation linked to a lead: a personal contact on the same number never appears.
    q(`select m.ts, m.texto, c.lead, l.nome, l.nome_exibicao from prospeccao_mensagens m join prospeccao_conversas c on c.id = m.conversa
       join prospeccao_leads l on l.id = c.lead where c.agente = $1 and not m.de_mim and m.ts >= extract(epoch from $2::timestamptz) * 1000 order by m.ts desc limit $3`),
    q(`select v.tipo, v.dados, v.em, v.lead, l.nome, l.nome_exibicao from prospeccao_eventos v left join prospeccao_leads l on l.id = v.lead
       where v.agente = $1 and v.em >= $2 order by v.em desc limit $3`),
    q(`select b.estado, b.nicho, n.nome as nicho_nome, jsonb_array_length(b.cidades) as cidades, b.contagens, coalesce(b.inicio, b.criada) as comecou, b.fim
       from prospeccao_buscas b left join prospeccao_nichos n on n.agente = b.agente and n.slug = b.nicho
       where b.agente = $1 and (coalesce(b.inicio, b.criada) >= $2 or b.fim >= $2) order by b.id desc limit $3`),
    q(`select a.tipo, a.criado as em, a.lead, l.nome, l.nome_exibicao, l.aguardando_dono from prospeccao_avisos a left join prospeccao_leads l on l.id = a.lead
       where a.agente = $1 and a.criado >= $2 and a.tipo <> all($4::text[]) order by a.criado desc limit $3`, [AVISOS_DE_FORA]),
  ]);
  const quem = (r) => (r.lead == null ? null : { id: Number(r.lead), nome: nomeSeguro({ nomeExibicao: r.nome_exibicao, nome: r.nome }, listas) });
  const todos = [];
  for (const r of enviados) todos.push({ em: iso(r.em), tipo: "enviado", envio: r.tipo, lead: quem(r) });
  for (const r of ensaios) todos.push({ em: iso(r.em), tipo: "ensaio", envio: String(r.tipo ?? "").slice(0, 20), lead: quem(r) });
  for (const r of [...mensagens].reverse()) {
    const ultimo = todos.at(-1), em = Number(r.ts);
    if (ultimo?.tipo === "respondeu" && ultimo.lead?.id === Number(r.lead) && em - Date.parse(ultimo.em) < JUNTAR_MS) { ultimo.quantas += 1; continue; }
    todos.push({ em: iso(em), tipo: "respondeu", lead: quem(r), previa: curto(r.texto, PREVIA), quantas: 1 });
  }
  for (const r of eventos) {
    const d = r.dados ?? {};
    if (r.tipo === "etapa") {
      if (ETAPAS_CALADAS.has(d.para) || !ROTULO_DA_ETAPA[d.para]) continue;
      todos.push({ em: iso(r.em), tipo: "etapa", lead: quem(r), para: d.para, rotulo: ROTULO_DA_ETAPA[d.para], ...(d.motivo && { motivo: curto(d.motivo, 120) }) });
    } else if (r.tipo === "recusado") {
      todos.push({ em: iso(r.em), tipo: "recusado", envio: String(d.tipo ?? "").slice(0, 20), lead: quem(r), motivo: motivoDaRecusa(d.motivo) });
    } else if (r.tipo === "parado" && (d.motivo === "horario" || d.motivo === "teto")) {
      todos.push({ em: iso(r.em), tipo: "parado", motivo: d.motivo, ate: Number.isFinite(Date.parse(d.ate)) ? iso(d.ate) : null });
    }
  }
  for (const r of buscas) {
    const nicho = curto(r.nicho_nome ?? r.nicho, 60), c = r.contagens ?? {};
    if (r.comecou && new Date(r.comecou) >= j.desde) todos.push({ em: iso(r.comecou), tipo: "busca", fase: "comecou", nicho, cidades: Number(r.cidades) || 0 });
    if (r.fim && new Date(r.fim) >= j.desde && ["pronta", "falhou", "interrompida"].includes(r.estado)) {
      todos.push({ em: iso(r.fim), tipo: "busca", fase: r.estado, nicho, ...(r.estado === "pronta" && { entraram: Number(c.entraram) || 0, lidas: Number(c.lidas) || 0 }) });
    }
  }
  for (const r of avisos) {
    const lead = quem(r);
    todos.push({ em: iso(r.em), tipo: "aviso", aviso: r.tipo, lead, texto: textoDoAviso(r.tipo, { nomeExibicao: lead?.nome }),
      ...(r.tipo === "esperando" && r.aguardando_dono && { motivo: motivoEmPalavras(r.aguardando_dono) }) });
  }
  todos.sort((a, b) => Date.parse(a.em) - Date.parse(b.em));
  const ultimos = todos.slice(-LIMITE);

  const porDia = new Map();
  for (let t = j.desde.getTime(); dataLocal(new Date(t)) <= j.hoje; t += DIA_MS) porDia.set(dataLocal(new Date(t)), { data: dataLocal(new Date(t)), resumo: null, eventos: [] });
  for (const e of ultimos) porDia.get(dataLocal(new Date(e.em)))?.eventos.push(e);
  for (const r of await resumos(banco, agente, j)) { const d = porDia.get(r.data); if (d) d.resumo = r; }
  return { hoje: j.hoje, dias: [...porDia.values()].map((d) => ({ ...d, resumo: d.resumo ?? resumoVazio(d.data) })) };
}

const resumoVazio = (data) => ({ data, aberturas: 0, lembretes: 0, respostas: 0, responderam: 0, passaram: 0, naoSairam: 0 });

// The day's counts, from the whole database (not the list cut at LIMITE).
async function resumos(banco, agente, j) {
  const dia = (col) => `(${col} at time zone '${FUSO}')::date::text`;
  const { rows } = await banco.consultar(
    `with envios as (
       select ${dia("enviado_em")} as data,
              count(*) filter (where tipo = 'abertura')::int as aberturas,
              count(*) filter (where tipo in ('lembrete', 'follow-up'))::int as lembretes,
              count(*) filter (where tipo in ('resposta', 'segunda'))::int as respostas
       from prospeccao_envios where agente = $1 and estado in ('enviado', 'enviando') and enviado_em >= $2 group by 1),
     delas as (
       select ${dia("to_timestamp(m.ts / 1000.0)")} as data, count(distinct c.lead)::int as responderam
       from prospeccao_mensagens m join prospeccao_conversas c on c.id = m.conversa
       where c.agente = $1 and c.lead is not null and not m.de_mim and m.ts >= $3 group by 1),
     passaram as (
       select ${dia("criado")} as data, count(*)::int as passaram from prospeccao_avisos
       where agente = $1 and tipo = 'esperando' and criado >= $2 group by 1),
     recusas as (
       select ${dia("em")} as data, count(*)::int as nao_sairam from prospeccao_eventos
       where agente = $1 and tipo = 'recusado' and em >= $2 group by 1)
     select d.data, coalesce(e.aberturas, 0) as aberturas, coalesce(e.lembretes, 0) as lembretes, coalesce(e.respostas, 0) as respostas,
            coalesce(x.responderam, 0) as responderam, coalesce(p.passaram, 0) as passaram, coalesce(r.nao_sairam, 0) as nao_sairam
     from (select data from envios union select data from delas union select data from passaram union select data from recusas) d
     left join envios e using (data) left join delas x using (data) left join passaram p using (data) left join recusas r using (data)`,
    [agente, j.desde, j.desde.getTime()]);
  return rows.map((r) => ({ data: r.data, aberturas: r.aberturas, lembretes: r.lembretes, respostas: r.respostas, responderam: r.responderam, passaram: r.passaram, naoSairam: r.nao_sairam }));
}
