// The row per reply (turnos.mjs) of what runs on the gateway (OpenClaw). The plugin (ops/agente/plugin/index.js) calls from here on each
// hook; none of this is awaited by it, and no text is kept: from the request only the mark of who asked, and from the provider
// error only the reason word.
//
// What OpenClaw 2026.9.6 gives (checked in its package):
// - `llm_input`, `agent_end` and `llm_output` come once per attempt, in this order; the retry of the same reply (another
//   model, empty reply) has the same runId. So the row waits a little before being written: one reply, one row.
// - `agent_end` with success false and without `error` is a cut turn: by the person or by time. The dashboard Stop arrives as a
//   `lifecycle` event with status "cancelled"; Telegram's and WhatsApp's "/stop" says nothing, and what gives it away is the message that
//   just arrived in the same conversation. Without either, it was the deadline.
import { custoDaChamada, estadoDoOpenClaw } from "../operacao/consumo.mjs";
import { agenteDaEntrada, ehRevyChamada, idDaEntrada, pessoaDaEntrada } from "../agente/agentes.mjs";
import { chaveDaSessao, sessaoDelegada } from "../agente/delegacao.mjs";
import { lerPassos, ultimaResposta } from "../agente/passos.mjs";
import { lerPessoas } from "../pessoas/pessoa.mjs";
import { FRASES, criarColetor, motivoDaFalha, registrarTurno, tokensDoUso, turnosDe } from "./turnos.mjs";

export const ESPERA_DA_RESPOSTA_MS = 3_000;
// OpenClaw waits up to 15 s between the failure and the next attempt.
export const ESPERA_DA_FALHA_MS = 20_000;
const MENSAGEM_QUE_PAROU_MS = 10_000;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const DO_PAINEL = new RegExp(`^agent:[^:]+:explicit:(${UUID})$`, "i");
const conversaDaChave = (chave) => DO_PAINEL.exec(String(chave ?? ""))?.[1]?.toLowerCase() ?? null;
const DO_MENSAGEIRO = /^agent:[^:]+:(telegram|whatsapp):/i;

// A request that is nobody's speech starts with a fixed notice of the dashboard or timer. The texts live in whoever sends them
// (contexto-da-conversa.mjs, agente.mjs, apresentacao.mjs, meio-do-turno.mjs, crons.mjs, rodada.mjs); the test here checks them.
const MARCAS = [
  ["avulsa", /^\[Painel: tarefa avulsa, fora de qualquer conversa\./m],
  ["sistema", /^\[Painel: (?:o dono vai continuar esta conversa numa conversa nova|você respondeu ao dono\. Agora siga o trabalho|o dono te perguntou no meio do trabalho e você não respondeu|o dono [^\n]{1,200} acabou de criar você e abriu a primeira conversa)/m],
  ["rotina", /^(?:\[[^\]\n]{0,60}\] )?\[Execução (?:agendada|disparada)/m],
];
export const marcaDoPedido = (texto) => MARCAS.find(([, re]) => re.test(String(texto ?? "")))?.[0] ?? null;

/**
 * Through where the reply was requested: { canal, conversa, rotina }. `chave`, `gatilho` and `job` come from the gateway context; `vinculo`
 * is the routine bound to the session (ops/aprovacao/rotinas.mjs), or null.
 */
export function origemDoTurno({ raiz, entrada, sessao, chave, canalDoCtx, gatilho, job, marca, vinculo }) {
  const pessoa = pessoaDaEntrada(entrada), conversa = conversaDaChave(chave);
  let cadastrada = true;
  try { cadastrada = Object.hasOwn(lerPessoas(raiz), pessoa); } catch { /* unreadable registry: follow by the key */ }
  // The nightly reflection and skill test profiles belong to nobody.
  if (!cadastrada || marca === "avulsa") return { canal: "sistema", conversa: null };
  if (marca === "sistema" || gatilho === "heartbeat") return { canal: "sistema", conversa };
  // Called by another agent or helper: the conversation is that of the person the chain started from.
  if (ehRevyChamada(entrada) || /^agent:[^:]+:subagent:/i.test(String(chave ?? "")) || sessaoDelegada(raiz, entrada, sessao)) return { canal: "agente", conversa: conversaDaChave(chaveDaSessao(raiz, entrada, sessao)) };
  if (vinculo || job || gatilho === "cron" || marca === "rotina") return { canal: "rotina", conversa, rotina: vinculo?.cron ?? null };
  const canal = conversa ? "painel" : DO_MENSAGEIRO.exec(String(chave ?? ""))?.[1]?.toLowerCase() ?? (/^(telegram|whatsapp)$/i.test(String(canalDoCtx ?? "")) ? String(canalDoCtx).toLowerCase() : "painel");
  return { canal, conversa };
}

const nomeDoModelo = (m) => (typeof m?.provider === "string" && typeof m?.model === "string" && m.provider && m.model ? `${m.provider}/${m.model}` : null);
const total = (u) => (u ? u.entrada + u.saida + u.cacheLido + u.cacheEscrito : 0);
const juntar = (a, b) => (!a ? b : !b ? a : Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + b[k]])));

