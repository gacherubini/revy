// Delegation: one of the person's agents (Revy or another) asks another of their agents. The called one runs in the agent entry
// (person--agent; a called Revy runs in person--revy, with the agent profile and not its own), with its permissions, in a
// separate process; if the reply takes more than 45 s, it arrives later through the channel of the conversation the person is in.
//
// Chain: the person's request can pass from agent to agent (A asks B, B asks C). Each request keeps in its
// file the origin (the key of the conversation with the person), who is waiting and the chain id; the cap counts the conversations
// of the whole chain in a separate directory. None of this comes from the model: the caller's key and session come from the plugin
// (paramsComChave) or from the MCP environment in Claude Code, and the rest comes from the files.
//
// Everything lives in the workspace's estado/delegacoes/<pessoa>/: outside git and every folder an agent writes to (each
// entry's workspace is privado/<pessoa>[/agentes/<agente>]). What is read from there is still checked field by field.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, closeSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { numeroParaEnvio } from "../canal/whatsapp.mjs";
import { enviosDoMotor } from "../aprovacao/envios-do-motor.mjs";
import { destinoEhDaPessoa, entradaDoBotDaChave, enviarForaDaConversa } from "../aprovacao/fora-da-conversa.mjs";
import { estadoDoOpenClaw } from "../operacao/consumo.mjs";
import { ambienteComRaizes, scriptDoMotor } from "../comum/raizes.mjs";
import { agenteDaEntrada, entradaDaRevyChamada, ehRevyChamada, idDaEntrada, idValido, lerAgentes, pessoaDaEntrada, REVY } from "./agentes.mjs";
import { agentesDaPessoa, donoDe, lerPessoas } from "../pessoas/pessoa.mjs";
import { ehAjudante } from "./ajudantes.mjs";
import { NOTA_DA_RESPOSTA, semCabecalho } from "./fala-de-agente.mjs";
import { ESCRITAS_NO_BRAIN, algumChatLigado, chatLigado } from "../esteira/tarefas-tools.mjs";
import { marcaDoAcesso } from "../empresa/projetos-do-agente.mjs";
import { isOpenSource } from "../open-source/guard.mjs";

