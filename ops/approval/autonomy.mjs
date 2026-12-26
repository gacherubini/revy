// "Acts alone" or "Asks first": when an action with an effect passes without the "yes". The choice belongs to each agent and lives in the database
// (autonomy-database.mjs, migration 040); what is in config/agentes.json is worth nothing. Every agent is born asking.
// The one who changes it is the owner: turns on in the dashboard, with the password, or answers "always allow" to a request. Every change goes to the bell and the history.
//
// Turned on, the agent does everything without asking, for anyone, in conversation, channel and its routines. It asks in three cases
// (three-cases.mjs): spending money, deleting for good, changing password or access. This does not protect from malicious text: an email read
// may tell the agent to send data. The owner accepts that risk when turning on, and the screen says so. An agent with a terminal reaches what the server
// reaches, the database included: for it not even the three cases apply.
//
// Applies the same in the gateway (ops/agent/plugin) and in Claude Code (approval-hook.mjs, routine-hook.mjs), via semPerguntar (approval.mjs).
// The read-only turn (the task chat, the routine born in it and the agent it calls; ops/agent/delegation.mjs, turnoSoLe) uses
// `soLendo()`: there neither the turned-on agent nor "Always allow" apply.
//
// Nothing is kept between calls: turning off applies on the next action, mid-turn. Database down or without the migration, unknown
// agent or chain that could not be read: ask.
import { agenteDaEntrada, lerAgentes, pessoaDaEntrada } from "../agent/agents.mjs";
import { ENVIO_WHATSAPP } from "../connections/personal-whatsapp/common.mjs";
import { chaveDoAgente, SOZINHO } from "./autonomy-database.mjs";
import { contaDaAcao } from "./action-account.mjs";
import { dicaDaTool } from "./hints.mjs";
import { perguntaALer } from "./three-cases-command.mjs";
import { casoQuePergunta, casoSemCartao, navegadorAge } from "./three-cases.mjs";

// The action name in the "Always allow" list: without the entry in the server name, and lowercase (the gateway changes case).
export const nomeDaAcao = (toolName) => String(toolName ?? "").toLowerCase().replace(/^(composio|timesheet)_[a-z0-9-]+__/, "$1__");

/**
 * `banco`: autonomy-database.mjs (`naTabela` or `emMemoria`). `agentes()`: config/agentes.json, only to know whether the agent exists and
 * when it was born. `contaDe`: action-account.mjs. `dicaDe`: hints.mjs. `trabalho`: { pastas, cwd, raiz }, in the event routine.
 */
export function criarAutonomia({ agentes, banco, contaDe = async () => null, dicaDe = () => null, trabalho = null }) {
  return {
    /**
     * { passa, modo, sempre, conta }.
     *   modo    "sozinho" or "sempre", when it passes
     *   sempre  the card may offer "Always allow"
     *   conta   { id, apelido } where the action goes out from, or null
     * `espera`: the agents waiting for this one's reply, in a chain ([] = the person talks directly; null = could not tell). The most
     * restrictive applies: all must be able to.
     */
    async avaliar({ entrada, pessoas, toolName, params = {}, espera = [] }) {
      const pessoa = pessoaDaEntrada(entrada), perfil = Object.hasOwn(pessoas ?? {}, pessoa) ? pessoas[pessoa] : null;
      const conta = await contaDe({ entrada, toolName, params }).catch(() => null);
      const pede = { passa: false, modo: null, sempre: false, conta };
      if (perfil?.dono !== true && perfil?.agirSemAprovacao !== true) return pede;
      if (!Array.isArray(espera)) return pede;
      let quem, estado;
      try {
        const todos = agentes();
        quem = [...new Set([agenteDaEntrada(entrada), ...espera])].map((id) => (Object.hasOwn(todos, id) ? { agente: id, nascido: String(todos[id].criadoEm ?? "") } : null));
        if (quem.some((q) => !q)) return pede;
        estado = await banco.estado(quem);
      } catch { return pede; }
      const ligado = (q) => estado.ligados.has(chaveDoAgente(q)), acao = nomeDaAcao(toolName), todosLigados = quem.every(ligado);
      // "Always allow" is per action and per account. A personal WhatsApp message only goes out without "yes" with the agent turned on.
      if (!todosLigados && (!conta || !/__/.test(String(toolName)) || ENVIO_WHATSAPP.test(String(toolName)))) return pede;
      // The call is only read here: with the agent off, and nothing to offer, its text changes nothing.
      if (casoQuePergunta(toolName, params, dicaDe(toolName), trabalho)) return pede;
      if (todosLigados) return { ...pede, passa: true, modo: SOZINHO };
      const liberado = (q) => ligado(q) || estado.sempre.some((s) => chaveDoAgente(s) === chaveDoAgente(q) && s.conta === conta.id && s.acao === acao);
      if (quem.every(liberado)) return { ...pede, passa: true, modo: "sempre" };
      return { ...pede, sempre: perfil.dono === true && !espera.length };
    },
    /**
     * Should the call that today would pass without a question ask? Only with a turned-on agent in the chain, and only in one of the three cases. With
     * none on, or no way to know (database down), goes on as it always did. `comCartao`: the call has a card, and what would pass
     * without it is the engine (the browser in Claude Code). `espera()`: the agents waiting for this one's reply.
     */
    async perguntaAMais({ entrada, toolName, params = {}, espera = () => [], comCartao = false }) {
      if (!(comCartao ? casoQuePergunta(toolName, params) : casoSemCartao(toolName, params, dicaDe))) return false;
      try {
        const todos = agentes(), ids = [...new Set([agenteDaEntrada(entrada), ...(espera() ?? [])])].filter((id) => Object.hasOwn(todos, id));
        return (await banco.estado(ids.map((id) => ({ agente: id, nascido: String(todos[id].criadoEm ?? "") })))).ligados.size > 0;
      } catch { return false; }
    },
    /**
     * Should the routine's read command, which passes without a card, ask? Only with the agent on, and only when it would read outside the
     * work folder (perguntaALer). Database down: no way to know whether it is on, and only a link that leaves the folder asks.
     */
    async leituraPergunta({ entrada, comando }) {
      if (!trabalho || !perguntaALer(comando, trabalho)) return false;
      try {
        const todos = agentes(), id = agenteDaEntrada(entrada);
        return Object.hasOwn(todos, id) && (await banco.estado([{ agente: id, nascido: String(todos[id].criadoEm ?? "") }])).ligados.size > 0;
      } catch { return perguntaALer(comando, trabalho, { soLink: true }); }
    },
    /**
     * The same, for the read-only turn: nothing passes without the "yes", and the card does not offer "Always allow". Also asks for every action on the
     * browser page and for the card-less tool of the three cases, with the agent on or not.
     */
    soLendo() {
      return {
        ...this,
        avaliar: async ({ entrada, toolName, params = {} }) => ({ passa: false, modo: null, sempre: false, conta: await contaDe({ entrada, toolName, params }).catch(() => null) }),
        perguntaAMais: async ({ toolName, params = {} }) => navegadorAge(toolName, params) || Boolean(casoSemCartao(toolName, params, dicaDe)),
      };
    },
  };
}

// The real one, the same on both engines.
export const autonomiaDe = ({ raiz, banco, trabalho = null }) => criarAutonomia({ agentes: () => lerAgentes(raiz), banco, contaDe: contaDaAcao(raiz), dicaDe: dicaDaTool(raiz), trabalho: trabalho && { ...trabalho, raiz } });
