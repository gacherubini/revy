// Copies Telegram conversations and, with the WhatsApp channel on (ops/channel/whatsapp.mjs), WhatsApp ones into the database history (database spec, section 2).
// The gateway writes each turn to <state>/agents/<person>/agent/openclaw-agent.sqlite, table
// transcript_events; session_windows says each session's channel. Dashboard (explicit:<uuid>) and routine
// (cron:) ones stay out: the dashboard writes its own conversation, and a routine is not a conversation.
// The timer calls on every run. OpenClaw compacts and deletes transcripts, so the point up to where it already
// copied stays in the database (historico_copiado) and only moves forward. In the same pass, a redone question
// becomes the `reformulada` signal, as on the dashboard (ops/company/signals.mjs).
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { refeita } from "../company/signals.mjs";
import { custoDaChamada } from "../operations/spending.mjs";
import { MODELOS } from "../agent/model.mjs";

const SLUG = /^[a-z][a-z0-9-]*$/;
const NOME_DE_MODELO = /^[a-z0-9._-]{1,60}$/i;
const MAX_TEXTO = 200_000;
const inteiro = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

// Context bar numbers (company agent spec, section 1) from the `usage` of the last
// model call: the context is the whole input (new + read from cache + written to cache); the window
// is the catalog's (ops/agent/model.mjs), by ref or just by model name (the deepseek/... fallback).
export function usoDaChamada(provedor, modelo, u) {
  if (!u || typeof u !== "object") return null;
  const lido = inteiro(u.cacheRead), contexto = inteiro(u.input) + lido + inteiro(u.cacheWrite);
  if (!contexto) return null;
  const m = MODELOS.find((x) => x.ref === `${provedor}/${modelo}`) ?? MODELOS.find((x) => x.ref.split("/")[1] === modelo);
  return { contexto, janela: m?.contexto ?? null, cache: lido / contexto };
}

