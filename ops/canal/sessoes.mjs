// Looks after Telegram conversations (and WhatsApp ones, with the channel on) without waiting for the next message (fast timer step):
// clears the one idle for more than 2 h (and tells the person), compacts the one past 400 thousand tokens and restarts that of an agent that lost
// a project (what it already read is in it).
// Reads the OpenClaw SQLite read only; the gateway is what clears and compacts.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { arquivoSessoesGuarda } from "../comum/caminhos.mjs";
import { gravarAtomico, lerJson } from "../comum/util.mjs";
import { vencerDaConversa } from "../aprovacao/aprovacao.mjs";
import { agenteDaEntrada, entradasDasPessoas, pessoaDaEntrada } from "../agente/agentes.mjs";
import { JANELA_DE_COMPACTACAO } from "../agente/modelo.mjs";
import { anotarPerdas } from "../empresa/projeto-perdido.mjs";
import { deslocamento } from "../comum/fuso.mjs";
import { noIdiomaDe, tx } from "../comum/texto.mjs";

export const PARADA_MS = 2 * 3_600_000;
// The same point for every agent (modelo.mjs): above 400 thousand tokens the channel conversation is compacted.
export const LIMITE_TOKENS = JANELA_DE_COMPACTACAO;
export const AVISO = "Nossa conversa ficou parada por 2 horas, então comecei uma nova. Para começar do zero a qualquer hora, mande /new.";
export const AVISO_APROVACAO = 'O pedido que esperava o seu "sim" venceu; se ainda quiser, é só pedir de novo.';
const CHAVE_TELEGRAM = /^agent:([a-z0-9_-]+):telegram:direct:(\d+)$/;
const CHAVE_ZAP = /^agent:([a-z0-9_-]+):whatsapp:direct:(\+\d{10,15})$/;

// Pure: what to do with each conversation. Clearing wins over compacting. The guard prevents repeating the action
// while lastInteractionAt is the same (totalTokens only changes on the next model call).
// `perdas`: { <agent>: when it lost a project }. A session that started after that (a reset also starts it) goes on.
export function decidir({ sessoes, guarda, agora, perdas = {} }) {
  const saida = [];
  for (const s of sessoes) {
    const tg = CHAVE_TELEGRAM.exec(s.chave);
    const m = tg ?? CHAVE_ZAP.exec(s.chave);
    if (!m || !Number.isFinite(s.lastInteractionAt)) continue;
    const feito = guarda[s.chave] ?? {};
    const destino = tg ? { canal: "telegram", chat: m[2] } : { canal: "whatsapp", numero: m[2] };
    const base = { chave: s.chave, pessoa: m[1], ...destino, sessionId: s.sessionId, lastInteractionAt: s.lastInteractionAt };
    const perdeu = perdas[agenteDaEntrada(m[1])];
    if (perdeu && !(s.comecou > perdeu)) {
      saida.push({ ...base, acao: "recomecar", avisar: false });
      continue;
    }
    if (agora - s.lastInteractionAt > PARADA_MS) {
      if (s.temMensagemDepoisDoReset && feito.limpaEm !== s.lastInteractionAt) {
        const hora = new Date(agora + deslocamento(agora)).getUTCHours();
        saida.push({ ...base, acao: "limpar", avisar: hora >= 8 && hora < 22 });
      }
      continue;
    }
    if (s.totalTokens > LIMITE_TOKENS && feito.compactadaEm !== s.lastInteractionAt) saida.push({ ...base, acao: "compactar", avisar: false });
  }
  return saida;
}

// A person's conversations in the `canais` (default: Telegram only). `temMensagemDepoisDoReset`: there is a user message after the last
// reset event of the current session (an empty session after reset or /new has nothing to clear).
// The transcript only grows (OpenClaw reuses the session id on each reset), so it is only read
// for the conversation that is a candidate to clear: idle for more than 2 h and not yet cleared at that lastInteractionAt.
export function lerSessoes(arquivoSqlite, { abrir, descomprimir, guarda = {}, agora = Date.now(), canais = ["telegram"] }) {
  const db = abrir(arquivoSqlite);
  try {
    const filtro = canais.filter((c) => c === "telegram" || c === "whatsapp").map((c) => `session_key like 'agent:%:${c}:direct:%'`).join(" or ") || "0";
    const nos = db.prepare(`select session_key, current_session_id, entry_json, last_interaction_at from session_nodes where ${filtro}`).all();
    const eventos = db.prepare("select event_json, event_zstd from transcript_events where session_id = ? order by seq");
    const saida = [];
    for (const n of nos) {
      let entry = {};
      try { entry = JSON.parse(n.entry_json) ?? {}; } catch {}
      const sessionId = String(entry.sessionId ?? n.current_session_id ?? "");
      const ultima = Number(entry.lastInteractionAt ?? n.last_interaction_at);
      const candidata = agora - ultima > PARADA_MS && guarda[n.session_key]?.limpaEm !== ultima;
      let depois = false;
      for (const l of candidata ? eventos.all(sessionId) : []) {
        let e;
        try { e = JSON.parse(l.event_json ?? descomprimir(l.event_zstd).toString("utf8")); } catch { continue; }
        if (e?.type === "reset") depois = false;
        else if (e?.type === "message" && e.message?.role === "user") depois = true;
      }
      saida.push({ chave: n.session_key, sessionId, lastInteractionAt: ultima, totalTokens: Number(entry.totalTokens ?? 0), temMensagemDepoisDoReset: depois, ...(Number.isFinite(entry.sessionStartedAt) && { comecou: entry.sessionStartedAt }) });
    }
    return saida;
  } finally {
    db.close();
  }
}

