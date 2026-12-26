// What the dashboard does for the open source agent: its block on the screens, its row on Routines and its GitHub key.
// The token only goes in: every answer says just whether there is one.
import { lerAgentes, tipoDoAgente } from '../../ops/agent/agents.mjs';
import { moduloLigado } from '../../ops/common/client.mjs';
import { erro, ehObjeto } from '../../ops/common/util.mjs';
import { repoValido } from '../../ops/pipeline/config.mjs';
import { lerPessoas, donoDe } from '../../ops/people/person.mjs';
import { tokenDoServidor } from '../../ops/routines/github.mjs';
import { MODULE, OPEN_SOURCE } from '../../ops/open-source/config.mjs';
import { loginOfKey, readKey, removeKey, saveKey } from '../../ops/open-source/key.mjs';

export const openSourceOn = (raiz) => moduloLigado(MODULE, raiz);
/** The id of the agent's row on Routines. A routine's id can't have ":", so the two never meet. */
export const ROW_PREFIX = `${OPEN_SOURCE}:`;
const NEEDS_KEY = 'Salve a chave do GitHub antes de pôr o agente para trabalhar.';

export const blockForScreen = (raiz, id, block) => ({ ...block, connected: readKey(raiz, id) !== null });

/** The saved block of an open source agent. Module off or any other agent: it doesn't exist. */
export function openSourceBlock(raiz, id) {
  const agents = openSourceOn(raiz) ? lerAgentes(raiz) : {};
  if (typeof id !== 'string' || !Object.hasOwn(agents, id) || tipoDoAgente(agents[id]) !== OPEN_SOURCE) throw erro(404, 'Esse agente não existe mais.');
  return agents[id].openSource;
}

/** A partial change from Configure, merged over the saved block. */
export function mergeBlock(raiz, id, saved, change) {
  if (!openSourceOn(raiz) || saved === undefined || !ehObjeto(change)) throw erro(400, 'Dados do agente inválidos.');
  const merged = { ...saved, ...change };
  // The key was proven for the old repository: it goes away, and without it the agent can only rehearse.
  const moved = change.repo !== undefined && repoValido(change.repo) !== saved.repo;
  if (change.state === 'working' && (moved || readKey(raiz, id) === null)) throw erro(400, NEEDS_KEY);
  if (moved && merged.state === 'working') merged.state = 'rehearsal';
  return merged;
}

/** A whole block, from creating or saving the agent. `id` is null for a new one. */
export function checkBlock(raiz, id, block) {
  if (block === undefined) return;
  if (!openSourceOn(raiz)) throw erro(400, 'Dados do agente inválidos.');
  if (block?.state !== 'working') return;
  const saved = id === null ? undefined : lerAgentes(raiz)[id]?.openSource;
  if (!saved || repoValido(block.repo) !== saved.repo || readKey(raiz, id) === null) throw erro(400, NEEDS_KEY);
}

/** One row for each open source agent, beside the event routines. */
export function routineRows(raiz) {
  if (!openSourceOn(raiz)) return [];
  let owner = null;
  try { owner = donoDe(lerPessoas(raiz)); } catch { /* without people the row only loses whose it is */ }
  let agents = {};
  try { agents = lerAgentes(raiz); } catch { /* an unreadable registry has no rows */ }
  return Object.entries(agents).filter(([, a]) => tipoDoAgente(a) === OPEN_SOURCE).map(([id, a]) => ({
    id: ROW_PREFIX + id, tipo: OPEN_SOURCE, agente: id, pessoa: owner, nome: a.nome ?? id, repo: a.openSource.repo, ligada: a.openSource.state !== 'stopped', ultimas: [],
  }));
}

/** The state the switch of the row asks for: on publishes only with a key. */
export function stateOfSwitch(raiz, id, on) {
  openSourceBlock(raiz, id);
  if (typeof on !== 'boolean') throw erro(400, 'Pedido inválido.');
  if (!on) return 'stopped';
  return readKey(raiz, id) ? 'working' : 'rehearsal';
}

/** The owner's GitHub account: the one the server is logged in with. Null without a login. */
export const ownersGithub = async (fetchImpl) => { let token; try { token = await tokenDoServidor(); } catch { return null; } return loginOfKey(token, fetchImpl); };

export async function saveAgentKey(raiz, id, token, fetchImpl, login) {
  const { repo } = openSourceBlock(raiz, id);
  await saveKey(raiz, id, { repo, token, login: await login(fetchImpl), fetchImpl });
  return { connected: true };
}

export function removeAgentKey(raiz, id) {
  const block = openSourceBlock(raiz, id);
  removeKey(raiz, id);
  return block;
}
