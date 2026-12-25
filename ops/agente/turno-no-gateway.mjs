// What the gateway did with a dashboard chat turn that the dashboard restart cut off (site/servidor/retomar-chat.mjs).
// The gateway saves each session in <estado>/agents/<entrada>/agent/openclaw-agent.sqlite (OpenClaw 2026.9.6): the dashboard
// conversation is the session `agent:<entrada>:explicit:<conversa>`, and its row in session_windows says whether the last run is still
// going (`running`), ended well (`done`) or not (`failed`, `killed`, `timeout`), and when it started (started_at, ms).
// The reply is the model's last message in transcript_events after the turn start; a message that called a tool, was aborted or
// errored is not a reply. Read only: the gateway keeps owning the file.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { textoDe } from "../canal/historico.mjs";
import { custoDaChamada } from "../operacao/consumo.mjs";

const ENTRADA = /^[a-z0-9][a-z0-9-]{0,80}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOME_DE_MODELO = /^[a-z0-9._-]{1,60}$/i;
// The clock is the same (dashboard and gateway on the same machine); the slack only covers rounding.
const FOLGA_MS = 2000;
const NAO_E_RESPOSTA = new Set(["toolUse", "aborted", "error"]);

// `desde`: when the dashboard sent the turn (ms). Returns { estado } with:
//   'rodando'      the gateway is still working on it;
//   'pronto'       ended well: { texto, modelo };
//   'perdido'      started and did not end well (cut, error, no final message);
//   'nao-comecou'  the session has no run after `desde` (the CLI died before delivering);
//   'sem-registro' the profile has no gateway database (outside OpenClaw, or never talked).
export function lerTurnoNoGateway({ estado, entrada, conversa, desde, abrir, descomprimir }) {
  if (!ENTRADA.test(String(entrada ?? "")) || !UUID.test(String(conversa ?? "")) || !Number.isFinite(desde)) return { estado: "sem-registro" };
  const arquivo = join(estado, "agents", entrada, "agent", "openclaw-agent.sqlite");
  if (!existsSync(arquivo)) return { estado: "sem-registro" };
  const db = abrir(arquivo);
  try {
    const janela = db.prepare(
      "select session_id, status, started_at from session_windows where session_key = ? order by coalesce(started_at, created_at) desc, updated_at desc limit 1",
    ).get(`agent:${entrada}:explicit:${String(conversa).toLowerCase()}`);
    if (!janela || !(Number(janela.started_at) >= desde - FOLGA_MS)) return { estado: "nao-comecou" };
    if (janela.status === "running") return { estado: "rodando" };
    if (janela.status !== "done") return { estado: "perdido", status: janela.status ?? null };
    const linhas = db.prepare(
      "select event_json, event_zstd from transcript_events where session_id = ? and created_at >= ? order by seq desc limit 200",
    ).all(janela.session_id, desde - FOLGA_MS);
    for (const l of linhas) {
      let ev;
      try { ev = JSON.parse(l.event_json ?? descomprimir(l.event_zstd).toString("utf8")); } catch { continue; }
      const m = ev?.message;
      if (m?.role !== "assistant") continue;
      // The model's last message decides: if it does not close the turn, there is no final reply.
      const texto = textoDe(m);
      if (NAO_E_RESPOSTA.has(m.stopReason) || !texto) return { estado: "perdido", status: m.stopReason ?? null };
      const modelo = NOME_DE_MODELO.test(m.provider ?? "") && NOME_DE_MODELO.test(m.model ?? "") ? `${m.provider}/${m.model}` : null;
      return { estado: "pronto", texto, modelo };
    }
    return { estado: "perdido", status: "sem-fala" };
  } finally {
    db.close();
  }
}