// Reads, decides and executes. A failure in one conversation goes to `falhas` and does not stop the others.
// `enviar` receives `{ para: "dono", texto }` (enviarTelegram shape, ops/canal/telegram.mjs) on Telegram and
// `{ canal: "whatsapp", numero, texto }` on WhatsApp: the notice goes to the conversation that was cleared. With `telegramPorPessoa`
// (telegramMultipessoa, piece 4) the Telegram one takes `{ canal: "telegram", pessoa, chat, texto }`. The conversation with an agent's bot
// always takes `{ canal: "telegram", pessoa, entrada, chat, texto }`.
// Cleanup: reset first (if it fails, nothing else), then expires the requests, notifies and writes the guard.
// `so`: only the decisions of that action (the dashboard restarts conversations the moment the owner removes a project).
export async function cuidarDasSessoes({ raiz, agora = Date.now(), pessoas, estado, abrir, descomprimir, chamar, enviar, registro, lerSessoes: ler = lerSessoes, canais = ["telegram"], telegramPorPessoa = false, so = null }) {
  const arquivo = arquivoSessoesGuarda(raiz);
  const guarda = lerJson(arquivo, {}) ?? {};
  const limpas = [], compactadas = [], falhas = [];
  const sessoes = [];
  for (const pessoa of entradasDasPessoas(pessoas, estado)) {
    const sqlite = join(estado, "agents", pessoa, "agent", "openclaw-agent.sqlite");
    if (!existsSync(sqlite)) continue;
    try { sessoes.push(...ler(sqlite, { abrir, descomprimir, guarda, agora, canais })); } catch (err) { falhas.push({ pessoa, causa: err.message }); }
  }
  let perdas = {};
  try { perdas = anotarPerdas(raiz, agora); } catch (err) { falhas.push({ causa: `projetos dos agentes: ${err.message}` }); }
  // d.pessoa is the gateway entry (the calls' agentId); approval and notice are the person's.
  for (const d of decidir({ sessoes: sessoes.filter((s) => pessoas.includes(pessoaDaEntrada(s.chave.split(":")[1]))), guarda, agora, perdas }).filter((x) => canais.includes(x.canal) && (!so || x.acao === so))) {
    try {
      if (d.acao === "compactar") {
        await chamar("sessions.compact", { key: d.chave, agentId: d.pessoa });
        compactadas.push(d.chave);
        guarda[d.chave] = { ...guarda[d.chave], compactadaEm: d.lastInteractionAt };
      } else {
        // The gateway only accepts reason "new" or "reset" (SessionsResetParamsSchema, OpenClaw 2026.9.9).
        await chamar("sessions.reset", { key: d.chave, agentId: d.pessoa, reason: "reset", expectedSessionId: d.sessionId });
        limpas.push(d.chave);
        // Reset done: from here on any failure still writes the guard, so as not to clear twice.
        guarda[d.chave] = { ...guarda[d.chave], limpaEm: d.lastInteractionAt };
        const vencidos = registro ? await vencerDaConversa(registro, d.pessoa, d.chave, agora).catch(() => 0) : 0;
        if (d.avisar) {
          // Conversation with an agent's bot (person--agent entry): the notice takes the entry and goes out through the same bot, with or without
          // telegramPorPessoa. It never goes to the owner's private chat through the Revy bot.
          const telegram = d.pessoa.includes("--") ? { canal: "telegram", pessoa: pessoaDaEntrada(d.pessoa), entrada: d.pessoa, chat: d.chat }
            : telegramPorPessoa ? { canal: "telegram", pessoa: pessoaDaEntrada(d.pessoa), chat: d.chat } : { para: "dono" };
          // On WhatsApp, the conversation with an agent's number takes the entry: the notice goes out through its account.
          const zap = { canal: "whatsapp", numero: d.numero, ...(d.pessoa.includes("--") ? { pessoa: pessoaDaEntrada(d.pessoa), entrada: d.pessoa } : {}) };
          await enviar({ ...(d.canal === "whatsapp" ? zap : telegram), texto: noIdiomaDe(d.pessoa, () => (vencidos ? `${tx(AVISO)}\n${tx(AVISO_APROVACAO)}` : tx(AVISO))) }).catch((err) => { falhas.push({ chave: d.chave, causa: `aviso: ${err.message}` }); });
        }
      }
    } catch (err) {
      falhas.push({ chave: d.chave, causa: err.message });
    }
  }
  if (limpas.length || compactadas.length) gravarAtomico(arquivo, JSON.stringify(guarda, null, 2) + "\n");
  return { limpas, compactadas, falhas };
}
