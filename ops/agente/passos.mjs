// Agent steps: what the plugin (ops/agente/plugin) writes on each tool and the dashboard reads. The rule
// lives here; the plugin only hooks it to the gateway hooks. On Telegram there is no long task notice: only the agent
// sends messages (the notice went out through the CLI and arrived after the reply, test of 24 Oct 2026).
//
// Events go to <estado>/passos/<session>.jsonl, one line each. Steps carry the tool's arguments and
// result (detalhe, saida) and the text between steps (texto); registrarPasso masks secrets
// and cuts each field before writing. The model's thinking goes in full, but the dashboard is the only
// screen that reads these files. The approval request
// (ops/aprovacao/aprovacao.mjs) carries the card summary, such as to whom and subject, and never a secret field.
import { appendFileSync, closeSync, mkdirSync, openSync, readSync, rmSync, statSync, truncateSync } from "node:fs";
import { join } from "node:path";
import { gravarAtomico, lerJson } from "../comum/util.mjs";
import { mascarar, segredosPadrao } from "../comum/mascara.mjs";
import { nomeDoModelo } from "./ajudantes.mjs";
import { semNotaDaResposta } from "./fala-de-agente.mjs";
import { alvoDaAcao } from "../aprovacao/destinos-do-cartao.mjs";
import { DO_WHATSAPP, ENVIO_WHATSAPP } from "../conexoes/whatsapp-pessoal/comum.mjs";
import { ROTULO_ENVIAR, ROTULO_LER } from "../conexoes/whatsapp-pessoal/rastro.mjs";

export const MAX_ARQUIVO = 256 * 1024;
export const MAX_PENSAMENTO = 8000;
export const MAX_DETALHE = 300;
export const MAX_SAIDA = 4096; // bytes, from the end
export const MAX_TEXTO = 8000;

// [tool name pattern, sentence in plain Portuguese]. The first to match applies. The sentence goes to the chat card
// (site/publico/cartao.mjs has the same list with the source of each); tool name and argument stay only in the detail.
// Brain tools arrive as brain_<person>__<name> (or brain__<name>).
const BRAIN = (nomes) => new RegExp(`^brain_[a-z0-9-]*__?(${nomes})$`, "i");
// The `aprender` tool: in the gateway it is brain_<person>__aprender; in Claude Code, mcp__memoria__aprender.
export const EH_APRENDER = /^(?:mcp__)?(?:brain_[a-z0-9-]*__?|memoria__)aprender$/i;
const ROTULOS = [
  [ENVIO_WHATSAPP, ROTULO_ENVIAR],
  [DO_WHATSAPP, ROTULO_LER],
  [BRAIN("perguntar_ao_agente"), "Perguntando a um agente"],
  [/^(?:mcp__)?equipe__perguntar_ao_agente$/i, "Perguntando a um agente"],
  [/prospeccao_agente__buscar$/i, "Buscando lojas no Maps"],
  [/prospeccao_agente__rascunho_/i, "Escrevendo um rascunho"],
  [/prospeccao_agente__pesquisar_nicho$/i, "Pesquisando o nicho"],
  [/prospeccao_agente__/i, "Olhando a prospecção"],
  [/prospeccao_pedir/i, "Pedindo à prospecção"],
  [/prospeccao_estado/i, "Olhando a prospecção"],
  [/^tool_(search|describe)$/i, "Procurando a ferramenta"],
  [/(gerar|criar|exportar).*(pdf|docx|xlsx|pptx|html|arquivo|relatorio)|^(pdf|docx|xlsx|pptx)/i, "Gerando o arquivo"],
  [BRAIN("ler|ler_documento|listar|buscar"), "Lendo as anotações"],
  [/^memory/i, "Lendo as anotações"],
  [BRAIN("rodar"), "Rodando um comando"],
  [BRAIN("crons"), "Olhando os lembretes"],
  [/^read$/i, "Lendo arquivos"],
  [BRAIN("recusou_skill"), "Anotando que não quer a skill"],
  [/propor_?(skill|script)/i, "Propondo uma skill"],
  [EH_APRENDER, "Anotando uma preferência"],
  [BRAIN("propor\\w*|anotar_log|registrar_falha"), "Anotando"],
  [/^write$|^edit$|^apply_patch$/i, "Editando arquivos"],
  [/web_search/i, "Pesquisando na web"],
  [/web_fetch/i, "Lendo uma página"],
  [/(gmail|outlook).*(send|reply)/i, "Mandando o e-mail"],
  [/gmail|outlook/i, "Lendo o e-mail"],
  [/calendar.*(create|insert|update|patch|quick_add|move)/i, "Mexendo na agenda"],
  [/calendar/i, "Olhando a agenda"],
  [/github.*(create|update|merge|push|comment|delete|add)/i, "Mexendo no GitHub"],
  [/github/i, "Olhando o GitHub"],
  [/linear/i, "Olhando o Linear"],
  [/linkedin/i, "Olhando o LinkedIn"],
  [/drive|docs|sheets|slides/i, "Olhando o Drive"],
  [/^exec$|^bash$|^process$/i, "Rodando um comando"],
  [/^sessions_spawn$/, "Delegando uma parte"],
  [/^agents_wait$/, "Esperando as partes"],
  [/browser|playwright/i, "Usando o navegador"],
];
// The sentences above, without repeats: the closed list of the reply log (ops/observabilidade/turnos.mjs).
export const ROTULOS_DAS_TOOLS = [...new Set(ROTULOS.map(([, rotulo]) => rotulo))];

