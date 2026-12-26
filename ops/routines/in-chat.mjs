// A scheduled routine becomes a new conversation in its agent's history on the dashboard (Revy's, without agent, in Revy's): the routine request as the first
// message (marked `rotina`, never as if the owner had written it) and the agent's whole reply. The owner opens and continues.
//
// The routine runs on the same engine as the agent chat (owner's decision of 19 Dec 2026), so the conversation continues with its history:
// - Gateway agent (common): the timer runs as usual, with session = conversation id (the same rule as the dashboard chat,
//   --session-id = conversation), and saves the conversation with the exchange at the end. Continuing on the dashboard resumes the same session.
// - Agent whose chat only runs in Claude Code (the pipeline one and the Prospecting one with the module on, the same rule as the
//   dashboard's motorDoAgente): the timer does not call the gateway. It opens the conversation with the request and puts an item in the routine queue
//   (rotina_itens, item `horario@<ms>`); the dashboard, which has Claude Code, runs the request in that conversation (claudeCode.enviar,
//   like a chat message) and saves the reply. The Claude Code session is the conversation's, so it continues from where the
//   routine stopped. Before, the pipeline agent's ran on the gateway and the continuation opened another session, without history.
// Revy follows the gateway path: without `agente` on the routine, the conversation saves without agent and opens in Revy.
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { REVY, lerAgentes, tipoDoAgente } from "../agent/agents.mjs";
import { CLAUDE_CODE, CLAUDE_CODE_DEEPSEEK, temClaudeCodeDeepseek } from "../agent/model.mjs";
import { contaEfetiva, lerContas } from "../claude-code/accounts.mjs";
import { PREAMBULO, eDeUmaVez, entregarResposta, lerCrons, notaDoProjeto, projetoDaRotina, removerCron, rotinaLigada } from "../approval/crons.mjs";
import { arquivoCronsLog } from "../common/paths.mjs";
import { moduloLigado } from "../common/client.mjs";
import { registrarErro } from "../common/errors.mjs";
import { registrarAviso } from "../operations/notices.mjs";
import { avisoDoAmbiente } from "../operations/agent-notice.mjs";
import { rotinaDeAntesDoChat } from "../pipeline/tasks-tools.mjs";
import { CONTA_DA_PROSPECCAO } from "../prospecting/config.mjs";
import { fuso } from "../common/timezone.mjs";
import { locale, noIdiomaDe, tx, txFrase } from "../common/text.mjs";

const MAX_NOME = 50;
// Busy agent (the owner talking to it, another Prospecting run, no process slot): retries in 2 min,
// for up to 1 h; after that the routine fails and the owner finds out. Dashboard restarted midway: runs again, at most 2 times.
const ESPERA_OCUPADO_MS = 2 * 60_000;
const DESISTE_DEPOIS_MS = 60 * 60_000;
const MAX_TENTATIVAS = 2;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const nomeDe = (c) => {
  const n = String(c.nome || c.pedido || "Rotina").replace(/\s+/g, " ").trim();
  return n.length > MAX_NOME ? `${n.slice(0, MAX_NOME - 1)}…` : n;
};
const diaDe = (agora) => new Date(agora).toLocaleDateString(locale(), { timeZone: fuso(), day: "2-digit", month: "2-digit" });

/** "Rotina: Prospecção da manhã — 17/12" (São Paulo day), in the language of the routine's owner: it is its conversation name in the list. */
export const tituloDaRotina = (c, agora) => noIdiomaDe(c.pessoa, () => tx`Rotina: ${nomeDe(c)} — ${diaDe(agora)}`);

/** The conversation's first message: the routine request, marked as its own (the dashboard draws it as "Routine", not as the owner's). */
export const falaDaRotina = (c, agora) => ({ role: "user", texto: String(c.pedido ?? ""), rotina: { id: String(c.id), nome: nomeDe(c), titulo: tituloDaRotina(c, agora) }, quando: agora });