// Tokens and cost of model replies since `desde`, summed as in the Usage tab (ops/operacao/consumo.mjs).
function gastoDasMensagens(mensagens, desde, modelo) {
  let tokens = null, custo = null;
  for (const m of Array.isArray(mensagens) ? mensagens : []) {
    if (m?.role !== "assistant" || !Number.isFinite(m.timestamp) || m.timestamp < desde || !m.usage) continue;
    tokens = juntar(tokens, tokensDoUso(m.usage));
    const c = custoDaChamada(nomeDoModelo(m) ?? modelo, m.usage);
    if (c !== null) custo = (custo ?? 0) + c;
  }
  return { tokens, custo };
}

const FORA_DO_AR = /gateway (?:not reachable|is still starting|starting)|gateway não respondeu|ECONNREFUSED/i;
/**
 * The question the gateway did not get to open (down, restarting): the plugin saw nothing, and whoever asked records the failure.
 * `pos`: the size of the step file before the question; if the plugin wrote after it, the row is the plugin's and nothing is
 * written here. A routine that did not run opens no conversation. `espera`: slack for it to finish writing. `erro` only picks the reason; `frase` is what the person saw.
 */
export async function registrarSemGateway({ raiz, estado = estadoDoOpenClaw(), pessoa, agente, sessao, desde, pos = 0, pedido = "", rotina = null, modelo = null, erro, frase = null, espera = 0, agora = Date.now() }) {
  try {
    if (!turnosDe(raiz)) return false;
    if (espera) await new Promise((r) => { setTimeout(r, espera).unref?.(); });
    if (lerPassos(estado, sessao, pos ?? 0).eventos.some((e) => ["inicio", "fim", "resumo"].includes(e.tipo))) return false;
    const entrada = idDaEntrada(pessoa, agente), motivo = FORA_DO_AR.test(String(erro ?? "")) ? "conexao" : motivoDaFalha(erro);
    const origem = rotina ? { canal: "rotina", conversa: null, rotina } : origemDoTurno({ raiz, entrada, sessao, chave: `agent:${entrada}:explicit:${sessao}`, marca: marcaDoPedido(pedido) });
    return await registrarTurno(raiz, { quando: desde, pessoa, agente: agenteDaEntrada(entrada), ...origem, motor: "openclaw", modelo, sessao, duracaoMs: Math.max(0, agora - desde), resultado: "falhou", motivo, erro: frase ?? FRASES[motivo] });
  } catch { return false; }
}

/**
 * `vinculoDaSessao(sessao)`: the routine the timer bound to the session, from the database. `registrar` and `esperar` are swapped in tests.
 */