// The OpenClaw session id becomes a stable uuid per person: the same session always lands in the same conversation.
// OpenClaw reuses the session_id after a reset (inactivity, 4h, /new); `trecho` is the created_at
// of the last reset and separates what came after. Trecho 0 (no reset) keeps the id of already copied conversations.
export function idDaConversa(pessoa, sessao, trecho = 0, canal = "telegram") {
  const h = createHash("sha1").update(`${canal}:${pessoa}:${sessao}${trecho > 0 ? `:${trecho}` : ""}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// Only the text the person and the agent exchanged: tool calls and results do not go in.
export function textoDe(mensagem) {
  const c = mensagem?.content;
  const texto = typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n") : "";
  return texto.trim().slice(0, MAX_TEXTO);
}

const ehReset = (j) => j?.type === "reset";
// /new, /reset or /clear without text after: on WhatsApp OpenClaw writes in place of the message an "[OpenClaw session new]"
// for the model to greet. Nobody wrote that; on the dashboard it became the conversation question and title.
const ABERTURA_DO_OPENCLAW = /^\[OpenClaw session [a-z]+\]$/i;

// created_at of the session's last reset up to `desde` (inclusive), or 0. OpenClaw writes the event in
// event_json or, compressed, in event_zstd. First json_extract (cheap, uses only what is in json);
// then only the zstd rows newer than that find, newest to oldest, stopping at the first
// reset: json_extract does not see inside zstd, and decompressing everything every time would be expensive.
function resetAnterior(db, sessao, desde, descomprimir) {
  const j = db.prepare(
    `select max(created_at) as t from transcript_events where session_id = ? and created_at <= ? and event_json is not null and json_extract(event_json, '$.type') = 'reset'`,
  ).get(sessao, desde);
  const achado = Number.isFinite(j?.t) ? j.t : 0;
  const zstd = db.prepare(
    `select created_at, event_zstd from transcript_events where session_id = ? and created_at <= ? and created_at > ? and event_json is null and event_zstd is not null order by created_at desc, seq desc`,
  ).all(sessao, desde, achado);
  for (const l of zstd) {
    try { if (ehReset(JSON.parse(descomprimir(l.event_zstd).toString("utf8")))) return l.created_at; } catch { /* unreadable row: go on */ }
  }
  return achado;
}

// New turns of a profile, per session of the `canais` (and `trecho`, the start after the last reset), from `desde` (exclusive).
export function lerTurnos(arquivo, desde, { abrir, descomprimir, canais = ["telegram"] }) {
  const db = abrir(arquivo);
  try {
    const linhas = db.prepare(
      `select e.session_id, e.event_json, e.event_zstd, e.created_at from transcript_events e
       where e.created_at > ? and e.session_id in (select session_id from session_windows where session_key like 'agent:%:telegram:%'${canais.includes("whatsapp") ? " or channel = 'whatsapp' or session_key like 'agent:%:whatsapp:%'" : ""})
       order by e.created_at, e.seq`,
    ).all(desde);
    // Each session's channel: WhatsApp by the window channel or by the key; the rest is Telegram.
    const doWhatsapp = new Set(canais.includes("whatsapp")
      ? db.prepare("select session_id from session_windows where channel = 'whatsapp' or session_key like 'agent:%:whatsapp:%'").all().map((r) => String(r.session_id))
      : []);
    // Start of each session's current stretch: the last reset already copied, then each reset of this pass.
    const trechos = new Map();
    for (const sessao of new Set(linhas.map((l) => String(l.session_id)))) trechos.set(sessao, resetAnterior(db, sessao, desde, descomprimir));
    const turnos = [];
    // Cost of calls since the last copied reply, per session: a call with a tool does not become a
    // message, but its cost goes into the reply that comes after. Only within this pass.
    const gasto = new Map();
    let ate = desde;
    for (const l of linhas) {
      if (!Number.isFinite(l.created_at)) continue;
      ate = Math.max(ate, l.created_at);
      let ev;
      try { ev = JSON.parse(l.event_json ?? descomprimir(l.event_zstd).toString("utf8")); } catch { continue; }
      const sessao = String(l.session_id), canal = doWhatsapp.has(sessao) ? "whatsapp" : "telegram";
      if (ehReset(ev)) { trechos.set(sessao, l.created_at); gasto.delete(sessao); continue; }
      const m = ev?.message;
      if (!m || !["user", "assistant"].includes(m.role)) continue;
      const texto = textoDe(m), trecho = trechos.get(sessao) ?? 0;
      if (m.role === "user") {
        if (texto && !(canal === "whatsapp" && ABERTURA_DO_OPENCLAW.test(texto))) turnos.push({ sessao, trecho, canal, papel: "user", texto, quando: l.created_at });
        continue;
      }
      const modelo = NOME_DE_MODELO.test(m.provider ?? "") && NOME_DE_MODELO.test(m.model ?? "") ? `${m.provider}/${m.model}` : null;
      const custo = m.usage && typeof m.usage === "object" ? custoDaChamada(modelo, m.usage) : null;
      if (custo !== null) gasto.set(sessao, (gasto.get(sessao) ?? 0) + custo);
      if (!texto) continue;
      const turno = { sessao, trecho, canal, papel: "assistant", texto, quando: l.created_at };
      if (gasto.has(sessao)) turno.custo = gasto.get(sessao);
      if (modelo) turno.modelo = modelo;
      const uso = modelo ? usoDaChamada(m.provider, m.model, m.usage) : null;
      if (uso) turno.uso = uso;
      gasto.delete(sessao);
      turnos.push(turno);
    }
    return { turnos, ate };
  } finally {
    db.close();
  }
}

// Writes a person's turns and the new point in the same transaction: if it fails, the next run redoes it.
export async function gravarTurnos(banco, pessoa, { turnos, ate }) {
  return banco.transacao(async (q) => {
    const { rows } = await q("select ate from historico_copiado where pessoa = $1 for update", [pessoa]);
    // Another run already passed here: nothing to do.
    if (rows[0] && Number(rows[0].ate) >= ate) return 0;
    const porTrecho = new Map();
    for (const t of turnos) {
      const chave = JSON.stringify([t.sessao, t.trecho ?? 0, t.canal ?? "telegram"]);
      (porTrecho.get(chave) ?? porTrecho.set(chave, []).get(chave)).push(t);
    }
    for (const lista of porTrecho.values()) {
      const canal = lista[0].canal ?? "telegram";
      const id = idDaConversa(pessoa, lista[0].sessao, lista[0].trecho ?? 0, canal);
      const titulo = (lista.find((t) => t.papel === "user")?.texto ?? (canal === "whatsapp" ? "WhatsApp" : "Telegram")).replace(/\s+/g, " ").slice(0, 80);
      await q(
        `insert into conversas (id, pessoa, canal, titulo, criada, atualizada) values ($1, $2, $6, $3, to_timestamp($4 / 1000.0), to_timestamp($5 / 1000.0))
         on conflict (id) do update set atualizada = excluded.atualizada, oculta = false`,
        [id, pessoa, titulo, lista[0].quando, lista.at(-1).quando, canal],
      );
      const { rows: [{ proxima }] } = await q("select coalesce(max(ordem) + 1, 0) as proxima from mensagens where conversa = $1", [id]);
      await q(
        // `dados` carries the time and, on the reply, cost, model and usage: the dashboard draws the context bar with them.
        "insert into mensagens (conversa, ordem, papel, texto, dados) select $1, $2 + x.i, x.papel, x.texto, x.dados from jsonb_to_recordset($3::jsonb) as x(i int, papel text, texto text, dados jsonb)",
        // The reply also carries the gateway session (and the trecho): the turn Trace is read by it (/api/agente/turnos).
        [id, proxima, JSON.stringify(lista.map(({ papel, texto, quando, custo, modelo, uso, sessao, trecho }, i) => ({ i, papel, texto, dados: { quando, ...(custo !== undefined && { custo }), ...(modelo && { modelo }), ...(uso && { uso }), ...(papel === "assistant" && sessao && { sessao, ...(trecho > 0 && { trecho }) }) } })))],
      );
    }
    await q("insert into historico_copiado (pessoa, ate) values ($1, $2) on conflict (pessoa) do update set ate = excluded.ate", [pessoa, ate]);
    return turnos.length;
  });
}

// Each of the person's messages against their previous one: in the batch or, for the first, `anterior` (the last one already copied).
export function reformuladas(turnos, anterior = null) {
  const achadas = [];
  let antes = anterior;
  for (const t of turnos) {
    if (t.papel !== "user") continue;
    const r = refeita(antes, t.texto, t.quando);
    if (r) achadas.push({ sessao: t.sessao, trecho: t.trecho ?? 0, canal: t.canal ?? "telegram", detalhe: { ...r, canal: t.canal ?? "telegram" } });
    antes = { texto: t.texto, quando: t.quando };
  }
  return achadas;
}

async function ultimaPergunta(banco, pessoa, canal = "telegram") {
  const { rows } = await banco.consultar(
    `select m.texto, (m.dados->>'quando')::bigint as quando from mensagens m join conversas c on c.id = m.conversa
     where c.pessoa = $1 and c.canal = $2 and m.papel = 'user' and m.dados ? 'quando'
     order by (m.dados->>'quando')::bigint desc limit 1`,
    [pessoa, canal],
  );
  return rows[0] ? { texto: rows[0].texto, quando: Number(rows[0].quando) } : null;
}

// One pass over all people. A profile without an OpenClaw database has not talked yet: skip.
// Returns how many turns it copied per person; a read failure of one profile does not stop the others.
// `sinais` (ops/company/signals.mjs) is optional: without it the copy does not look for a redone question.
export async function copiarHistorico({ banco, estado, pessoas, sinais = null, canais = ["telegram"] }) {
  const sqlite = await import("node:sqlite");
  const zlib = await import("node:zlib");
  const opcoes = { abrir: (a) => new sqlite.DatabaseSync(a, { readOnly: true }), descomprimir: zlib.zstdDecompressSync };
  const copiados = {}, falhas = [];
  for (const pessoa of pessoas.filter((p) => SLUG.test(p))) {
    const arquivo = join(estado, "agents", pessoa, "agent", "openclaw-agent.sqlite");
    if (!existsSync(arquivo)) continue;
    const { rows } = await banco.consultar("select ate from historico_copiado where pessoa = $1", [pessoa]);
    let lido;
    try { lido = lerTurnos(arquivo, Number(rows[0]?.ate ?? 0), { ...opcoes, canais }); } catch { falhas.push(pessoa); continue; }
    if (lido.ate <= Number(rows[0]?.ate ?? 0)) continue;
    const refeitas = [];
    if (sinais) for (const canal of canais) refeitas.push(...reformuladas(lido.turnos.filter((t) => (t.canal ?? "telegram") === canal), await ultimaPergunta(banco, pessoa, canal)));
    copiados[pessoa] = await gravarTurnos(banco, pessoa, lido);
    // Only whoever wrote signals: another run that already copied these turns already signaled too.
    if (!copiados[pessoa]) continue;
    for (const r of refeitas) {
      await sinais.registrar({ pessoa, tipo: "reformulada", conversa: idDaConversa(pessoa, r.sessao, r.trecho, r.canal), detalhe: r.detalhe }).catch(() => {});
    }
  }
  return { copiados, falhas };
}