// "Anotei: <text>": the first line the `aprender` tool returns when it saved. The dashboard shows it on the message; it comes from the tool
// data, not from what the model writes. Refusal and repetition do not start like that.
export function anoteiDaSaida(nome, saida) {
  if (!EH_APRENDER.test(String(nome ?? ""))) return null;
  const m = /^Anotei: (.+)$/m.exec(String(saida ?? "").split("\n")[0]);
  return m ? m[1].slice(0, 300) : null;
}

// perguntar_ao_agente: the conversation label says whom the agent asked; the request goes in the detail and the reply in the output.
// In the gateway it is brain_<person>__perguntar_ao_agente; in Claude Code, mcp__equipe__perguntar_ao_agente.
const EH_DELEGACAO = new RegExp(`${BRAIN("perguntar_ao_agente").source}|^(?:mcp__)?equipe__perguntar_ao_agente$`, "i");
// Whom the called agent called along the way: the last line of the reply (delegacao.mjs, linhaDaTrilha), "(Pelo caminho: ...)".
export function trilhaDaSaida(saida) {
  return /\n\n\(Pelo caminho: (.+)\.\)\s*$/.exec(String(saida ?? ""))?.[1] ?? "";
}
const nomeCurto = (nome) => String(nome ?? "").replace(/[^\w.:-]/g, "").slice(0, 60) || "tool";

export function rotuloDaTool(nome) {
  const n = String(nome ?? "");
  for (const [padrao, rotulo] of ROTULOS) if (padrao.test(n)) return rotulo;
  return "Trabalhando";
}

// The name of a session's steps file, without extension: also the `sessao` column of the reply log.
export const nomeDoArquivo = (sessao) => String(sessao).replace(/[^\w-]/g, "_").slice(0, 80);
const arquivoDe = (estado, sessao) => join(estado, "passos", `${nomeDoArquivo(sessao)}.jsonl`);
// The text Claude Code is still writing (`parcial` event, always the whole accumulation): only the last one stays, in a
// file beside it, so the .jsonl does not grow with every piece. Any other event erases it; reads put it at the end.
const parcialDe = (estado, sessao) => arquivoDe(estado, sessao).replace(/\.jsonl$/, ".parcial.json");
const comParcial = (estado, sessao, r) => {
  const p = lerJson(parcialDe(estado, sessao));
  return p?.tipo === "parcial" ? { ...r, eventos: [...r.eventos, p] } : r;
};

// Last `max` bytes of UTF-8, without splitting a character in the middle.
function fimEmBytes(texto, max) {
  const buf = Buffer.from(texto, "utf8");
  if (buf.length <= max) return texto;
  let ini = buf.length - max;
  while (ini < buf.length && (buf[ini] & 0xc0) === 0x80) ini++;
  return buf.subarray(ini).toString("utf8");
}