// The type that decides the chat engine, like the dashboard's motorDoAgente: Prospecting with the module off is common.
function tipoNoChat(raiz, agente) {
  const tipo = tipoDoAgente(agente);
  return tipo === "prospeccao" && !moduloLigado("prospeccao", raiz) ? "comum" : tipo;
}

/** Does the routine agent's chat run in the dashboard's Claude Code (pipeline agent, or Prospecting one with the module on)? */
export function rodaNoPainel(raiz, c) {
  if (!c?.agente || c.agente === REVY) return false;
  let agentes;
  try { agentes = lerAgentes(raiz); } catch { return false; }
  return Object.hasOwn(agentes, c.agente) && tipoNoChat(raiz, agentes[c.agente]) !== "comum";
}

// The model, effort and account the agent chat runs with, so the routine runs the same:
// - Prospecting: those of its block (same as the runs); Claude (subscription) uses the block account or its default.
// - Pipeline: the chat's off-card conversation (conversation.js, escolherNaEsteira) is Claude Code at high effort, on the default account.
export function escolhaDoChat(raiz, agente) {
  const a = lerAgentes(raiz)[agente];
  if (tipoNoChat(raiz, a) === "prospeccao") {
    const b = a.prospeccao ?? {};
    const modelo = b.modelo ?? CLAUDE_CODE.ref;
    return { modelo, esforco: b.esforco ?? null, conta: modelo === CLAUDE_CODE.ref ? (b.conta ?? CONTA_DA_PROSPECCAO) : null };
  }
  let conta = "pessoal";
  try { conta = contaEfetiva({ registro: lerContas(raiz) }).conta; } catch { /* unreadable account registry: the personal one, like the chat */ }
  return { modelo: CLAUDE_CODE.ref, esforco: "high", conta };
}

// Without Claude at hand (not installed, no login) and with the OpenCode key, the routine runs on DeepSeek, like the agent chat.
// Only when nobody chose Claude on its sheet: the person's choice does not change on its own.
async function escolhaQueRoda(raiz, agente, { claudeCode, env }) {
  const escolha = escolhaDoChat(raiz, agente);
  if (escolha.modelo !== CLAUDE_CODE.ref || lerAgentes(raiz)[agente]?.prospeccao?.modelo || !temClaudeCodeDeepseek(env) || typeof claudeCode.estado !== "function") return escolha;
  let login = null;
  try { login = await claudeCode.estado({ forcar: true, conta: escolha.conta ?? "pessoal" }); } catch { /* without knowing about the login: follow the choice, and sending says what is missing */ }
  if (!login || login.estado === "logado") return escolha;
  return { modelo: CLAUDE_CODE_DEEPSEEK.ref, esforco: CLAUDE_CODE_DEEPSEEK.padrao, conta: null };
}

// Project routine: the same note the timer puts in the gateway request (rodarDevidos). A vanished project, or one the agent does not see: no note.
function notaDaRotina(raiz, c) {
  const p = projetoDaRotina(raiz, c);
  return p ? `${notaDoProjeto(p)}\n` : "";
}

/**
 * The timer side, which `rodarDevidos` receives as `chat`. `conversas` is criarConversas (ops/company/conversations.mjs) and
 * `fila`, filaNoBanco (ops/routines/queue.mjs).
 */
export function chatDasRotinas({ raiz, conversas, fila, novoId = randomUUID }) {
  return {
    rodaNoPainel: (c) => rodaNoPainel(raiz, c),
    /** Agent that talks in Claude Code: opens the conversation with the request and puts the item in the dashboard queue. Returns the conversation id. */
    async enfileirar(c, { agora }) {
      const conversa = novoId();
      const { modelo, esforco, conta } = escolhaDoChat(raiz, c.agente);
      const r = await conversas.registrar(c.pessoa, { id: conversa, agente: c.agente, modelo, esforco, contaClaude: conta, mensagens: [falaDaRotina(c, agora)] }, { titulo: tituloDaRotina(c, agora) });
      if (!r) throw new Error("a conversa da rotina não foi criada");
      await fila.registrar(c.id, [{ id: `horario@${agora}`, conversa, agendada: agora }], { estado: "fila", agora });
      return conversa;
    },
    /** Gateway agent (or Revy, without agent): saves the conversation (id = execution session) with the request and the reply. Returns the id, or null. */
    async registrar(c, { conversa, texto, agora }) {
      const r = await conversas.registrar(c.pessoa, { id: conversa, agente: c.agente, mensagens: [falaDaRotina(c, agora), { role: "assistant", texto: String(texto ?? ""), quando: agora }] }, { titulo: tituloDaRotina(c, agora) });
      return r?.id ?? null;
    },
  };
}

