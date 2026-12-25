// Translates Claude Code's `--output-format stream-json` into the dashboard step events (ops/agente/passos.mjs).
// Stream events: system/init, assistant (text, thinking, tool_use blocks), user (tool_result blocks) and result.
// The dashboard shows each tool's argument (`detalhe`) and output; secret masking and cutting
// live in registrarPasso (ops/agente/passos.mjs, ops/comum/mascara.mjs), not here.
// The label is the chat card sentence (site/publico/cartao.mjs), without the argument: that one goes in `detalhe`.
import { alvoDaAcao } from "../aprovacao/destinos-do-cartao.mjs";
import { anoteiDaSaida, MAX_TEXTO, rotuloDaTool, trilhaDaSaida, usoDe } from "../agente/passos.mjs";
import { nomeDoModelo } from "../agente/ajudantes.mjs";
import { semNotaDaResposta } from "../agente/fala-de-agente.mjs";
import { DO_WHATSAPP } from "../conexoes/whatsapp-pessoal/comum.mjs";
import { janelaAteCompactar } from "../agente/modelo.mjs";
import { BUSCAR, USAR } from "../conexoes/composio-busca.mjs";
import { fuso as fusoDaCasa } from "../comum/fuso.mjs";

const ROTULOS = [
  [/^(Read|NotebookRead|ReadMcpResourceTool)$/, "Lendo arquivos"],
  [/^Skill$/, "Seguindo um procedimento"],
  [/^(BashOutput|TaskOutput)$/, "Lendo a saída de um comando"],
  [/^Monitor$/, "Acompanhando um comando"],
  [/^(KillShell|KillBash|TaskStop)$/, "Parando um comando"],
  [/^Task(Create|Update|List|Get)$/, "Organizando as tarefas"],
  [/^(Enter|Exit)PlanMode$/, "Montando o plano"],
  [/^AskUserQuestion$/, "Perguntando a você"],
  [/^ListMcpResourcesTool$/, "Procurando a ferramenta"],
  [/^(Edit|Write|MultiEdit|NotebookEdit)$/, "Editando arquivos"],
  [/^(Glob|Grep|LS)$/, "Procurando nos arquivos"],
  [/^ToolSearch$/, "Procurando a ferramenta"],
  [new RegExp(`^mcp__composio__${BUSCAR}$`), "Procurando a ferramenta"],
  [/^Bash/, "Rodando um comando"],
  [/^(WebFetch)$/, "Lendo uma página"],
  [/^(WebSearch)$/, "Pesquisando na web"],
  [/^(Task|Agent)$/, "Delegando uma parte"],
  [/^Todo/, "Organizando as tarefas"],
];
// The sentences above, without repeats (ops/observabilidade/turnos.mjs, like ROTULOS_DAS_TOOLS in ops/agente/passos.mjs).
export const ROTULOS_DO_CLAUDE = [...new Set(ROTULOS.map(([, rotulo]) => rotulo))];
// MCP tools (mcp__<server>__<tool>) use the agent table: mcp__brain__ler becomes brain__ler, mcp__github__x becomes github__x.
export const rotuloDoClaude = (nome) => {
  const n = String(nome ?? "");
  return ROTULOS.find(([re]) => re.test(n))?.[1] ?? (n.startsWith("mcp__") ? rotuloDaTool(n.slice(5)) : "Trabalhando");
};
// Composio search mode (ops/conexoes/composio-busca.mjs): the `usar_ferramenta` step shows the real tool and
// its arguments, as if the tool had been called directly.
export const passoDeVerdade = (nome, input) => {
  const f = input?.ferramenta;
  return nome === `mcp__composio__${USAR}` && typeof f === "string" && /^[A-Za-z][A-Za-z0-9_]*$/.test(f)
    ? { nome: `mcp__composio__${f}`, input: input.argumentos }
    : { nome, input };
};
// perguntar_ao_agente (equipe MCP, ops/claude-code/equipe-mcp.mjs): the step says whom, as in the gateway ("Perguntei ao Finanças"),
// and the detail is the request. The name comes from what the model wrote: only the screen uses it, cut.
const EH_PERGUNTAR = /^mcp__equipe__perguntar_ao_agente$/;
const aQuem = (input) => texto(input?.agente).replace(/\s+/g, " ").trim().slice(0, 40);
const MAX_PENSAMENTO = 8000;
export const INTERVALO_PARCIAL = 150; // ms between two `parcial`; the dashboard reads every 250 ms (conversa.js, LEITURA_AO_VIVO_MS)
const MAX_SAIDA = 64 * 1024; // only limits memory; the real cut is registrarPasso's
const MAX_DETALHE = 4096;
const texto = (v) => (typeof v === "string" ? v : "");
const primeiraString = (input) => Object.values(input ?? {}).find((v) => typeof v === "string" && v.trim()) ?? "";
const noCwd = (caminho, cwd) => {
  const c = texto(caminho).replace(/\\/g, "/");
  const base = texto(cwd).replace(/\\/g, "/").replace(/\/+$/, "");
  if (!c || !base) return c;
  const igual = (a, b) => (/^[a-z]:/i.test(base) ? a.toLowerCase() === b.toLowerCase() : a === b);
  return c.length > base.length && c[base.length] === "/" && igual(c.slice(0, base.length), base) ? c.slice(base.length + 1) : c;
};
// Main argument of each tool; "" when there is none (the label falls back to the generic one).
// `modeloDoAjudante`: the provider's, which beats the `model` asked by the agent (CLAUDE_CODE_SUBAGENT_MODEL_FORCE).
function detalheDe(nome, input, cwd, modeloDoAjudante) {
  const i = input && typeof input === "object" ? input : {};
  const n = String(nome ?? "");
  let d;
  if (/^Bash/.test(n)) d = texto(i.command);
  else if (/^(Read|NotebookRead|Edit|Write|MultiEdit|NotebookEdit)$/.test(n)) d = noCwd(i.file_path ?? i.notebook_path, cwd);
  else if (/^(Grep|Glob)$/.test(n)) d = texto(i.pattern) && (i.path ? `${i.pattern} (${noCwd(i.path, cwd)})` : i.pattern);
  else if (n === "WebFetch") d = texto(i.url);
  else if (n === "WebSearch") d = texto(i.query);
  // The model goes first: the card line cuts off the end.
  else if (/^(Task|Agent)$/.test(n)) d = [nomeDoModelo(modeloDoAjudante || texto(i.model)), texto(i.description)].filter(Boolean).join(": ");
  else d = alvoDaAcao(n.replace(/^mcp__/, ""), i) || primeiraString(i);
  return String(d ?? "").slice(0, MAX_DETALHE);
}
const saidaDe = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.filter((x) => x?.type === "text" && typeof x.text === "string").map((x) => x.text).join("\n") : "").slice(-MAX_SAIDA);

