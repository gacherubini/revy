// Config of the open source agent: which GitHub repository it watches, which Claude account runs it and its state.
// `stopped`: reads nothing. `rehearsal`: reads and drafts, and nothing goes to GitHub.
// `working` (publishing) doesn't exist yet and is refused.
import { ehObjeto, erro, ID_CONTA } from "../comum/util.mjs";
import { repoValido } from "../esteira/config.mjs";

export const OPEN_SOURCE = "open-source";
export const MODULE = "openSource";
export const STATES = Object.freeze(["stopped", "rehearsal"]);
export const NO_CHAT = "Este agente ainda não conversa por aqui: ele cuida do repositório no GitHub e te avisa.";
export const CLOSED_BLOCK = Object.freeze({ repo: null, account: null, state: "stopped" });

export function validateOpenSource(v) {
  if (!ehObjeto(v)) throw erro(400, "O bloco do agente de código aberto deve ser um objeto.");
  const { repo, account, state = "stopped", ...unknown } = v;
  if (Object.keys(unknown).length) throw erro(400, "O bloco do agente de código aberto tem uma chave desconhecida.");
  const slug = repoValido(repo);
  if (!slug) throw erro(400, "O repositório do agente de código aberto deve ser dono/nome.");
  if (typeof account !== "string" || !ID_CONTA.test(account)) throw erro(400, "A conta do Claude do agente de código aberto é inválida.");
  if (!STATES.includes(state)) throw erro(400, "O estado do agente de código aberto deve ser parado ou ensaio.");
  return { repo: slug, account, state };
}

/** The agent as the engine sees it: no accounts, no learning, no introduction, whatever the file says. An invalid block stays closed. */
export function closedAgent(id, agent) {
  const { aprende: _a, faltaSeApresentar: _f, apresentacaoIniciadaEm: _i, ...rest } = agent;
  let openSource;
  try { openSource = validateOpenSource(agent.openSource); } catch (e) {
    console.warn(`config/agentes.json: openSource of ${id} is invalid (${e.message}); the agent stays stopped`);
    openSource = { ...CLOSED_BLOCK };
  }
  return { ...rest, contas: [], openSource };
}