// The mid-turn messages the gateway already put into the turn's conversation (agente.mjs, chat.send with queueMode steer). OpenClaw
// 2026.9.6 writes each owner message in transcript_events with `idempotencyKey` "<chat.send id>:user"; one steered
// into the running turn carries `__openclaw.steerTargetRunId`. Returns a Map id -> { conduzida, antes }, only with the requested `ids`
// and only after `desde`. `antes`: the whole message the model had just closed, without a tool, when the message came in (one
// before a tool is already text between steps). The live text does not work: it is written at intervals and loses the end of the message. Read only, like lerTurnoNoGateway.
export function lerMeioNoGateway({ estado, entrada, conversa, desde, ids, abrir, descomprimir }) {
  const achadas = new Map();
  const procurados = new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && id));
  if (!procurados.size || !ENTRADA.test(String(entrada ?? "")) || !UUID.test(String(conversa ?? "")) || !Number.isFinite(desde)) return achadas;
  const arquivo = join(estado, "agents", entrada, "agent", "openclaw-agent.sqlite");
  if (!existsSync(arquivo)) return achadas;
  const db = abrir(arquivo);
  try {
    const janela = db.prepare("select session_id from session_windows where session_key = ? order by coalesce(started_at, created_at) desc, updated_at desc limit 1")
      .get(`agent:${entrada}:explicit:${String(conversa).toLowerCase()}`);
    if (!janela) return achadas;
    const linhas = db.prepare("select event_json, event_zstd from transcript_events where session_id = ? and created_at >= ? order by seq").all(janela.session_id, desde - FOLGA_MS);
    let antes = "";
    for (const l of linhas) {
      let ev;
      try { ev = JSON.parse(l.event_json ?? descomprimir(l.event_zstd).toString("utf8")); } catch { continue; }
      const m = ev?.message;
      if (!m) continue;
      const fala = antes;
      antes = m.role === "assistant" && !NAO_E_RESPOSTA.has(m.stopReason) ? textoDe(m) || "" : "";
      if (m.role !== "user" || typeof m.idempotencyKey !== "string") continue;
      const id = m.idempotencyKey.replace(/:user$/, "");
      if (procurados.has(id) && !achadas.has(id)) achadas.set(id, { conduzida: typeof m.__openclaw?.steerTargetRunId === "string", ...(fala && { antes: fala }) });
    }
    return achadas;
  } finally {
    db.close();
  }
}
export async function meioNoGateway(opcoes) {
  try {
    const sqlite = await import("node:sqlite");
    const zlib = await import("node:zlib");
    return lerMeioNoGateway({ ...opcoes, abrir: (a) => new sqlite.DatabaseSync(a, { readOnly: true }), descomprimir: zlib.zstdDecompressSync });
  } catch {
    return new Map();
  }
}

// The same, with Node's node:sqlite and zstd. A read failure (locked file, new schema version) becomes 'sem-registro':
// the caller runs the turn again instead of waiting for a gateway it cannot read.
export async function turnoNoGateway({ estado, entrada, conversa, desde }) {
  try {
    const sqlite = await import("node:sqlite");
    const zlib = await import("node:zlib");
    return lerTurnoNoGateway({ estado, entrada, conversa, desde, abrir: (a) => new sqlite.DatabaseSync(a, { readOnly: true }), descomprimir: zlib.zstdDecompressSync });
  } catch {
    return { estado: "sem-registro" };
  }
}

// The spend (US$) of a dashboard conversation since `desde`: each model call of the transcript, by the Consumption calculation
// (custoDaChamada: the real cost, or the table when the provider charges by subscription and records total 0). Sums all the key's
// sessions, because compaction switches session mid-turn. null without any priced call.
export function lerGastoNoGateway({ estado, entrada, conversa, desde, abrir, descomprimir }) {
  if (!ENTRADA.test(String(entrada ?? "")) || !UUID.test(String(conversa ?? "")) || !Number.isFinite(desde)) return null;
  const arquivo = join(estado, "agents", entrada, "agent", "openclaw-agent.sqlite");
  if (!existsSync(arquivo)) return null;
  const db = abrir(arquivo);
  try {
    const linhas = db.prepare("select event_json, event_zstd from transcript_events where created_at >= ? and session_id in (select session_id from session_windows where session_key = ?)")
      .all(desde, `agent:${entrada}:explicit:${String(conversa).toLowerCase()}`);
    let total = null;
    for (const l of linhas) {
      let ev;
      try { ev = JSON.parse(l.event_json ?? descomprimir(l.event_zstd).toString("utf8")); } catch { continue; }
      const m = ev?.message;
      if (m?.role !== "assistant" || !m.usage || typeof m.usage !== "object") continue;
      const custo = custoDaChamada(`${m.provider}/${m.model}`, m.usage);
      if (custo !== null) total = (total ?? 0) + custo;
    }
    return total;
  } finally {
    db.close();
  }
}
export async function gastoNoGateway(opcoes) {
  try {
    const sqlite = await import("node:sqlite");
    const zlib = await import("node:zlib");
    return lerGastoNoGateway({ ...opcoes, abrir: (a) => new sqlite.DatabaseSync(a, { readOnly: true }), descomprimir: zlib.zstdDecompressSync });
  } catch {
    return null;
  }
}