// Subscription limit (Claude account, not API): the CLI sends `rate_limit_event` with status "rejected" and closes with
// `result` is_error and api_error "usage_limit_reached" (seen on the VPS on 03/12/2026: "You've hit your weekly limit · resets ...").
// The same event, with `unifiedWindows`, carries the current usage of the 5-hour and 7-day windows of each account.
const TIPOS_DE_LIMITE = { five_hour: "de 5 horas", seven_day: "semanal", seven_day_opus: "semanal do Opus", seven_day_sonnet: "semanal do Sonnet" };
const JANELAS = [["five_hour", "cincoHoras"], ["seven_day", "seteDias"]];
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
// Usage between 0 and 1 and reset in seconds: outside that, the window does not even get in.
const janelaValida = (w) => {
  const uso = w?.utilization, renovaEm = w?.resetsAt;
  return Number.isFinite(uso) && uso >= 0 && uso <= 1 && Number.isFinite(renovaEm) ? { uso, renovaEm: renovaEm * 1000 } : null;
};
export function fraseDoLimite({ tipo, voltaEm, conta } = {}, { fuso = fusoDaCasa() } = {}) {
  let volta = "";
  if (Number.isFinite(voltaEm)) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: fuso, day: "numeric", month: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(voltaEm)).map((x) => [x.type, x.value]));
    volta = ` Volta em ${Number(p.day)} ${MESES[Number(p.month) - 1]}, ${Number(p.hour)}h${p.minute === "00" ? "" : p.minute}.`;
  }
  const onde = conta ? `da conta ${conta}` : "da assinatura";
  const depois = conta ? "Até lá, troque a conta ou o modelo da conversa." : "Até lá, troque o modelo da conversa.";
  return `O Claude bateu o limite ${TIPOS_DE_LIMITE[tipo] ?? "de uso"} ${onde}.${volta} ${depois}`;
}