// Masks first and only then cuts: a secret on the edge of the cut leaves no piece.
function limpar(evento, segredos) {
  const e = { ...evento };
  if (typeof e.rotulo === "string") e.rotulo = mascarar(e.rotulo, segredos).slice(0, 200); // the label carries the command
  if (typeof e.detalhe === "string") e.detalhe = mascarar(e.detalhe, segredos).slice(0, MAX_DETALHE);
  if (typeof e.saida === "string") e.saida = fimEmBytes(mascarar(e.saida, segredos), MAX_SAIDA);
  if (typeof e.texto === "string") e.texto = mascarar(e.texto, segredos).slice(0, MAX_TEXTO);
  if (typeof e.pensamento === "string") e.pensamento = mascarar(e.pensamento, segredos).slice(0, MAX_TEXTO);
  if (typeof e.anotei === "string") e.anotei = mascarar(e.anotei, segredos).slice(0, 300);
  return e;
}

// Writes one line. A disk failure can never bring down the agent's turn.
export function registrarPasso(estado, sessao, evento, { agora = Date.now(), segredos } = {}) {
  if (!sessao) return;
  try {
    evento = limpar(evento, segredos ?? segredosPadrao());
    const arquivo = arquivoDe(estado, sessao);
    mkdirSync(join(estado, "passos"), { recursive: true });
    if (evento.tipo === "parcial") return gravarAtomico(parcialDe(estado, sessao), JSON.stringify({ t: agora, ...evento }));
    rmSync(parcialDe(estado, sessao), { force: true });
    if (evento.tipo === "inicio") { try { if (statSync(arquivo).size > MAX_ARQUIVO) truncateSync(arquivo, 0); } catch { /* does not exist yet */ } }
    appendFileSync(arquivo, JSON.stringify({ t: agora, ...evento }) + "\n");
  } catch { /* without steps, the dashboard only shows "typing" */ }
}

// The text the model is still writing in the gateway (OpenClaw). The plugin listens to api.runtime.events.onAgentEvent: the
// `assistant` events bring in `data.text` the accumulation of the current message. It becomes `parcial`, as in Claude Code (ops/claude-code/fluxo.mjs),
// at most one every `intervalo` ms and without a clock: it only writes when text arrives, so nothing goes out after `fim`.
// `fechar(sessao)` (before a tool): what was already written becomes "text between steps" and the caller writes the `texto`.
// `encerrar(sessao)` (end of turn): anything still arriving from that session stays out until `abrir` (the next turn).
// `pensou(sessao, texto)`: the reasoning the model is still writing (`thinking` events, the accumulation). It goes in the same
// file as the partial, in `pensamento`, only while the reply has not started: the dashboard shows it in place of the thinking until the
// `pensamento` event at the end of the call arrives with the whole text.
export const INTERVALO_PARCIAL = 150;

// The model's raw text (live text patch, ops/agente/openclaw-remendo.mjs) has not yet gone through OpenClaw's filters:
// reasoning tags (<think>, <thinking>...) and DeepSeek tool markup (<｜DSML｜...). Live, only what comes before the
// first one goes out, and also a trailing "<" that may still turn into one of them. The clean final reply takes its place.
const TAG_CRUA = /<\s*\/?\s*(?:(?:antml|mm):)?(?:think|thinking|thought|reasoning|internal|antthinking)\b|<\s*[|｜]/i;
export function textoCruVisivel(texto) {
  let t = String(texto ?? "");
  const m = TAG_CRUA.exec(t);
  if (m) t = t.slice(0, m.index);
  const aberta = t.lastIndexOf("<");
  if (aberta !== -1 && !t.includes(">", aberta) && t.length - aberta <= 24) t = t.slice(0, aberta);
  return t;
}
export function criarParciais({ gravar, agora = Date.now, intervalo = INTERVALO_PARCIAL } = {}) {
  const abertos = new Map(); // session -> { texto, em }
  const encerradas = new Set();
  return {
    abrir(sessao) { encerradas.delete(sessao); abertos.delete(sessao); },
    escreveu(sessao, texto) {
      if (!sessao || typeof texto !== "string" || encerradas.has(sessao)) return;
      const a = abertos.get(sessao) ?? { texto: "", em: -Infinity };
      if (texto === a.texto) return; // the same accumulation through two paths (the end event and the patch): only once
      a.texto = texto.slice(0, MAX_TEXTO);
      abertos.set(sessao, a);
      const t = agora();
      if (!a.texto.trim() || t - a.em < intervalo) return;
      a.em = t;
      gravar(sessao, { tipo: "parcial", texto: a.texto });
    },
    pensou(sessao, texto) {
      if (!sessao || typeof texto !== "string" || !texto.trim() || encerradas.has(sessao)) return;
      const a = abertos.get(sessao) ?? { texto: "", em: -Infinity };
      abertos.set(sessao, a);
      if (a.texto.trim()) return; // the reply is already appearing: it stays on screen
      const t = agora();
      if (t - a.em < intervalo) return;
      a.em = t;
      gravar(sessao, { tipo: "parcial", texto: "", pensamento: texto.slice(0, MAX_TEXTO) });
    },
    fechar(sessao) {
      const a = abertos.get(sessao);
      abertos.delete(sessao);
      return a?.texto.trim() ? a.texto.trim() : "";
    },
    encerrar(sessao) { abertos.delete(sessao); encerradas.add(sessao); },
  };
}

