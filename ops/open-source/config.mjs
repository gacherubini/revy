// Config of the open source agent: which GitHub repository it watches, which Claude account runs it and its state.
// `stopped`: reads nothing. `rehearsal`: reads and drafts, and nothing goes to GitHub. `working`: it also publishes, with its own
// key (key.mjs). Without the key, it goes on rehearsing.
import { CLAUDE_CODE, VERSOES_DO_CLAUDE } from "../agente/modelo.mjs";
import { ehObjeto, erro, ID_CONTA } from "../comum/util.mjs";
import { repoValido } from "../esteira/config.mjs";

export const OPEN_SOURCE = "open-source";
export const MODULE = "openSource";
export const STATES = Object.freeze(["stopped", "rehearsal", "working"]);
/** Most contributions are small: a light model reads them well, and the subscription is the owner's. */
export const DEFAULT_MODEL = "sonnet", DEFAULT_EFFORT = "medium";
export const NO_CHAT = "Este agente ainda não conversa por aqui: ele cuida do repositório no GitHub e te avisa.";
export const CLOSED_BLOCK = Object.freeze({ repo: null, account: null, state: "stopped", model: DEFAULT_MODEL, effort: DEFAULT_EFFORT });

export function validateOpenSource(v) {
  if (!ehObjeto(v)) throw erro(400, "O bloco do agente de código aberto deve ser um objeto.");
  const { repo, account, state = "stopped", model = DEFAULT_MODEL, effort = DEFAULT_EFFORT, ...unknown } = v;
  if (Object.keys(unknown).length) throw erro(400, "O bloco do agente de código aberto tem uma chave desconhecida.");
  const slug = repoValido(repo);
  if (!slug) throw erro(400, "O repositório do agente de código aberto deve ser dono/nome.");
  if (typeof account !== "string" || !ID_CONTA.test(account)) throw erro(400, "A conta do Claude do agente de código aberto é inválida.");
  if (!STATES.includes(state)) throw erro(400, "O estado do agente de código aberto deve ser parado, ensaio ou trabalhando.");
  if (!VERSOES_DO_CLAUDE.includes(model)) throw erro(400, "O modelo do agente de código aberto é inválido.");
  if (!CLAUDE_CODE.esforcos.includes(effort)) throw erro(400, "O pensamento do agente de código aberto é inválido.");
  return { repo: slug, account, state, model, effort };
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