// Tokens the call sent to the model (its context): input + cache read + cache written; 0 without any number.
const naoNegativo = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
export const contextoDoUso = (u) => [u?.input_tokens, u?.cache_read_input_tokens, u?.cache_creation_input_tokens].reduce((s, v) => s + (naoNegativo(v) ?? 0), 0);

// Context of the last main conversation call in the Claude Code transcript (<config>/projects/<folder>/<session>.jsonl).
// Claude Code with a provider (DeepSeek via OpenCode Go) sends `usage` zeroed in the stream's `assistant` events (probes of
// 13 Dec on the VPS): the right number only stays in the transcript, written with the final usage of each call. Subagent (isSidechain)
// and calls without a number (Claude Code's synthetic one) do not count. `texto`: the whole file or its end (a cut line is skipped).
export function usoDoTranscript(texto) {
  const linhas = String(texto ?? "").split("\n");
  for (let i = linhas.length - 1; i >= 0; i--) {
    if (!linhas[i].includes('"assistant"')) continue;
    let e;
    try { e = JSON.parse(linhas[i]); } catch { continue; }
    if (e?.type !== "assistant" || e.isSidechain === true || e.parent_tool_use_id) continue;
    const u = e.message?.usage;
    if (u && typeof u === "object" && contextoDoUso(u) > 0) return u;
  }
  return null;
}

// { contexto, cache } of a `usage`: null where there is no number.
export function contextoECache(u) {
  const contexto = contextoDoUso(u) || null;
  const lido = naoNegativo(u?.cache_read_input_tokens);
  return { contexto, cache: contexto && lido !== null ? Math.min(1, lido / contexto) : null };
}

const CAMPOS_DO_GASTO = Object.freeze({ entrada: "inputTokens", cacheLido: "cacheReadInputTokens", cacheEscrito: "cacheCreationInputTokens", saida: "outputTokens" });
// { entrada, cacheLido, cacheEscrito, saida } summed across all models; null if no model brings one of these numbers.
// `before`: the `modelUsage` the session had when the process started. With --resume claude goes on adding from it, so without the discount each
// reply of a conversation carried the tokens of all earlier ones (25 Dec 2026). A total below it means claude did not bring it back: nothing to discount.
function gastoDe(modelUsage, before = null) {
  const total = somaDosModelos(modelUsage), antes = total && before ? somaDosModelos(before) : null;
  if (!antes || Object.keys(total).some((k) => total[k] < antes[k])) return total;
  return Object.fromEntries(Object.keys(total).map((k) => [k, total[k] - antes[k]]));
}
function somaDosModelos(modelUsage) {
  const modelos = Object.values(modelUsage && typeof modelUsage === "object" ? modelUsage : {}).filter((m) => m && typeof m === "object");
  const valido = (v) => Number.isFinite(v) && v >= 0;
  if (!modelos.some((m) => Object.values(CAMPOS_DO_GASTO).some((c) => valido(m[c])))) return null;
  return Object.fromEntries(Object.entries(CAMPOS_DO_GASTO).map(([nome, c]) => [nome, modelos.reduce((s, m) => s + (valido(m[c]) ? m[c] : 0), 0)]));
}