// Only the skill name, never the path or the content read. It lets the dashboard
// show "Using skill <name>" and the runner prove the routing.
function skillLida(toolName, params) {
  if (!/^(brain(_[a-z0-9-]+)?__ler|read)$/i.test(String(toolName ?? ""))) return null;
  return String(params?.caminho ?? params?.path ?? "").match(/^Skills\/([a-z0-9-]+)\/SKILL\.md$/)?.[1] ?? null;
}

const MAX_DETALHE_BRUTO = 4096; // only limits memory; the real cut is registrarPasso's
const MAX_SAIDA_BRUTA = 64 * 1024;
const txt = (v) => (typeof v === "string" ? v : "");
const primeiraString = (p) => Object.values(p && typeof p === "object" ? p : {}).find((v) => typeof v === "string" && v.trim()) ?? "";

// Main argument of each tool; "" when there is none (the label falls back to the generic one).
// `modelo`: the session's; the helper inherits from it when the call asks for no other.
function detalheDe(nome, params, modelo) {
  const i = params && typeof params === "object" ? params : {};
  const n = String(nome ?? "");
  let d;
  if (/^(exec|process|bash)$/i.test(n)) d = txt(i.command) || txt(i.cmd);
  else if (/^(read|write|edit)$/i.test(n)) d = txt(i.path);
  else if (n === "web_fetch") d = txt(i.url);
  else if (n === "web_search") d = txt(i.query);
  else if (EH_APRENDER.test(n)) d = txt(i.texto);
  else if (EH_DELEGACAO.test(n)) d = txt(i.pedido);
  else if (n === "sessions_spawn") {
    // The model goes first: the card line cuts off the end.
    const m = nomeDoModelo(txt(i.model) || modelo);
    d = [m, txt(i.label) || txt(i.task).split("\n")[0]].filter(Boolean).join(": ");
  } else if (n === "agents_wait" && Array.isArray(i.ids)) d = `${i.ids.length} ${i.ids.length === 1 ? "parte" : "partes"}`;
  else d = alvoDaAcao(n, i) || primeiraString(i) || n; // the label already says the tool: the detail is only the argument
  return d.slice(0, MAX_DETALHE_BRUTO);
}


function saidaDe(result) {
  if (result == null) return undefined;
  let t;
  if (typeof result === "string") t = result;
  else if (Array.isArray(result?.content)) t = result.content.filter((x) => x?.type === "text" && typeof x.text === "string").map((x) => x.text).join("\n");
  else { try { t = JSON.stringify(result) ?? ""; } catch { t = ""; } }
  return t.slice(-MAX_SAIDA_BRUTA);
}

// "2 of 3 parts came back", from the agents_wait result (AgentsWaitResult: completed, pending, errors); null if unreadable.
function esperaDe(result) {
  let r = result?.details;
  if (!Array.isArray(r?.completed)) { try { r = JSON.parse(saidaDe(result) ?? ""); } catch { return null; } }
  if (!Array.isArray(r?.completed)) return null;
  const total = r.completed.length + (Array.isArray(r.pending) ? r.pending.length : 0) + (Array.isArray(r.errors) ? r.errors.length : 0);
  return `${r.completed.filter((c) => c?.status === "done").length} de ${total} ${total === 1 ? "parte voltou" : "partes voltaram"}`;
}