// The scheduled routines the dashboard runs: enabled, without trigger, of an agent that talks in Claude Code.
const doPainel = (raiz) => lerCrons(raiz).filter((c) => rotinaLigada(c) && !c.gatilho && rodaNoPainel(raiz, c));

/**
 * The dashboard side: on each tick takes a queue item and runs the request in Claude Code, in the conversation the timer opened.
 * `claudeCode.enviar` is the chat's; `enviar(destination, text)` delivers like the usual routine (entregaDoAmbiente).
 * `durante(fn)` holds the deploy while it runs.
 */
// `tarefas({ pessoa, agente, conversa, rotina, nomeDaRotina, pedido, escolha })`: the task tools a tasks chat routine has (query and create), or {}.
// The routine from before the chat became the default does not get them: it goes on doing its own work (rotinaDeAntesDoChat).
export function criarRotinasNoChat({ raiz, fila, conversas, claudeCode, enviar, agora = Date.now, durante = (fn) => fn(), env = process.env, avisar = avisoDoAmbiente(raiz, { env }), tarefas = () => ({}) }) {
  let ocupado = false;
  const log = (linha) => {
    try { mkdirSync(dirname(arquivoCronsLog(raiz)), { recursive: true }); appendFileSync(arquivoCronsLog(raiz), JSON.stringify({ quando: new Date(agora()).toISOString(), ...linha }) + "\n"); } catch { /* without a log, go on */ }
  };
  const anotar = (c, frase) => { try { registrarErro(raiz, { pessoa: /^[a-z][a-z0-9-]*$/.test(c.pessoa) ? c.pessoa : null, origem: "cron", tipo: "cron", frase, agora: agora() }); } catch { /* idem */ } };
  const naConversa = (c, conversa, texto, escolha = {}) => conversas.registrar(c.pessoa, { id: conversa, agente: c.agente, ...escolha, mensagens: [{ role: "assistant", texto, quando: agora() }] }).catch(() => null);

  async function falhar(c, prox, conversa, motivo) {
    await fila.concluir(c.id, prox.item, { estado: "falhou", motivo, agora: agora() });
    log({ id: c.id, pessoa: c.pessoa, conversa, erro: motivo });
    anotar(c, motivo);
    if (conversa) await naConversa(c, conversa, noIdiomaDe(c.pessoa, () => tx`_A rotina não terminou: ${txFrase(motivo)}. Escreva aqui para pedir de novo._`));
    registrarAviso(raiz, { tipo: "alerta", titulo: nomeDe(c), texto: tx`A rotina "${nomeDe(c)}" não terminou: ${txFrase(motivo)}.`, agora: agora(), ...(conversa && { link: `/conversa?abrir=${conversa}` }) });
    // The push, like any agent's (agent-notice.mjs): a failed routine asks the owner.
    if (avisar) { try { await avisar({ pessoa: c.pessoa, agente: c.agente ?? null, evento: "rotina-falhou", titulo: noIdiomaDe(c.pessoa, () => (String(c.nome ?? "").trim() ? tx`A rotina não terminou: ${nomeDe(c)}` : tx("Rotina não terminou"))), conversa }); } catch { /* courtesy */ } }
    return "falhou";
  }

  async function rodar(c, prox) {
    const conversa = prox.dados?.conversa;
    if (typeof conversa !== "string" || !UUID.test(conversa)) return falhar(c, prox, null, "item sem conversa");
    if (prox.tentativas > MAX_TENTATIVAS) return falhar(c, prox, conversa, "parou no meio mais de uma vez");
    const { modelo, esforco, conta } = await escolhaQueRoda(raiz, c.agente, { claudeCode, env });
    let r;
    try {
      r = await durante(() => claudeCode.enviar({ texto: PREAMBULO + notaDaRotina(raiz, c) + c.pedido, conversa, esforco, pessoa: c.pessoa, conta: conta ?? undefined, modelo, agente: c.agente, rotina: { id: c.id, versao: c.versao, ...(c.soLe === true && { soLe: true }) },
        ...(!rotinaDeAntesDoChat(raiz, c.agente, c) && tarefas({ pessoa: c.pessoa, agente: c.agente, conversa, rotina: c.id, nomeDaRotina: c.nome ?? null, pedido: c.pedido, escolha: { modelo, conta: conta ?? null, esforco: esforco ?? null } })) }));
    } catch (e) {
      // Agent busy now: retry shortly, without spending an attempt. The `fixo` 503 (no Claude, no login, no
      // key: doProduto, site/server/claude-code.mjs) does not pass on its own and fails at once.
      const ocupadoAgora = e?.status === 409 || (e?.status === 503 && e.fixo !== true);
      if (ocupadoAgora && agora() - (prox.chegou ?? agora()) < DESISTE_DEPOIS_MS) {
        await fila.adiar(c.id, prox.item, { retomarEm: agora() + ESPERA_OCUPADO_MS, motivo: "agente ocupado", devolverTentativa: true });
        return "adiada";
      }
      return falhar(c, prox, conversa, e?.status === 429 ? "a conta do Claude chegou ao limite" : String(e?.message ?? "o Claude Code falhou").slice(0, 200));
    }
    const texto = String(r?.mensagem ?? "");
    await naConversa(c, conversa, texto || "(sem texto)", { modelo, esforco });
    await fila.concluir(c.id, prox.item, { estado: "feito", agora: agora() });
    const falhas = [];
    const { entregas } = await entregarResposta({ raiz, c, texto, enviar, registrar: (linha) => log({ ...linha, conversa }), falhas, anotar, agora: agora(), conversa, env, avisar });
    if (entregas.length && eDeUmaVez(c)) { try { removerCron(raiz, c.id); } catch { /* the reminder stays on the list; the owner deletes it */ } }
    return "feito";
  }

  // Item left in the queue of a routine that left the dashboard (the agent was deleted and it moved to Revy, disabled): nobody else
  // runs it, and the conversation would be left with only the request. Closes with the reason; re-enabled, the routine runs on the gateway.
  async function soltarSemAgente() {
    const fora = new Map(lerCrons(raiz).filter((c) => !c.gatilho && !rodaNoPainel(raiz, c)).map((c) => [c.id, c]));
    const prox = await fila.proximo([...fora.keys()], agora());
    if (!prox || !(await fila.tomar(prox.rotina, prox.item, agora()))) return "vazio";
    return falhar(fora.get(prox.rotina), prox, prox.dados?.conversa, "o agente dela mudou antes de ela rodar");
  }

  /** One item at a time. Returns what it did: "vazio", "ocupado", "feito", "adiada" or "falhou". */
  async function tique() {
    if (ocupado) return "ocupado";
    ocupado = true;
    try {
      const crons = new Map(doPainel(raiz).map((c) => [c.id, c]));
      const prox = await fila.proximo([...crons.keys()], agora());
      if (!prox) return await soltarSemAgente();
      if (!(await fila.tomar(prox.rotina, prox.item, agora()))) return "vazio";
      return await rodar(crons.get(prox.rotina), { ...prox, tentativas: prox.tentativas + 1 });
    } finally { ocupado = false; }
  }

  /** Dashboard start: what was running died with the previous process and goes back to the queue (counts as an attempt). */
  const recuperar = () => fila.devolverRodando({ rotinas: doPainel(raiz).map((c) => c.id) });

  return { tique, recuperar };
}