// Turn summary for the Trace: `result` duration, calls, tools and errors, and the tokens. The `result`'s `usage` sums the
// turn's calls; if zeroed (DeepSeek), those of `modelUsage` apply, which is only of this turn outside the pipeline (`gasto` null in it).
// Cost does not go: on a subscription `total_cost_usd` is list price, and the dashboard does not show Claude Code cost.
function resumoDe(result, { chamadas, ferramentas, erros, gasto }) {
  let uso = usoDe(result.usage);
  if (!Object.keys(uso).length && gasto) uso = usoDe({ input: gasto.entrada, output: gasto.saida, cacheRead: gasto.cacheLido, cacheWrite: gasto.cacheEscrito });
  const ms = Number.isFinite(result.duration_ms) && result.duration_ms >= 0 ? Math.round(result.duration_ms) : null;
  return { tipo: "resumo", ...(ms !== null && { ms }), chamadas, ferramentas, erros, ...uso };
}

// `turnos` (pipeline only): each `result` becomes an event { tipo: "turno", texto }, with that turn's last message ("" if it failed or
// was interrupted). That is how the caller knows a message written at the end of a turn was only read in the next one.
// `trace`: also sends the dashboard Trace events (`modelo` per call and `resumo` at `result`); whoever only reads the result
// (the limits reading) does not need them.
// `parciais` (dashboard chat only, with --include-partial-messages): the main conversation's `text_delta` become
// { tipo: "parcial", texto } with the call's whole accumulated text (the receiver replaces, does not add), up to MAX_TEXTO. The complete
// `text` block sends a last partial with it and resets; from then on the usual `texto`/result applies.
export function criarFluxo({ agora = Date.now, cwd = "", turnos = false, modeloDoAjudante = null, trace = false, parciais = false, before = null } = {}) {
  const abertos = new Map(); // id -> { rotulo, desde }
  let final = null, sessao = null, ultimoTexto = "", pendentes = [], limite = null, janelas = null, usoDaChamada = null;
  let parcial = "", parcialEm = -Infinity;
  // `result`'s `usage` sums all calls of the turn (44 calls became 2.8 million); the context is the last one's.
  // `chamadas`: those of the main conversation (one event per block; the message id joins the blocks of the same call).
  const chamadas = new Set();
  const textos = []; // each `text` block of the turn, in order
  // The last message of each turn that ended without error, in order. With open input, a message that arrives as the turn closes
  // opens another turn in the same process: the first one's reply cannot vanish behind the second's.
  const falas = [];
  let falaDoTurno = null;
  // Dashboard Trace: each main conversation call becomes a `modelo` event (message id -> { id, desde }). The call
  // starts when the last tool result before it comes back (or at process init) and ends at its last block: it is the
  // time seen in the stream, which includes network waiting. `ferramentas`/`erros` count the main conversation's tools.
  const modelos = new Map();
  let marco = agora(), ferramentas = 0, erros = 0;
  function linha(bruta) {
    const s = String(bruta ?? "").trim();
    if (!s) return [];
    let e;
    try { e = JSON.parse(s); } catch { return []; }
    if (!e || typeof e !== "object") return [];
    if (typeof e.session_id === "string") sessao = e.session_id;
    const saida = [];
    const blocos = Array.isArray(e.message?.content) ? e.message.content : [];
    if (e.type === "system" && e.subtype === "init") marco = agora();
    if (e.type === "stream_event") {
      const d = e.event?.delta;
      if (parciais && !e.parent_tool_use_id && e.event?.type === "content_block_delta" && d?.type === "text_delta" && typeof d.text === "string" && parcial.length < MAX_TEXTO) {
        parcial = (parcial + d.text).slice(0, MAX_TEXTO);
        const t = agora();
        if (t - parcialEm >= INTERVALO_PARCIAL) { parcialEm = t; saida.push({ tipo: "parcial", texto: parcial }); }
      }
    } else if (e.type === "assistant") {
      // A subagent (Task) has its own context: only the main conversation counts.
      // Zeroed usage (a provider that only sends it at the end of the stream, like DeepSeek) is not the context: the last one with a number stays.
      if (!e.parent_tool_use_id) {
        chamadas.add(typeof e.message?.id === "string" ? e.message.id : chamadas.size);
        if (e.message?.usage && typeof e.message.usage === "object" && contextoDoUso(e.message.usage) > 0) usoDaChamada = e.message.usage;
        const chave = typeof e.message?.id === "string" ? e.message.id : `sem-id-${modelos.size}`;
        if (!modelos.has(chave)) modelos.set(chave, { id: `modelo-${modelos.size + 1}`, desde: marco });
      }
      for (const b of blocos) {
        // The subagent's text and thinking are for the main agent (a whole report, sometimes): its commands
        // show as steps, its speech does not.
        if (e.parent_tool_use_id && b?.type !== "tool_use") continue;
        if (b?.type === "thinking" && typeof b.thinking === "string" && b.thinking.trim()) saida.push({ tipo: "pensamento", texto: b.thinking.trim().slice(0, MAX_PENSAMENTO) });
        else if (b?.type === "text" && typeof b.text === "string") {
          ultimoTexto = b.text; textos.push(b.text); if (b.text.trim()) { pendentes.push(b.text); falaDoTurno = b.text; }
          if (parcial) saida.push({ tipo: "parcial", texto: b.text.slice(0, MAX_TEXTO) });
        }
        else if (b?.type === "tool_use" && typeof b.id === "string") {
          // Text of the same turn before a tool is not the final reply: it goes out as "text between steps".
          for (const t of pendentes.splice(0)) saida.push({ tipo: "texto", texto: t });
          const real = passoDeVerdade(b.name, b.input);
          const rotulo = EH_PERGUNTAR.test(String(real.nome ?? "")) && aQuem(real.input) ? `Perguntei ao ${aQuem(real.input)}` : rotuloDoClaude(real.nome);
          // Without its own sentence, the tool name goes before the detail (as in the agent, ops/agente/passos.mjs).
          const tool = String(real.nome ?? "").replace(/[^\w.:-]/g, "").slice(0, 60);
          // Personal WhatsApp: neither the request nor the conversation read goes into the steps.
          const arg = DO_WHATSAPP.test(String(real.nome ?? "")) ? "" : EH_PERGUNTAR.test(String(real.nome ?? "")) ? texto(real.input?.pedido).slice(0, MAX_DETALHE) : detalheDe(real.nome, real.input, cwd, modeloDoAjudante);
          const detalhe = rotulo === "Trabalhando" ? [tool, arg].filter(Boolean).join(" · ") : arg;
          abertos.set(b.id, { rotulo, desde: agora(), nome: String(real.nome ?? ""), detalhe });
          saida.push({ tipo: "passo", fase: "inicio", id: b.id, tool, rotulo, detalhe });
        }
      }
      if (!e.parent_tool_use_id) { parcial = ""; parcialEm = -Infinity; }
      // The call goes after its blocks: the event repeats on each block and the dashboard keeps the last one (same id).
      if (trace && !e.parent_tool_use_id) {
        const m = modelos.get(typeof e.message?.id === "string" ? e.message.id : `sem-id-${modelos.size - 1}`);
        // Without `saida`: the `output_tokens` of `assistant` events is that of the start of the call (1 to 25 in the probes of
        // teste/fluxo-entrada.jsonl, against hundreds in `result`), not the final one. The turn's output comes from `resumo`.
        if (m) { const { saida: _parcial, ...uso } = usoDe(e.message?.usage); saida.push({ tipo: "modelo", fase: "fim", id: m.id, desde: m.desde, ms: Math.max(0, agora() - m.desde), ...uso }); }
      }
    } else if (e.type === "user") {
      for (const b of blocos) {
        if (b?.type !== "tool_result") continue;
        const a = abertos.get(b.tool_use_id);
        if (!a) continue;
        abertos.delete(b.tool_use_id);
        const conteudo = DO_WHATSAPP.test(a.nome) ? "" : EH_PERGUNTAR.test(a.nome) ? semNotaDaResposta(saidaDe(b.content)) : saidaDe(b.content);
        const anotei = b.is_error !== true ? anoteiDaSaida(a.nome, conteudo) : null;
        const fim = agora();
        if (!e.parent_tool_use_id) { ferramentas++; if (b.is_error === true) erros++; marco = fim; }
        // The called agent asked others: the path goes in the detail, after the request (as in ops/agente/passos.mjs).
        const trilha = EH_PERGUNTAR.test(a.nome) && b.is_error !== true ? trilhaDaSaida(conteudo) : "";
        saida.push({ tipo: "passo", fase: "fim", id: b.tool_use_id, tool: "", rotulo: a.rotulo, ...(trilha ? { detalhe: [a.detalhe, trilha].filter(Boolean).join(" · ") } : {}), desde: a.desde, ms: Math.max(0, fim - a.desde), ok: b.is_error !== true, saida: conteudo, ...(anotei ? { anotei } : {}) });
      }
    } else if (e.type === "rate_limit_event") {
      const i = e.rate_limit_info;
      if (i?.unifiedWindows) {
        janelas ??= {};
        for (const [de, para] of JANELAS) {
          const j = janelaValida(i.unifiedWindows[de]);
          if (j) janelas[para] = j;
        }
      }
      if (i?.status === "rejected") limite = { tipo: typeof i.rateLimitType === "string" ? i.rateLimitType : null, voltaEm: Number.isFinite(i.resetsAt) ? i.resetsAt * 1000 : null };
    } else if (e.type === "result") {
      final = e;
      if (e.is_error !== true && falaDoTurno !== null) falas.push(falaDoTurno);
      falaDoTurno = null;
      if (e.api_error === "usage_limit_reached") limite ??= { tipo: null, voltaEm: null };
      if (trace) saida.push(resumoDe(e, { chamadas: modelos.size, ferramentas, erros, gasto: turnos ? null : gastoDe(e.modelUsage, before) }));
      if (turnos) { const falas = pendentes.splice(0); saida.push({ tipo: "turno", texto: e.is_error === true ? "" : falas.at(-1) ?? "" }); modelos.clear(); ferramentas = 0; erros = 0; }
    }
    return saida;
  }
  // `texto` is that of `result`; if the stream died before it, Claude's last message. `gasto`: this process's tokens, summed
  // across all models of the last `result`'s `modelUsage` (Claude Code accumulates it in the process); null without it.
  function resultado() {
    if (!final) return { texto: ultimoTexto, textos: [...textos], falas: [...falas], erro: null, sessao, custo: null, uso: null, gasto: null, completo: false, limite, janelas };
    // Without `result` (e.g. --resume of a session that does not exist), the reason comes in `errors[]`; the subtype alone says nothing.
    const primeiroErro = Array.isArray(final.errors) ? final.errors.find((e) => typeof e === "string" && e.trim()) : null;
    const erro = final.is_error === true ? String(final.result || primeiroErro || final.subtype || "o Claude Code terminou com erro").slice(0, 500) : null;
    // Without usage in the calls: the `result`'s only counts with one call (with more, it is their sum). Otherwise contexto null, and the
    // caller looks in the transcript (execucao.mjs).
    const u = usoDaChamada ?? (chamadas.size <= 1 ? final.usage : null) ?? {};
    const n = naoNegativo;
    const { contexto, cache } = contextoECache(u);
    // The window is the one Claude Code itself reports per model (Opus 5.5 = 1M); without it, 1M, that of current models. The meter
    // shows where the conversation compacts: min(window, 400 thousand), the same point as CLAUDE_CODE_AUTO_COMPACT_WINDOW.
    const janelasDeContexto = Object.values(final.modelUsage ?? {}).map((m) => n(m?.contextWindow)).filter((v) => v);
    const janela = janelaAteCompactar(janelasDeContexto.length ? Math.max(...janelasDeContexto) : 1_000_000);
    return {
      texto: typeof final.result === "string" ? final.result : ultimoTexto, textos: [...textos], falas: [...falas], erro, sessao: final.session_id ?? sessao, limite: erro ? limite : null, janelas,
      custo: n(final.total_cost_usd), uso: { contexto, janela, cache },
      gasto: gastoDe(final.modelUsage, before), completo: true,
    };
  }
  return { linha, resultado, sessao: () => sessao };
}