// tool_call carries the real tool in params.id ("mcp:composio:composio__GMAIL_SEND_EMAIL"): that is the one that counts.
const toolDeDentro = (toolName, params) => (toolName === "tool_call" ? String(params?.id ?? "").split(":").pop() : "");

// Calls the plugin's approval hook blocked while waiting for the "yes": they are not failures. Their end (and that of the tool_call that
// wraps them) carries `sim` with the request id, and the dashboard shows "waiting for your yes" instead of "failed". The key is the run and the
// tool name, the same as the plugin's gatekeeper; the envelope finds the inner one by its name. A new call of the same tool
// in the same run (`comecou`) erases the old mark, and the mark lasts only `validade` ms.
export function criarEsperas({ agora = Date.now, validade = 60_000 } = {}) {
  const marcas = new Map();
  const chave = (run, tool) => (run && tool ? `${run}:${tool}` : null);
  return {
    comecou(run, toolName) { if (toolName !== "tool_call") marcas.delete(chave(run, String(toolName ?? ""))); },
    barrou(run, toolName, id) {
      const k = chave(run, String(toolName ?? ""));
      if (!k || typeof id !== "string" || !id) return;
      const t = agora();
      for (const [x, m] of marcas) if (t - m.em > validade) marcas.delete(x);
      marcas.set(k, { id, em: t });
    },
    // The request id if this call (which ended with an error) was blocked waiting for the yes; otherwise null.
    doFim(run, { toolName, params } = {}) {
      const k = chave(run, toolDeDentro(toolName, params) || String(toolName ?? ""));
      const m = k ? marcas.get(k) : null;
      if (!m || agora() - m.em > validade) return null;
      if (toolName === "tool_call") marcas.delete(k); // the envelope closes after the inner one
      return m.id;
    },
  };
}

// `alvoDe(pedido)`: whom the delegation resolves ({ ok, nome } or { ok: false, texto }); without it, the raw name the model wrote.
// `agora`: the end time (after_tool_call); with it the end carries `desde`, the time the step started.
// `sim`: the approval request id, when the hook blocked the call waiting for the "yes" (criarEsperas). Only goes in the end with error.
export function eventoDeTool(fase, { toolName, toolCallId, durationMs, error, params, result }, { modelo, alvoDe, agora, sim } = {}) {
  const skill = skillLida(toolName, params);
  const dentro = toolDeDentro(toolName, params);
  const nome = dentro || String(toolName ?? "");
  const esperando = fase === "fim" && error && typeof sim === "string" && sim ? { sim } : {};
  // Personal WhatsApp: the step shows, but neither the request nor the conversation read go to the steps file.
  if (DO_WHATSAPP.test(nome)) return { tipo: "passo", fase, id: String(toolCallId ?? ""), tool: nomeCurto(toolName), rotulo: rotuloDaTool(nome), ...(fase === "inicio" ? {} : { ...duracaoDoPasso(durationMs, agora), ok: !error, ...esperando }) };
  // In the envelope, the detail is the inner tool + the first text of its arguments.
  const espera = fase === "fim" && nome === "agents_wait" && !error ? esperaDe(result) : null;
  const detalhe = espera ?? (dentro ? detalheDe(dentro, params?.args ?? params?.arguments ?? {}, modelo) : detalheDe(toolName, params, modelo));
  // Skill read: only the skill name goes out, never the path (neither in the label nor in the detail).
  const util = !skill && detalhe && detalhe !== nome ? detalhe : "";
  const cru = EH_DELEGACAO.test(nome) ? txt(params?.agente).replace(/\s+/g, " ").trim().slice(0, 40) : "";
  let alvo = null;
  if (cru && alvoDe) { try { alvo = alvoDe(cru); } catch { /* without resolving, the raw name applies */ } }
  const recusada = cru && alvo?.ok === false;
  const quem = alvo?.ok ? String(alvo.nome ?? cru).slice(0, 40) : cru;
  const rotulo = recusada ? `Não consegui perguntar ao ${cru}` : quem ? `Perguntei ao ${quem}` : rotuloDaTool(nome);
  const motivo = recusada ? String(alvo.texto ?? "") : "";
  // Without its own sentence ("Trabalhando"), the tool name goes in the detail: in "See steps" nothing is left unnamed.
  const det = motivo || (!skill && rotulo === "Trabalhando" ? [nomeCurto(nome), util].filter(Boolean).join(" · ") : util);
  const base = { tipo: "passo", fase, id: String(toolCallId ?? ""), tool: nomeCurto(toolName), rotulo, ...(det ? { detalhe: det } : {}), ...(skill ? { skill } : {}) };
  if (fase === "inicio") return base;
  const saida = EH_DELEGACAO.test(nome) ? semNotaDaResposta(saidaDe(result)) : saidaDe(result);
  const anotei = !error ? anoteiDaSaida(nome, saida) : null;
  // The called agent asked others: the path goes in the detail, after the request ("request · Finance asked Legal").
  const trilha = EH_DELEGACAO.test(nome) && !recusada ? trilhaDaSaida(saida) : "";
  const comTrilha = trilha ? { detalhe: [base.detalhe, trilha].filter(Boolean).join(" · ") } : {};
  return { ...base, ...comTrilha, ...duracaoDoPasso(durationMs, agora), ok: !error, ...esperando, ...(saida ? { saida } : {}), ...(anotei ? { anotei } : {}) };
}