const DEZ_MIN = 600_000;
const UM_DIA = 86_400_000;
const ONZE_MIN = 660_000;
const LIMITE_EM_ANDAMENTO = 3;
// Live delegation processes per person, counting those waiting for another agent: each is a turn in the gateway, and the VPS has
// already run out of memory with too many processes.
export const TETO_DE_PROCESSOS = 6;
// Conversations between agents per request of the person, adding up the whole chain (not per agent).
export const TETO_DA_CORRENTE = 4;
export const FRASE_TETO = `Já foram ${TETO_DA_CORRENTE} conversas entre agentes neste pedido, o máximo. Não pergunte a mais ninguém: responda com o que você já tem.`;
export const FRASE_SEM_CONVERSA = "Não consegui identificar esta conversa, então não passei o pedido.";
export const FRASE_JA_TERMINOU = "O pedido que você está atendendo já terminou, então não passei adiante. Responda com o que você já tem.";
export const FRASE_PEDIDO_TORTO = "Não consegui conferir o pedido que você está atendendo, então não passei adiante. Responda com o que você já tem.";
export const FRASE_OCUPADO = "Muitos pedidos à equipe ao mesmo tempo. Tente de novo em instantes.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID_DA_CORRENTE = /^[0-9a-f]{32}$/;
// The shape of the id sessaoDaDelegacao gives (version 5); the dashboard uses randomUUID (version 4).
const UUID_DA_DELEGACAO = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const FRASE_AJUDANTE = "Ajudante não pergunta a outro agente. Devolva a quem te chamou o que precisa ser perguntado.";
const SLUG_PESSOA = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9]))*$/;
const agenteValido = (a) => a === REVY || idValido(a);
const semAcento = (t) => String(t ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const lerJson = (arquivo) => JSON.parse(readFileSync(arquivo, "utf8"));
// Writes to a .tmp and renames: a reader never sees the file half written.
function gravarAtomico(arquivo, conteudo) {
  const tmp = `${arquivo}.${process.pid}.tmp`;
  writeFileSync(tmp, conteudo);
  renameSync(tmp, arquivo);
}
const PATH_PADRAO = "/usr/local/bin:/usr/bin:/bin";
const FRASE_FALHA = (nome) => `${nome} não conseguiu responder agora. Tente de novo em alguns minutos.`;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// estado/delegacoes/<pessoa>/: agentes/<agente>/ (requests and sessoes/), correntes/<id>/ (the cap) and .trava.
function pastaDaPessoa(raiz, pessoa) {
  if (!SLUG_PESSOA.test(String(pessoa ?? ""))) throw new Error(`delegação: pessoa inválida (${String(pessoa).slice(0, 40)})`);
  return join(raiz, "estado", "delegacoes", pessoa);
}
const pastaDosAgentes = (raiz, pessoa) => join(pastaDaPessoa(raiz, pessoa), "agentes");
export function pastaDasDelegacoes(raiz, pessoa, agente) {
  if (!agenteValido(agente)) throw new Error(`delegação: agente inválido (${String(agente).slice(0, 40)})`);
  return join(pastaDosAgentes(raiz, pessoa), agente);
}
// The agent folders that exist for the person (a malformed name is left out).
function agentesComPasta(raiz, pessoa) {
  try { return readdirSync(pastaDosAgentes(raiz, pessoa)).filter(agenteValido); } catch { return []; }
}

// The request is the agent's id or name, ignoring case and accents. It can be the person's Revy and the agents they have
// access to (agentesDaPessoa: a team member only reaches their own). `quem` (id of the asking agent) does not ask itself.
export function alvoDaDelegacao(raiz, pessoa, pedido, { quem } = {}) {
  const pessoas = lerPessoas(raiz);
  const agentes = lerAgentes(raiz);
  const procurado = semAcento(pedido);
  // O agente de código aberto lê texto de estranhos: ninguém o chama, para esse texto não chegar a quem tem ferramentas.
  const permitidos = [REVY, ...agentesDaPessoa(pessoas[pessoa], agentes).filter((id) => !isOpenSource(agentes[id]))];
  const acha = (ids) => ids.find((id) => semAcento(id) === procurado || semAcento(agentes[id]?.nome) === procurado);
  const id = procurado ? acha(permitidos) : undefined;
  if (id && id === quem) return { ok: false, texto: `Você é ${agentes[id].nome}: não dá para perguntar a si mesmo. Responda você.` };
  // A called Revy does not run in its own entry (shell, file outside the area, browser): it runs in person--revy, agent profile.
  if (id) return { ok: true, id, nome: agentes[id].nome, entrada: id === REVY ? entradaDaRevyChamada(pessoa) : idDaEntrada(pessoa, id) };
  const existente = procurado ? acha(Object.keys(agentes).filter((i) => i !== REVY)) : undefined;
  if (existente && isOpenSource(agentes[existente])) return { ok: false, texto: `${agentes[existente].nome} só cuida do repositório no GitHub e não responde a outros agentes.` };
  const nome = existente ? agentes[existente].nome : String(pedido ?? "").trim();
  const dono = donoDe(pessoas);
  return { ok: false, texto: `Você ainda não tem acesso ao ${nome}. Peça ao ${dono ?? "dono"}.` };
}

// Who is asking, by the conversation key (agent:<entrada>:...): only the person's own entry, Revy or an agent with a valid id.
export function quemChama(pessoa, chave) {
  const entrada = /^agent:([^:]+):[^:]/.exec(typeof chave === "string" ? chave : "")?.[1];
  if (!entrada || pessoaDaEntrada(entrada) !== pessoa) return null;
  const agente = agenteDaEntrada(entrada);
  if (agente !== REVY && !idValido(agente)) return null;
  return { entrada, agente };
}

// Deterministic UUID: the same conversation with the same agent lands in the same session, and the agent keeps the context.
export function sessaoDaDelegacao(chave, agente) {
  const h = createHash("sha256").update(`${chave}\n${agente}`).digest("hex");
  const variante = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variante}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// The plugin's before_tool_call hook: the conversation key, the session and the turn come from the context, never from the model. All three are
// always sent (null when the context has none): returned params merge with the call's, and an omitted field would leave the model's.
export const EH_PERGUNTAR = /^brain_[a-z0-9-]+__perguntar_ao_agente$/;
const doContexto = (v) => (typeof v === "string" && v ? v : null);
export function paramsComChave({ toolName, params }, ctx) {
  if (!EH_PERGUNTAR.test(toolName ?? "")) return undefined;
  const { chave: _c, sessao: _s, turno: _t, ...resto } = params ?? {};
  return { params: { ...resto, chave: doContexto(ctx?.sessionKey), sessao: doContexto(ctx?.sessionId), turno: doContexto(ctx?.runId) } };
}

// In a session opened by delegation, whatever has an outside effect without going through the "yes" (machine command, skill script,
// prospecting) is blocked by the plugin. It is the second layer: the config already denies this to every agent entry, the called Revy
// (person--revy) included. `exec` and `wait` are also the names of Code Mode in OpenClaw 2026.9.6 (CODE_MODE_EXEC_TOOL_NAME,
// CODE_MODE_WAIT_TOOL_NAME); tool_search_code is its search.
const SEM_SIM_NA_DELEGACAO = /^(exec|process|code_execution|bash|wait|tool_search_code)$|^brain_[a-z0-9-]+__(rodar|prospeccao_.+)$/i;
export const FRASE_BARRADO_NA_DELEGACAO = "Este pedido veio de outro agente: aqui não rodo comando na máquina, script nem prospecção. Diga o que faria; a pessoa pede direto se quiser.";
export const barradoNaDelegacao = (toolName) => (SEM_SIM_NA_DELEGACAO.test(String(toolName ?? "")) ? FRASE_BARRADO_NA_DELEGACAO : null);

export function destinoDaChave(chave) {
  const chat = /:telegram:direct:(\d+)$/.exec(chave ?? "")?.[1];
  if (chat) return { canal: "telegram", destino: chat };
  const numero = /(\+\d+)$/.exec(chave ?? "")?.[1];
  if (numero) return { canal: "whatsapp", destino: numero };
  return null;
}

// The delegation folder of an entry that can be called (`ana--financas`, `ana--revy`), or null. Revy's entry
// (`ana`) is never opened by delegation: there is no delegated session there.
function pastaDaEntrada(raiz, entrada) {
  const e = String(entrada ?? "");
  if (!e.includes("--")) return null;
  const pessoa = pessoaDaEntrada(e), agente = agenteDaEntrada(e);
  if (!SLUG_PESSOA.test(pessoa) || !agenteValido(agente)) return null;
  return pastaDasDelegacoes(raiz, pessoa, agente);
}
const arquivoDaSessao = (raiz, entrada, sessao, ext) => {
  const pasta = pastaDaEntrada(raiz, entrada);
  return pasta && UUID.test(sessao ?? "") ? join(pasta, "sessoes", `${sessao}.${ext}`) : null;
};
const lerDaSessao = (raiz, entrada, sessao, ext) => {
  const arq = arquivoDaSessao(raiz, entrada, sessao, ext);
  if (!arq) return null;
  try { return readFileSync(arq, "utf8") || null; } catch { return null; }
};
// The key of the conversation with the person (the origin of the chain) for a session opened by delegation; null in any other session.
// Only a conversation key of the same person counts.
export function chaveDaSessao(raiz, entrada, sessao) {
  const c = lerDaSessao(raiz, entrada, sessao, "chave");
  return c && quemChama(pessoaDaEntrada(String(entrada)), c) ? c : null;
}
// The agent the origin asked first (the first link of the chain that reached this session): it is the one the person's
// conversation asks again after the "yes". Null outside delegation or with a malformed name.
export function viaDaSessao(raiz, entrada, sessao) {
  const v = lerDaSessao(raiz, entrada, sessao, "via");
  return v && agenteValido(v) ? v : null;
}
// Did the session come from another agent? A called Revy (person--revy) always; for the others, the session file existing is enough, even
// empty or malformed: the barrier never turns off because of content.
export function sessaoDelegada(raiz, entrada, sessao) {
  if (ehRevyChamada(String(entrada ?? ""))) return true;
  const arq = arquivoDaSessao(raiz, entrada, sessao, "chave");
  return Boolean(arq) && existsSync(arq);
}

// The task chat only reads, and what it reads may ask to write: the agent it asks does not write either, otherwise the request would get around
// through here. With an unreadable origin, it counts as if it were the chat's. With the chat off everywhere, nothing changes.
const GRAVA = new RegExp(`^(write|edit|apply_patch)$|^brain_[a-z0-9-]+__(${ESCRITAS_NO_BRAIN.join("|")}|propor_cron)$`, "i");
export const FRASE_SO_LEITURA_DO_CHAT = "Este pedido veio do chat das tarefas, que só lê: aqui não gravo nada. Diga o que gravaria; a pessoa pede direto se quiser.";
export const barradoPeloChat = (raiz, entrada, sessao, toolName) => (GRAVA.test(String(toolName ?? "")) && vemDoChat(raiz, entrada, sessao) ? FRASE_SO_LEITURA_DO_CHAT : null);

// Someone in this chain is the task chat: whoever started it, or whoever waits in the middle. `semSaber`: the answer when who started is readable and
// is not it, but not who is in the middle (the request disappears from disk after 10 min). Asking for the "yes" there costs nothing; blocking the write would stop the
// work of those who have nothing to do with the chat.
function vemDoChat(raiz, entrada, sessao, semSaber = false) {
  if (!algumChatLigado(raiz) || !sessaoDelegada(raiz, entrada, sessao)) return false;
  const origem = quemChama(pessoaDaEntrada(String(entrada)), chaveDaSessao(raiz, entrada, sessao)), esperando = quemEspera(raiz, entrada, sessao);
  if (!origem || [origem.agente, ...(esperando ?? [])].some((a) => chatLigado(raiz, a))) return true;
  return !esperando && semSaber;
}

// Does this turn only read? It is the single rule of both engines for "Acts alone" and "Always allow" not to apply (ops/aprovacao/autonomia.mjs, soLendo).
// `travado`: in Claude Code the dashboard is the one who knows, because a card's stage runs on the same agent and is not the chat; in the gateway, the chat
// being on for the agent is enough. `rotina`: the one born in the chat, even after it is turned off.
export function turnoSoLe(raiz, entrada, sessao, { travado = chatLigado(raiz, agenteDaEntrada(String(entrada))), rotina = null } = {}) {
  return travado === true || rotina?.soLe === true || vemDoChat(raiz, entrada, sessao, true);
}

// Who waits for this session's reply, from the start of the chain to the caller: [] when the person talks directly; null when the
// session came from another agent but the request is gone or malformed (the asker treats it as the worst case).
export function quemEspera(raiz, entrada, sessao) {
  if (!sessaoDelegada(raiz, entrada, sessao)) return [];
  const agente = agenteDaEntrada(String(entrada));
  return correnteDoPai(pedidoDaSessao(raiz, pessoaDaEntrada(String(entrada)), agente, sessao), agente)?.esperando ?? null;
}

// In progress: a request less than 10 min old and without a reply.
function emAndamento(raiz, pessoa) {
  const lista = [];
  for (const agente of agentesComPasta(raiz, pessoa)) {
    const pasta = pastaDasDelegacoes(raiz, pessoa, agente);
    let nomes = [];
    try { nomes = readdirSync(pasta); } catch { continue; }
    for (const n of nomes.filter((x) => x.endsWith(".pedido.json"))) {
      const arq = join(pasta, n);
      try {
        if (Date.now() - statSync(arq).mtimeMs >= DEZ_MIN || existsSync(arq.replace(/\.pedido\.json$/, ".resposta.json"))) continue;
        lista.push({ ...lerJson(arq), id: n.replace(/\.pedido\.json$/, ""), base: arq.replace(/\.pedido\.json$/, "") });
      } catch { /* file gone or broken: does not count */ }
    }
  }
  return lista;
}

function limparVelhos(pasta) {
  const velho = (arq) => Date.now() - statSync(arq).mtimeMs > UM_DIA;
  for (const n of readdirSync(pasta)) {
    if (n === "sessoes") continue;
    try { if (velho(join(pasta, n))) unlinkSync(join(pasta, n)); } catch { /* already deleted */ }
  }
  const sessoes = join(pasta, "sessoes");
  let nomes = [];
  try { nomes = readdirSync(sessoes); } catch { return; }
  for (const n of nomes) {
    try { if (velho(join(sessoes, n))) unlinkSync(join(sessoes, n)); } catch { /* already deleted */ }
  }
}

// Publishes the whole turn at once: writes to a .tmp and links it to the final name. EEXIST = another got there first, theirs counts.
function tomarAVez(arquivo, valor) {
  const tmp = `${arquivo}.${process.pid}.tmp`;
  writeFileSync(tmp, valor);
  try {
    linkSync(tmp, arquivo);
    return valor;
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
    return readFileSync(arquivo, "utf8").trim();
  } finally {
    try { unlinkSync(tmp); } catch { /* already gone */ }
  }
}

// The reply only counts if the JSON is whole; a write in progress counts as "not yet".
function lerResposta(base) {
  try { return lerJson(`${base}.resposta.json`); } catch { return null; }
}

// PATH puts the folder of the running Node in front: the MCP runs with the gateway's environment, which may not have the right Node.
export function ambienteDoProcesso(raiz, { env: base = process.env } = {}) {
  const env = ambienteComRaizes(raiz, { env: base });
  const atual = env.PATH ?? env.Path ?? PATH_PADRAO;
  for (const k of Object.keys(env)) if (k.toLowerCase() === "path") delete env[k];
  env.PATH = [dirname(process.execPath), atual].join(delimiter);
  return env;
}

const PROCESSO = () => scriptDoMotor("ops/agente/delegacao-processo.mjs");

// Delivers only once: whoever creates <id>.entregue with `wx` delivers; the other does nothing. A conversation without a destination does not deliver.
export async function entregarUmaVez(p, base, resposta, entregar) {
  try { closeSync(openSync(`${base}.entregue`, "wx")); } catch (err) { if (err.code === "EEXIST") return; throw err; }
  const destino = destinoDaEntrega(p.chave);
  if (!destino) return; // dashboard conversation: the reply stays in the agent's session
  const nome = p.nome ?? p.agente;
  const mensagem = resposta.ok ? `${nome}: ${resposta.texto}` : FRASE_FALHA(nome);
  // The agent's output may carry outside text (an email, a page): it goes straight to the channel, never as a user message of Revy.
  await entregar({ pessoa: p.pessoa, chave: p.chave, ...destino, texto: mensagem });
}

// Stopped request: more than 11 min, no reply, and the tool gave up (atrasado) or died (no .vez). The separate process died.
function varrerParados(raiz, pessoa, entregar) {
  let varridos = 0;
  for (const agente of agentesComPasta(raiz, pessoa)) {
    const pasta = pastaDasDelegacoes(raiz, pessoa, agente);
    let nomes = [];
    try { nomes = readdirSync(pasta); } catch { continue; }
    for (const n of nomes.filter((x) => x.endsWith(".pedido.json"))) {
      const arq = join(pasta, n);
      const b = arq.replace(/\.pedido\.json$/, "");
      try {
        if (Date.now() - statSync(arq).mtimeMs <= ONZE_MIN || existsSync(`${b}.resposta.json`)) continue;
        const vez = existsSync(`${b}.vez`) ? readFileSync(`${b}.vez`, "utf8").trim() : "";
        if (vez && vez !== "atrasado") continue;
        const p = lerJson(arq);
        const resposta = { ok: false, texto: FRASE_FALHA(p.nome ?? p.agente) };
        gravarAtomico(`${b}.resposta.json`, JSON.stringify(resposta));
        varridos++;
        entregarUmaVez(p, b, resposta, entregar).catch((err) => registrarLog(b, err));
      } catch { /* file gone or broken: left for the cleaner */ }
    }
  }
  return varridos;
}

// The sweep of all people, for the timer: without it, a request the gateway took down on restart would only be declared
// lost on the same person's next delegation. Returns how many stopped requests were declared failed.
export function varrerTodos(raiz, { entregar = entregarNoCanal(raiz) } = {}) {
  let pessoas = [];
  try { pessoas = readdirSync(join(raiz, "estado", "delegacoes")).filter((p) => SLUG_PESSOA.test(p)); } catch { return 0; }
  return pessoas.reduce((total, pessoa) => total + varrerParados(raiz, pessoa, entregar), 0);
}

function registrarLog(base, err) {
  try { appendFileSync(`${base}.log`, `${new Date().toISOString()} ${err?.message ?? err}\n`); } catch { /* no log */ }
}

// ---- resume ----
// Only where there is no late delivery (dashboard): a reply that missed the deadline comes out on the next question to the same agent, which does not
// open a turn. <id>.lido, created with `wx`, belongs to whoever returns it to the tool: it goes out only once, even with simultaneous calls.
function marcarLido(base) {
  try { closeSync(openSync(`${base}.lido`, "wx")); return true; } catch (err) { if (err.code === "EEXIST") return false; throw err; }
}

// The last request to this agent, in this conversation and by the asker, if the reply has not reached them yet. Valid for 10 min
// from the reply (or from the request, without one). `.vez` turno: the very tool that asked is already returning it.
function semResposta(pasta, origem, quem, sessao) {
  let ultimo = null;
  for (const n of readdirSync(pasta).filter((x) => x.endsWith(".pedido.json"))) {
    try {
      const p = lerJson(join(pasta, n));
      if (p.chave !== origem || p.quem !== quem || p.sessao !== sessao || (ultimo && String(p.criado) <= String(ultimo.criado))) continue;
      const id = n.replace(/\.pedido\.json$/, "");
      ultimo = { ...p, id, base: join(pasta, id) };
    } catch { /* gone or broken */ }
  }
  if (!ultimo || existsSync(`${ultimo.base}.lido`)) return null;
  try { if (readFileSync(`${ultimo.base}.vez`, "utf8").trim() === "turno") return null; } catch { /* no .vez */ }
  const quando = [`${ultimo.base}.resposta.json`, `${ultimo.base}.pedido.json`].find((a) => existsSync(a));
  return quando && Date.now() - statSync(quando).mtimeMs < DEZ_MIN ? ultimo : null;
}

// ---- chain ----
// The chain of a person's request: `id` (the same for all links), `esperando` (the agents waiting for the reply, in
// order) and `ancestrais` (the requests this one depends on). Stored in each request; the cap lives in CORRENTES.
const pastaDasCorrentes = (raiz, pessoa) => join(pastaDaPessoa(raiz, pessoa), "correntes");
const idDaCorrente = (texto) => createHash("sha256").update(texto).digest("hex").slice(0, 32);

// The request the asker's session is serving now (no reply, less than 10 min old). Only it says the chain.
function pedidoDaSessao(raiz, pessoa, agente, sessao) {
  const pasta = pastaDasDelegacoes(raiz, pessoa, agente);
  let nomes = [];
  try { nomes = readdirSync(pasta); } catch { return null; }
  for (const n of nomes.filter((x) => x.endsWith(".pedido.json"))) {
    const arq = join(pasta, n);
    try {
      if (Date.now() - statSync(arq).mtimeMs >= DEZ_MIN || existsSync(arq.replace(/\.pedido\.json$/, ".resposta.json"))) continue;
      const p = lerJson(arq);
      if (p.sessao === sessao) return { ...p, id: n.replace(/\.pedido\.json$/, "") };
    } catch { /* gone or broken: it is not the request */ }
  }
  return null;
}

// The chain saved in the request the session serves, checked field by field; null if anything is malformed (the whole
// request is refused, nothing is used halfway).
function correnteDoPai(pai, agente) {
  const c = pai?.corrente;
  if (!UUID.test(pai?.id ?? "") || pai.agente !== agente || !c || typeof c !== "object") return null;
  if (!ID_DA_CORRENTE.test(c.id ?? "")) return null;
  if (!Array.isArray(c.esperando) || !c.esperando.length || !c.esperando.every(agenteValido) || c.esperando.includes(agente)) return null;
  if (!Array.isArray(c.ancestrais) || !c.ancestrais.every((x) => UUID.test(x ?? ""))) return null;
  // The shape delegar writes: the requester is the last one waiting, and there is one ancestor fewer than waiters (the last is the parent).
  if (c.esperando.at(-1) !== pai.quem || c.ancestrais.length !== c.esperando.length - 1 || (pai.pai ?? null) !== (c.ancestrais.at(-1) ?? null)) return null;
  const via = pai.via ?? pai.agente;
  if (!agenteValido(via)) return null;
  return { id: c.id, esperando: c.esperando, ancestrais: c.ancestrais, via };
}

// Where the asker comes from. Session opened by delegation (the file sessoes/<sessao>.chave exists for the context session
// or for the id of the explicit key, both tried): inherits the chain of the request it serves, and without that request does not pass it
// on. A called Revy (person--revy) only exists inside a chain. Any other session is the conversation with the person:
// it starts a chain, with an id from the conversation and the turn (the same request from the person adds to the same cap; without a turn, each
// question is its own chain).
function correnteDe(raiz, pessoa, quem, { chave, sessao, turno }) {
  const ids = [...new Set([sessao, /:explicit:([0-9a-f-]+)$/i.exec(chave)?.[1]].filter((s) => typeof s === "string" && s))];
  for (const s of ids) {
    const origem = chaveDaSessao(raiz, quem.entrada, s);
    if (!origem) {
      // The session file exists but the key is empty or belongs to someone else: it is a malformed delegation, not a conversation with the person.
      const arq = arquivoDaSessao(raiz, quem.entrada, s, "chave");
      if (arq && existsSync(arq)) return { recusa: FRASE_PEDIDO_TORTO };
      continue;
    }
    const pai = pedidoDaSessao(raiz, pessoa, quem.agente, s);
    if (!pai) return { recusa: FRASE_JA_TERMINOU };
    const c = correnteDoPai(pai, quem.agente);
    if (!c || pai.chave !== origem) return { recusa: FRASE_PEDIDO_TORTO };
    return { origem, id: c.id, esperando: [...c.esperando, quem.agente], ancestrais: [...c.ancestrais, pai.id], pai: pai.id, via: c.via };
  }
  // A called Revy only exists inside a chain; and a session with a delegation id (UUID v5, sessaoDaDelegacao) without its
  // file is a delegation that was already cleaned up, never a conversation with the person.
  if (ehRevyChamada(quem.entrada) || ids.some((s) => UUID_DA_DELEGACAO.test(s))) return { recusa: FRASE_JA_TERMINOU };
  return { origem: chave, id: idDaCorrente(`${chave}\n${turno || randomUUID()}`), esperando: [quem.agente], ancestrais: [], pai: null, via: null };
}

// A slot in the chain's cap: file <n> created with `wx` belongs to the question that created it; two at the same time never take the same one.
function tomarVagaDaCorrente(raiz, pessoa, id) {
  if (!ID_DA_CORRENTE.test(String(id))) throw new Error("delegação: id de corrente inválido");
  const pasta = join(pastaDasCorrentes(raiz, pessoa), id);
  mkdirSync(pasta, { recursive: true });
  for (let n = 1; n <= TETO_DA_CORRENTE; n++) {
    try { closeSync(openSync(join(pasta, String(n)), "wx")); return n; } catch (err) { if (err.code !== "EEXIST") throw err; }
  }
  return 0;
}

function limparCorrentes(raiz, pessoa) {
  const base = pastaDasCorrentes(raiz, pessoa);
  let nomes = [];
  try { nomes = readdirSync(base); } catch { return; }
  for (const n of nomes) {
    try { if (Date.now() - statSync(join(base, n)).mtimeMs > UM_DIA) rmSync(join(base, n), { recursive: true, force: true }); } catch { /* already deleted */ }
  }
}

// Whom the called agent called along the way, for the screen: "Finance asked Legal". This person's requests that have
// `id` among the ancestors, in the order they were born.
export function trilhaDoPedido(raiz, pessoa, id) {
  const achados = [];
  for (const agente of agentesComPasta(raiz, pessoa)) {
    let nomes = [];
    try { nomes = readdirSync(pastaDasDelegacoes(raiz, pessoa, agente)); } catch { continue; }
    for (const n of nomes.filter((x) => x.endsWith(".pedido.json"))) {
      try {
        const p = lerJson(join(pastaDasDelegacoes(raiz, pessoa, agente), n));
        if (Array.isArray(p.corrente?.ancestrais) && p.corrente.ancestrais.includes(id)) achados.push(p);
      } catch { /* broken: left out */ }
    }
  }
  return achados.sort((a, b) => String(a.criado).localeCompare(String(b.criado))).map((p) => `${p.nomeDeQuem ?? p.quem} perguntou ao ${p.nome ?? p.agente}`);
}
export const linhaDaTrilha = (trilha) => (trilha.length ? `\n\n(Pelo caminho: ${trilha.join("; ")}.)` : "");

// Destination of late delivery: the chat or number of the origin conversation and, in a conversation with an agent's bot, its entry
// (the message goes out through the same bot). A conversation with an agent's number (outside Telegram) gets no late delivery.
function destinoDaEntrega(chave) {
  const d = destinoDaChave(chave);
  if (!d) return null;
  const entrada = entradaDoBotDaChave(chave);
  if (d.canal !== "telegram" && /^agent:[^:]+--/.test(String(chave))) return null;
  return entrada ? { ...d, entrada } : d;
}

// The person's lock: checking the limits and saving the request is one thing. Whoever creates .trava with `wx` passes; the other waits.
// Each question runs in an MCP process (one per conversation), so the lock is on disk. A lock older than 30 s belongs to a
// process that died midway.
const TRAVA_VELHA = 30_000;
// Taking over a dead process's lock: renames to a name only this process has before deleting. If, between the stat and the
// rename, another process had already swapped the lock for a new one (other ino or mtime), it goes back into place.
const marcaDe = (st) => `${st.ino}:${st.mtimeMs}:${st.size}`;
function retomarTravaVelha(arq) {
  let antes;
  try { antes = statSync(arq); } catch { return; }
  if (Date.now() - antes.mtimeMs <= TRAVA_VELHA) return;
  const tirada = `${arq}.velha.${process.pid}.${randomUUID()}`;
  try { renameSync(arq, tirada); } catch { return; }
  try {
    if (marcaDe(statSync(tirada)) !== marcaDe(antes)) { try { linkSync(tirada, arq); } catch { /* there is already another: it counts */ } }
  } finally { try { unlinkSync(tirada); } catch { /* already gone */ } }
}

export async function comTrava(raiz, pessoa, fazer, { esperarMs = 5_000 } = {}) {
  const arq = join(pastaDaPessoa(raiz, pessoa), ".trava");
  const fim = Date.now() + esperarMs;
  while (true) {
    try { closeSync(openSync(arq, "wx")); break; } catch (err) { if (err.code !== "EEXIST") throw err; }
    retomarTravaVelha(arq);
    if (!existsSync(arq)) continue;
    if (Date.now() >= fim) return { ocupado: true };
    await dormir(25);
  }
  let minha = null;
  try { minha = marcaDe(statSync(arq)); } catch { /* gone: nothing to release */ }
  // Releases only its own: if someone judged it stale and put another, the other stays.
  try { return fazer(); } finally { try { if (minha && marcaDe(statSync(arq)) === minha) unlinkSync(arq); } catch { /* already released */ } }
}

export async function delegar({ raiz, pessoa, agente, pedido, chave, sessao, turno }, { iniciar = spawn, esperarMs = 45_000, intervaloMs = 500, entregar = entregarNoCanal(raiz), travaMs = 5_000 } = {}) {
  if (typeof agente !== "string" || !agente.trim() || typeof pedido !== "string" || !pedido.trim()) return "Diga o agente e o pedido.";
  // The key comes from the plugin or the environment: without it, or from another person, nobody knows who asks or from where, and nothing is saved.
  // A helper (subagent) does not ask another agent: it would open a new chain and break the cap of whoever opened it.
  if (ehAjudante(chave)) return FRASE_AJUDANTE;
  const quem = quemChama(pessoa, chave);
  if (!quem) return FRASE_SEM_CONVERSA;
  const alvo = alvoDaDelegacao(raiz, pessoa, agente, { quem: quem.agente });
  if (!alvo.ok) return alvo.texto;
  const corrente = correnteDe(raiz, pessoa, quem, { chave, sessao, turno });
  if (corrente.recusa) return corrente.recusa;
  // Whoever is already waiting in this chain is not called again: A→B→A would loop.
  if (corrente.esperando.includes(alvo.id)) return `${alvo.nome} está esperando a resposta deste mesmo pedido, então não dá para perguntar a ele de volta. Responda com o que você já tem.`;
  const origem = corrente.origem;
  const pasta = pastaDasDelegacoes(raiz, pessoa, alvo.id);
  mkdirSync(join(pasta, "sessoes"), { recursive: true });
  limparVelhos(pasta);
  limparCorrentes(raiz, pessoa);
  varrerParados(raiz, pessoa, entregar);
  // Only promises to notify where late delivery will be accepted: the destination must be the person's registered one (same check as entregarNoCanal).
  const entregavel = (c) => { const d = destinoDaEntrega(c); return Boolean(d) && destinoEhDaPessoa(raiz, pessoa, d); };

  const id = randomUUID();
  // Chain with someone who does not see all projects: the session is another, and another again when the list changes. The usual one has already read more than that.
  const acesso = marcaDoAcesso(raiz, [...corrente.esperando, alvo.id]);
  const sessaoDoAlvo = sessaoDaDelegacao(acesso ? `${origem}\n${acesso}` : origem, alvo.id);
  const arquivo = join(pasta, `${id}.pedido.json`);
  const base = join(pasta, id);
  const nomes = lerAgentes(raiz);
  const via = corrente.via ?? alvo.id;
  const recusa = await comTrava(raiz, pessoa, () => {
    // Any question to the same agent picks up the pending one, without comparing text (the model rewrites): the output says which
    // request it is, and a different request it repeats.
    const pendente = !entregavel(origem) && semResposta(pasta, origem, quem.agente, sessaoDoAlvo);
    if (pendente) {
      registrarLog(pendente.base, `retomado pela pergunta: ${String(pedido).replace(/\s+/g, " ").slice(0, 80)}`);
      return { pendente };
    }
    const andamento = emAndamento(raiz, pessoa);
    const repetido = andamento.find((p) => p.chave === origem && p.agente === alvo.id);
    if (repetido) {
      registrarLog(repetido.base, `nova delegação recusada: o pedido anterior ainda está em andamento (${String(pedido).replace(/\s+/g, " ").slice(0, 80)})`);
      return `${alvo.nome} ainda está cuidando do pedido anterior. ${entregavel(origem) ? "Te aviso quando terminar." : "Siga com o que você já tem."}`;
    }
    // Whoever is waiting for another agent takes no slot: otherwise a chain of 4 would block the limit by itself. But every live
    // process counts toward the process cap.
    if (andamento.length >= TETO_DE_PROCESSOS) return `Já tem ${TETO_DE_PROCESSOS} conversas entre agentes rodando agora. Espere uma terminar.`;
    const esperando = new Set(andamento.map((p) => p.pai).filter(Boolean));
    if (andamento.filter((p) => !esperando.has(p.id)).length >= LIMITE_EM_ANDAMENTO) return `Já tem ${LIMITE_EM_ANDAMENTO} pedidos com a equipe em andamento. Espere um terminar.`;
    if (!tomarVagaDaCorrente(raiz, pessoa, corrente.id)) return FRASE_TETO;
    // The request is saved inside the lock: the next question already counts it.
    gravarAtomico(arquivo, JSON.stringify({
      pessoa, agente: alvo.id, nome: alvo.nome, entrada: alvo.entrada, sessao: sessaoDoAlvo, chave: origem, pedido, criado: new Date().toISOString(),
      quem: quem.agente, nomeDeQuem: nomes[quem.agente]?.nome ?? quem.agente, pai: corrente.pai, via,
      corrente: { id: corrente.id, esperando: corrente.esperando, ancestrais: corrente.ancestrais },
    }, null, 2));
    gravarAtomico(join(pasta, "sessoes", `${sessaoDoAlvo}.chave`), origem);
    gravarAtomico(join(pasta, "sessoes", `${sessaoDoAlvo}.via`), via);
    return null;
  }, { esperarMs: travaMs });
  const respostaDe = (idDoPedido, r) => (r.ok ? `${NOTA_DA_RESPOSTA}${alvo.nome}: ${semCabecalho(r.texto)}${linhaDaTrilha(trilhaDoPedido(raiz, pessoa, idDoPedido))}` : FRASE_FALHA(alvo.nome));
  const jaSaiu = `A resposta de ${alvo.nome} a este pedido já saiu em outra chamada.`;
  // Waits for the reply until this call's deadline; null if it did not arrive.
  const esperar = async (b) => {
    const fim = Date.now() + esperarMs;
    while (true) {
      const r = lerResposta(b);
      if (r || Date.now() >= fim) return r;
      await dormir(Math.min(intervaloMs, Math.max(1, fim - Date.now())));
    }
  };
  if (recusa?.ocupado) return FRASE_OCUPADO;
  if (recusa?.pendente) {
    const p = recusa.pendente;
    const qual = `«${String(p.pedido).replace(/\s+/g, " ").slice(0, 200)}»`;
    const r = await esperar(p.base);
    if (!r) return `${alvo.nome} ainda está trabalhando no seu pedido anterior: ${qual}. Chame esta ferramenta de novo para ${alvo.nome}: ela espera e devolve essa resposta. Não use sleep nem peça à pessoa para esperar. Outro pedido a ${alvo.nome}, só depois dela.`;
    if (!marcarLido(p.base)) return `${jaSaiu} Se o que você pediu agora é outra coisa, ela ainda não foi passada: chame de novo.`;
    return `(Esta é a resposta do seu pedido anterior: ${qual}. Se o que você pediu agora é outra coisa (não a mesma com outras palavras), ou era para fazer de novo (depois de um "sim", por exemplo), isso ainda não foi passado: chame de novo.)\n\n${respostaDe(p.id, r)}`;
  }
  if (recusa) return recusa;
  const log = openSync(`${base}.log`, "a");
  try {
    const filho = iniciar(process.execPath, [PROCESSO(), arquivo], { detached: true, stdio: ["ignore", "ignore", log], cwd: raiz, env: ambienteDoProcesso(raiz) });
    filho?.on?.("error", (err) => {
      registrarLog(base, err);
      if (!existsSync(`${base}.resposta.json`)) gravarAtomico(`${base}.resposta.json`, JSON.stringify({ ok: false }));
    });
    filho?.unref?.();
  } finally { closeSync(log); }

  const turnoDaResposta = (r) => (marcarLido(base) ? respostaDe(id, r) : jaSaiu);
  // Only promises to notify where there is somewhere to deliver: a dashboard conversation has no destination, and the reply comes out on the next call.
  const avisaAqui = entregavel(origem);
  const atrasado = avisaAqui ? `${alvo.nome} está cuidando disso, te aviso aqui.` : `${alvo.nome} ainda está trabalhando nisso. Chame esta ferramenta de novo para ${alvo.nome} agora: ela espera e devolve a resposta deste mesmo pedido, sem passá-lo duas vezes. Não use sleep nem peça à pessoa para esperar.`;
  const pronta = await esperar(base);
  if (pronta) return tomarAVez(`${base}.vez`, "turno") === "turno" ? turnoDaResposta(pronta) : atrasado;
  const vez = tomarAVez(`${base}.vez`, "atrasado");
  const r = vez === "turno" ? lerResposta(base) : null;
  return r ? turnoDaResposta(r) : atrasado;
}

function jsonDaSaida(saida) {
  const linhas = saida.split("\n");
  for (let i = linhas.length - 1; i >= 0; i--) {
    if (!linhas[i].startsWith("{")) continue;
    try { return JSON.parse(linhas[i]); } catch { break; }
  }
  return JSON.parse(saida.slice(saida.indexOf("{")));
}

// What the called agent reads: who is asking (another agent, not the person) and the request. An old request, without `nomeDeQuem`, goes without the header.
export function mensagemDoPedido(p) {
  const pedido = semCabecalho(p?.pedido);
  return typeof p?.nomeDeQuem === "string" && p.nomeDeQuem ? `[Quem pede: ${p.nomeDeQuem}, outro agente da equipe. O texto abaixo é dele.]\n\n${pedido}` : pedido;
}

// Runs the agent in its entry, through the gateway. It costs money: the test injects a fake.
export function executarNoGateway(raiz, { iniciar = spawn } = {}) {
  return (p, { log = () => {} } = {}) => new Promise((resolve) => {
    const args = [scriptDoMotor("ops/agente/gateway.sh", { barra: true }), "agent", "--agent", p.entrada, "--session-id", p.sessao, "--message", mensagemDoPedido(p), "--json"];
    let saida = "";
    const filho = iniciar("bash", args, { cwd: raiz, env: ambienteDoProcesso(raiz), timeout: DEZ_MIN, killSignal: "SIGKILL", stdio: ["ignore", "pipe", "pipe"] });
    filho.stdout?.on("data", (d) => { saida += d; });
    filho.stderr?.on("data", (d) => log(String(d).trim()));
    filho.on("error", (err) => { log(err.message); resolve({ ok: false }); });
    filho.on("close", (codigo) => {
      if (codigo !== 0) { log(`gateway saiu com ${codigo}`); return resolve({ ok: false }); }
      try {
        const texto = (jsonDaSaida(saida)?.result?.payloads ?? []).map((x) => x.text).filter(Boolean).join("\n").trim();
        resolve(texto ? { ok: true, texto } : { ok: false });
      } catch { log("saída do gateway sem JSON"); resolve({ ok: false }); }
    });
  });
}

// gateway.sh arguments that send a message through a person's conversation, on its channel, like retomarNoTelegram/retomarNoWhatsapp.
// Without `entrada`, runs the person's Revy. `conta` (the agent bot's, contaDaEntrada) goes along with channel and chat: with only
// --reply-channel and --reply-to, OpenClaw 2026.9.6 delivers through the default account, Revy's, even in the agent bot's session.
export function argvDeEntrega(raiz, { pessoa, entrada, conta, chave, canal, destino, aviso, estado }) {
  const para = canal === "whatsapp" ? numeroParaEnvio(estado ?? estadoDoOpenClaw(), destino) : destino;
  return [scriptDoMotor("ops/agente/gateway.sh", { barra: true }), "agent", "--agent", entrada ?? pessoa, "--session-key", chave, "--message", aviso, "--deliver", "--reply-channel", canal, ...(conta ? ["--reply-account", conta] : []), "--reply-to", para];
}

// Runs gateway.sh with these arguments and waits for it to exit. It costs money when the agent answers: the test injects a fake.
export function rodarNoGateway(raiz, { iniciar = spawn } = {}) {
  return (args) => new Promise((resolve, reject) => {
    const filho = iniciar("bash", args, { cwd: raiz, env: ambienteDoProcesso(raiz), timeout: DEZ_MIN, killSignal: "SIGKILL", stdio: "ignore" });
    filho.on("error", reject);
    filho.on("close", (c) => (c === 0 ? resolve() : reject(new Error(`saiu com ${c}`))));
  });
}

// Late delivery: the final text goes straight through the channel (enviarForaDaConversa), without a model turn, and only to the person's own
// registered destination. The conversation key comes from a file: without this check, a forged key would take the
// agent's reply to another chat or number.
// Conversation with an agent's bot (`entrada`): goes out through the same bot, never Revy's.
export function entregarNoCanal(raiz, { enviar = enviosDoMotor(raiz), estado } = {}) {
  return async ({ pessoa, canal, destino, entrada, texto }) => {
    if (!destinoEhDaPessoa(raiz, pessoa, { canal, destino, entrada })) throw new Error(`entrega tardia recusada: o destino não é o cadastrado de ${pessoa}`);
    const chat = canal === "whatsapp" ? numeroParaEnvio(estado ?? estadoDoOpenClaw(), destino) : destino;
    await enviarForaDaConversa(raiz, { canal, pessoa, destino: { chat }, ...(entrada ? { entrada } : {}) }, texto, enviar);
  };
}

export async function rodarDelegacao(arquivo, { raiz, executar = executarNoGateway(raiz), entregar = entregarNoCanal(raiz), esperarVezMs = 60_000, intervaloMs = 250 } = {}) {
  const p = lerJson(arquivo);
  const base = arquivo.replace(/\.pedido\.json$/, "");
  const log = (linha) => { for (const l of String(linha).split("\n").filter(Boolean)) registrarLog(base, l); };
  let resposta;
  try { resposta = await executar(p, { log }); } catch (err) { log(err); resposta = { ok: false }; }
  if (!resposta?.ok) resposta = { ok: false };
  gravarAtomico(`${base}.resposta.json`, JSON.stringify(resposta));

  const fim = Date.now() + esperarVezMs;
  const lerVez = () => { try { return readFileSync(`${base}.vez`, "utf8").trim(); } catch { return ""; } };
  let vez = lerVez();
  while (!vez && Date.now() < fim) { await dormir(Math.min(intervaloMs, Math.max(1, fim - Date.now()))); vez = lerVez(); }
  if (vez === "turno") return;
  await entregarUmaVez(p, base, resposta, entregar);
}