export function criarTurnosDoGateway({ raiz, registrar = (t) => registrarTurno(raiz, t), vinculoDaSessao = async () => null, agora = Date.now, esperar = (fn, ms) => { const r = setTimeout(fn, ms); r.unref?.(); return () => clearTimeout(r); } }) {
  const vivos = new Map(); // session -> reply in progress
  const seguros = new Map(); // run -> finished reply, waiting to see whether the same run retries
  const chegadas = new Map(); // conversation key -> time of the person's last message
  const sozinho = (fn) => (...a) => { try { return fn(...a); } catch { return undefined; } }; // observing never takes down the turn

  function novo(sessao, ctx, { quando, prompt, modelo = null }) {
    const entrada = String(ctx.agentId ?? "");
    const marca = marcaDoPedido(prompt);
    // The routine is looked up now: the timer releases the link when it ends. Whoever writes waits for this; the turn does not.
    const vinculo = marca && marca !== "rotina" ? Promise.resolve(null) : Promise.resolve().then(() => vinculoDaSessao(sessao)).catch(() => null);
    return {
      quando, sessao, entrada, run: ctx.runId ?? null, modelo, coletor: criarColetor({ inicio: quando }), vinculo, ok: true, fim: null,
      ctx: { chave: ctx.sessionKey, canalDoCtx: ctx.messageProvider ?? ctx.channel, gatilho: ctx.trigger, job: ctx.jobId, marca },
      daTentativa: null, custoDaTentativa: null, dasMensagens: { tokens: null, custo: null },
    };
  }
  const doRun = (run) => (run ? seguros.get(run)?.turno ?? [...vivos.values()].find((t) => t.run === run) ?? null : null);

  async function gravar(t) {
    const { tokens, custo } = total(t.dasMensagens.tokens) >= total(t.daTentativa) ? t.dasMensagens : { tokens: t.daTentativa, custo: t.custoDaTentativa };
    const { canal, conversa, rotina = null } = origemDoTurno({ raiz, entrada: t.entrada, sessao: t.sessao, ...t.ctx, vinculo: await t.vinculo });
    // In a routine there is nobody to stop it: what cuts is the timer deadline.
    const semGente = t.parado && canal === "rotina", resultado = t.ok ? "ok" : t.parado && !semGente ? "parado" : "falhou";
    const motivo = resultado !== "falhou" ? null : semGente ? "tempo" : t.motivo ?? "outro";
    const duracaoMs = Math.max(0, t.fim - t.quando);
    return registrar({
      quando: t.quando, pessoa: pessoaDaEntrada(t.entrada), agente: agenteDaEntrada(t.entrada), canal, motor: "openclaw", modelo: t.modelo, sessao: t.sessao, conversa, rotina, duracaoMs,
      // A model that does not stream text: it appears whole at the end.
      primeiraMs: t.coletor.primeira() ?? (resultado === "ok" ? duracaoMs : null), ...(tokens ?? t.coletor.tokens() ?? {}), custo, ferramentas: t.coletor.ferramentas(), resultado, motivo, erro: motivo && (t.frase ?? FRASES[motivo]),
    });
  }
  const guardar = (t) => { Promise.resolve().then(() => gravar(t)).catch(() => {}); };

  // Why it did not work, from what the gateway said: the word stays, the text does not.
  function lerFalha(t, ev) {
    const ultima = ultimaResposta(ev.messages);
    const desta = ultima && !(ultima.timestamp < t.quando) ? ultima : null;
    t.ok = ev.success !== false && desta?.stopReason !== "error" && desta?.stopReason !== "aborted";
    if (t.ok) { t.motivo = null; return; }
    const texto = ev.error || (desta?.stopReason === "error" ? desta.errorMessage || "LLM request failed" : "");
    if (texto) { t.motivo = motivoDaFalha(texto); return; }
    const chegou = chegadas.get(t.ctx.chave) ?? 0;
    if (!t.motivo && chegou > t.quando && agora() - chegou < MENSAGEM_QUE_PAROU_MS) t.parado = true;
    t.motivo ??= "tempo";
  }

  return {
    // Start of the reply (llm_input). `quando` is the time of the steps' `inicio` line: the screen finds the steps by it.
    abrir: sozinho((sessao, ctx, ev, quando = agora()) => {
      const modelo = nomeDoModelo(ev), seguro = ctx.runId ? seguros.get(ctx.runId) : null;
      if (seguro) {
        seguro.soltar(); seguros.delete(ctx.runId);
        Object.assign(seguro.turno, { modelo: modelo ?? seguro.turno.modelo, motivo: null, fim: null });
        vivos.set(sessao, seguro.turno);
        return;
      }
      vivos.set(sessao, novo(sessao, ctx, { quando, prompt: ev?.prompt, modelo }));
    }),
    passo: sozinho((sessao, evento, t = agora()) => { vivos.get(sessao)?.coletor.evento(evento, t); }),
    barrou: sozinho((sessao, id) => { vivos.get(sessao)?.coletor.barrou(id); }),
    // llm_output: the `usage` of the whole attempt and the model that actually answered.
    saida: sozinho((sessao, ev) => {
      const t = vivos.get(sessao);
      if (!t) return;
      t.modelo = nomeDoModelo(ev) ?? t.modelo;
      const uso = tokensDoUso(ev?.usage) ? ev.usage : ev?.lastAssistant?.usage, tokens = tokensDoUso(uso);
      if (!tokens) return;
      t.daTentativa = juntar(t.daTentativa, tokens);
      const c = custoDaChamada(t.modelo, uso);
      if (c !== null) t.custoDaTentativa = (t.custoDaTentativa ?? 0) + c;
    }),
    // agent_end: reads what it needs from the messages and does not keep them. Without a start (the request fell before reaching the model), opens here.
    acabou: sozinho((sessao, ctx, ev) => {
      let t = vivos.get(sessao);
      if (!t) {
        if (ctx.runId && seguros.has(ctx.runId)) return;
        t = novo(sessao, ctx, { quando: agora() - (Number.isFinite(ev.durationMs) && ev.durationMs > 0 ? Math.round(ev.durationMs) : 0) });
        vivos.set(sessao, t);
      }
      lerFalha(t, ev);
      t.modelo ??= nomeDoModelo(ultimaResposta(ev.messages));
      t.dasMensagens = gastoDasMensagens(ev.messages, t.quando, t.modelo);
    }),
    // The `fim` row was written: the reply is done, unless the same run retries.
    fechar: sozinho((sessao, fim = agora()) => {
      const t = vivos.get(sessao);
      if (!t) return;
      vivos.delete(sessao);
      t.fim = fim;
      if (!t.run) return guardar(t);
      const soltar = esperar(() => { seguros.delete(t.run); guardar(t); }, t.ok ? ESPERA_DA_RESPOSTA_MS : ESPERA_DA_FALHA_MS);
      seguros.set(t.run, { turno: t, soltar });
    }),
    // The run's `lifecycle` event: who cut it (the person, time, the gateway restarting) and the error OpenClaw showed.
    ciclo: sozinho((ev) => {
      const d = ev?.data, t = ev?.stream === "lifecycle" ? doRun(ev.runId) : null;
      if (!t || !d) return;
      if (d.stopReason === "restart") t.motivo = "outro";
      else if (d.stopReason === "timeout" || d.timeoutPhase) t.motivo = "tempo";
      else if (d.status === "cancelled") t.parado = true;
      else if (d.phase === "error" && typeof d.error === "string" && !t.motivo) t.motivo = motivoDaFalha(d.error);
    }),
    // The person's message on Telegram or WhatsApp: only the time, to know whether it was it that cut the turn in progress.
    chegou: sozinho((chave) => {
      if (typeof chave !== "string" || !chave) return;
      chegadas.delete(chave); chegadas.set(chave, agora());
      if (chegadas.size > 200) chegadas.delete(chegadas.keys().next().value);
    }),
    // The day's spend ran out: the person receives the fixed sentence and the model is not even called (before_agent_reply).
    teto: sozinho((sessao, ctx, ev, frase) => {
      const quando = agora(), t = novo(sessao, ctx, { quando, prompt: ev?.cleanedBody });
      guardar(Object.assign(t, { fim: quando, ok: false, motivo: "teto", frase }));
    }),
  };
}