// `ms` of the step and, with the end time (`agora`), `desde`: the time it started (epoch ms). Without a duration, only ms null.
function duracaoDoPasso(durationMs, agora) {
  if (!Number.isFinite(durationMs)) return { ms: null };
  const ms = Math.max(0, Math.round(durationMs));
  return { ms, ...(Number.isFinite(agora) ? { desde: agora - ms } : {}) };
}

// Tokens of a model call, under the dashboard's names. Accepts OpenClaw's `usage` (input, output, cacheRead, cacheWrite)
// and the Anthropic API's (input_tokens...). Only non-negative integers go in; all zero or absent becomes {} (DeepSeek
// through Claude Code sends zeroed usage: zero there means "not measured", not "nothing spent").
const CAMPOS_DE_USO = [["entrada", "input", "input_tokens"], ["saida", "output", "output_tokens"], ["cacheLido", "cacheRead", "cache_read_input_tokens"], ["cacheEscrito", "cacheWrite", "cache_creation_input_tokens"]];
export function usoDe(u) {
  if (!u || typeof u !== "object") return {};
  const r = {};
  for (const [nome, ...chaves] of CAMPOS_DE_USO) {
    const v = chaves.map((c) => u[c]).find((x) => Number.isFinite(x) && x >= 0);
    if (v !== undefined) r[nome] = Math.round(v);
  }
  return Object.values(r).some((v) => v > 0) ? r : {};
}

// Measures a gateway turn for the dashboard Trace: each model call (from llm_input to llm_output), the tools and,
// at the end, the summary. What the gateway does not deliver is left out: without `usage` in the reply, the call goes without tokens and so does
// the summary; never cost, because on the flat plan the gateway only has the list price (ops/evals/usuario/rodar.mjs).
export function criarMedidor(agora = Date.now) {
  const inicio = agora(), soma = { entrada: 0, saida: 0, cacheLido: 0, cacheEscrito: 0 };
  let n = 0, aberta = null, chamadas = 0, ferramentas = 0, erros = 0, comUso = false;
  return {
    modeloInicio() {
      aberta = { id: `modelo-${++n}`, desde: agora() };
      chamadas++;
      return { tipo: "modelo", fase: "inicio", id: aberta.id, desde: aberta.desde };
    },
    // `doEvento`: the `usage` of llm_output itself (the attempt total). Only applies when the reply brings none of its own: some
    // providers put no usage in the message, and the gateway still adds up the attempt's.
    modeloFim(ultima, doEvento) {
      if (!aberta) return null;
      const daResposta = usoDe(ultima?.usage), uso = Object.keys(daResposta).length ? daResposta : usoDe(doEvento), a = aberta;
      aberta = null;
      for (const [k, v] of Object.entries(uso)) { soma[k] += v; comUso = true; }
      return { tipo: "modelo", fase: "fim", id: a.id, desde: a.desde, ms: Math.max(0, agora() - a.desde), ...uso };
    },
    tool(ok) { ferramentas++; if (!ok) erros++; },
    aberta: () => aberta !== null,
    resumo() { return { tipo: "resumo", ms: Math.max(0, agora() - inicio), chamadas, ferramentas, erros, ...(comUso ? soma : {}) }; },
  };
}

// The model's last reply in the messages agent_end brings (the session history): the `usage` of the call that
// llm_output never closed belongs to it.
export function ultimaResposta(mensagens) {
  return (Array.isArray(mensagens) ? mensagens : []).findLast((x) => x?.role === "assistant") ?? null;
}

// `text` blocks of the model's last reply, together (without thinking or tool calls).
export function textoDe(ultima) {
  if (typeof ultima?.content === "string") return ultima.content.trim();
  const blocos = Array.isArray(ultima?.content) ? ultima.content : [];
  return blocos.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text.trim()).filter(Boolean).join("\n");
}

// Did the reply call any tool? Then its text is "text between steps"; without a tool it is the final reply.
export const chamouTool = (ultima) => (Array.isArray(ultima?.content) ? ultima.content : []).some((b) => /^(tool_?use|tool_?call)$/i.test(String(b?.type ?? "")));

// The reasoning text the model returned, if it did: "thinking" blocks of the last reply.
export function pensamentoDe(ultima) {
  const blocos = Array.isArray(ultima?.content) ? ultima.content : [];
  const texto = blocos.filter((b) => b && (b.type === "thinking" || b.type === "reasoning") && typeof (b.thinking ?? b.text) === "string").map((b) => (b.thinking ?? b.text).trim()).filter(Boolean).join("\n\n");
  return texto.slice(0, MAX_PENSAMENTO);
}

// Browser screenshot and PDF: with a name, Playwright saves into the requester's files folder
// (the cwd in ops/conexoes/navegador-mcp.mjs). Without a name, it would fall into the snapshots temp folder, which the
// dashboard does not show: it gets a dated name. A name with a folder (".openclaw/tmp/x.png") would fall into a
// subfolder the dashboard does not show: only the name stays.
export function arquivoDoNavegador({ toolName, params } = {}, agora = new Date()) {
  const tool = /^playwright__browser_(take_screenshot|pdf_save)$/.exec(String(toolName ?? ""));
  if (!tool) return undefined;
  const pedido = params?.filename;
  if (typeof pedido !== "string" || !pedido.trim()) {
    const quando = agora.toISOString().slice(0, 23).replace(/[:.]/g, "-");
    // A screenshot without a name is the follow-up one (after an action with an effect): it goes to arquivos/prints/.
    const nome = tool[1] === "pdf_save" ? `pagina-${quando}.pdf` : `prints/print-${quando}.${params?.type === "jpeg" ? "jpeg" : "png"}`;
    return { params: { ...params, filename: nome } };
  }
  const nome = pedido.split(/[\\/]/).pop().trim();
  return nome && nome !== pedido ? { params: { ...params, filename: nome } } : undefined;
}

// Follow-up screenshot that ended well: the dashboard shows the newest as a live frame and keeps it in the history.
export function eventoDePrint({ toolName, params, error } = {}) {
  const nome = params?.filename;
  if (error || toolName !== "playwright__browser_take_screenshot" || typeof nome !== "string" || !/^prints\/print-[\w-]+\.(png|jpeg)$/.test(nome)) return null;
  return { tipo: "print", nome };
}

// Reads the new lines since byte `desde` (-1 = only says where the file ends). Only complete lines.
// Turn in progress after an F5: the events since the last `inicio` (read from the end of the file, up to MAX_ARQUIVO) and the
// position to continue from. A turn that already had `fim` returns nothing: there is nothing to resume.
export function lerTurnoAtual(estado, sessao) {
  const arquivo = arquivoDe(estado, sessao);
  let tamanho;
  try { tamanho = statSync(arquivo).size; } catch { return { pos: 0, eventos: [] }; }
  const inicio = Math.max(0, tamanho - MAX_ARQUIVO), buf = Buffer.alloc(tamanho - inicio);
  const fd = openSync(arquivo, "r");
  try { readSync(fd, buf, 0, buf.length, inicio); } finally { closeSync(fd); }
  const fim = buf.lastIndexOf(10);
  if (fim < 0) return { pos: inicio, eventos: [] };
  const eventos = [];
  for (const linha of buf.subarray(0, fim).toString("utf8").split("\n")) {
    try { const e = JSON.parse(linha); if (e && typeof e === "object") eventos.push(e); } catch { /* line malformed or cut at the start */ }
  }
  let i = eventos.findLastIndex((e) => e.tipo === "inicio");
  if (i < 0 || eventos.slice(i).some((e) => e.tipo === "fim")) return { pos: inicio + fim + 1, eventos: [] };
  // The dashboard restarted in the middle of the turn and resumed it (site/servidor/retomar-chat.mjs writes `retomada` right before the `inicio`
  // of the resend): it is the same turn, and the page opening now sees the earlier steps too.
  // Without an earlier `inicio` (the turn from before the restart never wrote its own, or it was cleaned up), the resume line
  // still goes in: it is what tells the owner the dashboard restarted.
  // `mais` (site/servidor/agente.mjs): the short turn that answers the mid-turn message follows the previous turn, in the same block.
  while (i > 0 && eventos[i - 1].tipo === "mais") {
    const anterior = eventos.slice(0, i - 1).findLastIndex((e) => e.tipo === "inicio");
    if (anterior < 0) break;
    i = anterior;
  }
  while (i > 0 && eventos[i - 1].tipo === "retomada") {
    const anterior = eventos.slice(0, i - 1).findLastIndex((e) => e.tipo === "inicio");
    if (anterior < 0) { i -= 1; while (i > 0 && eventos[i - 1].tipo === "retomada") i -= 1; break; }
    i = anterior;
  }
  return comParcial(estado, sessao, { pos: inicio + fim + 1, eventos: eventos.slice(i) });
}

// The finished turns of the conversation (inicio..fim), oldest to newest, for the Trace of a reply saved without steps
// (routine, pipeline stage). Reads the end of the file (up to MAX_ARQUIVO): older turns are already gone in the inicio cleanup.
// `abertos`: also what never closed (dead process, timeout) and what is still running, with `fim` null.
export function lerTurnos(estado, sessao, { limite = 40, abertos = false } = {}) {
  const arquivo = arquivoDe(estado, sessao);
  let tamanho;
  try { tamanho = statSync(arquivo).size; } catch { return []; }
  const inicio = Math.max(0, tamanho - MAX_ARQUIVO * 2), buf = Buffer.alloc(tamanho - inicio);
  const fd = openSync(arquivo, "r");
  try { readSync(fd, buf, 0, buf.length, inicio); } finally { closeSync(fd); }
  const turnos = [];
  let atual = null;
  const semFim = () => { if (abertos && atual) turnos.push({ desde: atual.desde, fim: null, eventos: atual.eventos }); };
  for (const linha of buf.toString("utf8").split("\n")) {
    let e; try { e = JSON.parse(linha); } catch { continue; }
    if (!e || typeof e !== "object") continue;
    // The `inicio` right after a `retomada` is the same turn, run again after the restart: it stays in it, with the line.
    if (e.tipo === "inicio" && atual?.eventos.at(-1)?.tipo === "retomada") atual.eventos.push(e);
    else if (e.tipo === "inicio") { semFim(); atual = { desde: e.t, eventos: [e] }; }
    else if (e.tipo === "retomada" && !atual) atual = { desde: e.t, eventos: [e] };
    else if (atual) { atual.eventos.push(e); if (e.tipo === "fim") { turnos.push({ desde: atual.desde, fim: e.t, eventos: atual.eventos }); atual = null; } }
  }
  semFim();
  return turnos.slice(-limite);
}

export function lerPassos(estado, sessao, desde) {
  const arquivo = arquivoDe(estado, sessao);
  let tamanho;
  try { tamanho = statSync(arquivo).size; } catch { return { pos: 0, eventos: [] }; }
  if (!Number.isInteger(desde) || desde < 0) return { pos: tamanho, eventos: [] };
  if (desde > tamanho) desde = 0;
  const buf = Buffer.alloc(Math.min(tamanho - desde, MAX_ARQUIVO));
  const fd = openSync(arquivo, "r");
  try { readSync(fd, buf, 0, buf.length, desde); } finally { closeSync(fd); }
  const fim = buf.lastIndexOf(10);
  if (fim < 0) return comParcial(estado, sessao, { pos: desde, eventos: [] });
  const eventos = [];
  for (const linha of buf.subarray(0, fim).toString("utf8").split("\n")) {
    try { const e = JSON.parse(linha); if (e && typeof e === "object") eventos.push(e); } catch { /* malformed line */ }
  }
  return comParcial(estado, sessao, { pos: desde + fim + 1, eventos });
}
