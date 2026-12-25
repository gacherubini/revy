// The single rule: which connections each entry (person + agent, Revy included) receives. The OpenClaw config, the Composio
// adapter and Claude Code come from here. It only grants: the caller checks whether the piece exists (browser token, TS_MCP_URL,
// Composio connected).
//
// - A person outside the registry, an agent outside the registry, or an agent that is not Revy and is not in agentesDaPessoa: EMPTY.
// - Agent list: Revy with `contas === "todas"` is the universe, all accounts of `donas`, the direct logins and the
//   special ones (browser, timesheet), minus Revy's `semContas` (only removes, never adds); otherwise, the `contas` array (strings only). Another agent with "todas" (only by hand:
//   the dashboard writes a list) receives nothing.
// - Personal WhatsApp (SO_MARCADAS): "todas" does not include it; on Revy it only counts if in `maisContas`, and only for the owner, with their
//   own account. A collaborator never receives it, even with the agent marked.
// - Owner: composio = list ∩ `donas` accounts they may use (podeUsar: team or theirs; an account without owner, never);
//   direct = list ∩ direct logins; browser/timesheet = the list has the name.
// - Collaborator: composio = list ∩ contasDoColaborador (agent AND sheet AND team); direct = []; browser =
//   false; timesheet = the list has "timesheet".
// - Revy of a non-owner receives no connection at all (owner's decision, 11 Dec 2026): a collaborator only uses an account inside
//   an agent.
// - Owner record not migrated and empty (installation with modulos.pessoas off, or not yet migrated and without
//   composio.contas): the owner's Revy keeps today's Composio. `composio` stays empty and `composioAoVivo` is true;
//   the caller assembles the adapter and it lists the accounts live (or uses the single account), as before.
// - An agent that does not see all projects: without the GitHub accounts, if the brain has a remote there (the repository has them all).
import { REVY, CONTAS_ESPECIAIS, SO_MARCADAS, lerAgentes } from '../agente/agentes.mjs';
import { agentesDaPessoa, donoDe, lerPessoas } from '../pessoas/pessoa.mjs';
import { contasDoColaborador, lerDonas, podeUsar } from './composio-donas.mjs';
import { ehEscritaComposio, lerIntegracoesAtivas } from './integracoes.mjs';
import { brainNoGithub } from '../empresa/git-sync.mjs';
import { ehRestrito, haRegra } from '../empresa/projetos-do-agente.mjs';

export const VAZIO = Object.freeze({ composio: Object.freeze([]), diretas: Object.freeze([]), navegador: false, timesheet: false, whatsapp: false, composioAoVivo: false });

// `quem`: the agent, or the chain of a passed-on request (whoever waits for the answer counts too).
export const SEM_GITHUB = 'Quem pediu não vê todos os projetos, e o repositório do brain no GitHub tem todos: o GitHub fica desligado aqui.';
export const semGithub = (raiz, quem) => haRegra(raiz) && ehRestrito(raiz, quem) && brainNoGithub(raiz);

// What Composio already covers: `diretas[name]` are the ids of the app with the same name as each direct login, only for names that have some. The swap is made on read, without touching the file.
// Composio only replaces a direct login when its active list has at least one WRITE tool
// of the app (`comEscrita`: Set of toolkits, from toolkitsComEscrita); without that the owner would lose writing. Without `comEscrita`, nothing swaps.
// Only the accounts the installation owner (`dono`, the name) may use count: team or theirs. Another person's "Só minha" swaps nothing.
export function substituidas(donas, diretas, dono, comEscrita = new Set()) {
  const ids = t => comEscrita?.has?.(t) ? Object.keys(donas).filter(id => donas[id]?.toolkit === t && podeUsar(donas[id], dono, true)) : [];
  return { diretas: Object.fromEntries([...diretas].map(n => [n, ids(n)]).filter(([, v]) => v.length)) };
}

// The direct logins Composio does not cover yet.
export const diretasVivas = (diretas, donas, dono, comEscrita) => { const s = substituidas(donas, diretas, dono, comEscrita).diretas; return [...diretas].filter(n => !Object.hasOwn(s, n)); };

// Revy ("todas") is the universe minus `semContas` (what the owner unchecked); a new account comes checked, without writing to file.
// The universe already comes without the swapped direct ones: their place is taken by the Composio ids, which follow their own entries.
const listaDoAgente = (todas, agente, donas, diretas, troca, dono, comEscrita) => todas
  ? [...[...Object.keys(donas), ...diretasVivas(diretas, donas, dono, comEscrita), ...CONTAS_ESPECIAIS].filter(c => !SO_MARCADAS.includes(c) && !(Array.isArray(agente.semContas) ? agente.semContas : []).includes(c)),
    ...SO_MARCADAS.filter(c => Array.isArray(agente.maisContas) && agente.maisContas.includes(c))]
  : (Array.isArray(agente.contas) ? agente.contas : []).filter(c => typeof c === 'string');

// `donas`: lerDonas(raiz).contas (id -> { toolkit, dona, apelido }). `diretas`: names of the active "oauth" login integrations.
// `fechaGithub(a)`: does this agent go without GitHub? `migrado`: lerDonas(raiz).migrado; without it, the record counts as migrated (empty is no account).
export function conexoesDaEntrada({ pessoas, agentes, donas, diretas, migrado = true, comEscrita, fechaGithub = () => false, p, a }) {
  const perfil = Object.hasOwn(pessoas, p) ? pessoas[p] : undefined;
  const agente = Object.hasOwn(agentes, a) ? agentes[a] : undefined;
  if (!perfil || !agente) return VAZIO;
  if (a !== REVY && !agentesDaPessoa(perfil, agentes).includes(a)) return VAZIO;
  const dono = perfil.dono === true;
  if (a === REVY && !dono) return VAZIO; // collaborator's Revy: no connection (owner's decision, 11 Dec 2026)
  const todas = a === REVY && agente.contas === 'todas';
  const donoNome = donoDe(pessoas);
  const troca = substituidas(donas, diretas, donoNome, comEscrita);
  const lista = new Set(listaDoAgente(todas, agente, donas, diretas, troca, donoNome, comEscrita));
  // The swap comes before the gates: whoever had the direct login receives the Composio ids, which still go through podeUsar and the sheet.
  for (const [nome, ids] of Object.entries(troca.diretas)) if (lista.delete(nome)) ids.forEach(id => lista.add(id));
  const tem = nome => lista.has(nome);
  const fechado = donas => fechaGithub(a) ? id => donas[id]?.toolkit === 'github' || id === 'github' : () => false, github = fechado(donas);
  const naLista = ids => ids.filter(id => tem(id) && !github(id)).sort();
  if (dono) return {
    composio: naLista(Object.keys(donas).filter(id => podeUsar(donas[id], p, true))),
    diretas: naLista(diretasVivas(diretas, donas, donoNome, comEscrita)),
    navegador: tem('navegador'), timesheet: tem('timesheet'), whatsapp: tem('whatsapp') && p === donoNome,
    composioAoVivo: todas && migrado === false && Object.keys(donas).length === 0,
  };
  const donaPorId = Object.fromEntries(Object.entries(donas).map(([id, c]) => [id, c.dona]));
  return {
    composio: naLista(contasDoColaborador(perfil, agentes, donaPorId)),
    diretas: [], navegador: false, timesheet: tem('timesheet'), whatsapp: false, composioAoVivo: false,
  };
}

// The Composio toolkits (integrations already validated, with catalog) that have at least one active write tool.
export const toolkitsComEscrita = ativas => new Set(Object.entries(ativas?.composio?.toolkits ?? {}).filter(([k, tools]) => Array.isArray(tools) && tools.some(t => ehEscritaComposio(t, k))).map(([k]) => k));

// Everything conexoesDaEntrada needs, from disk. An unreadable file throws (each reader already throws its own).
export function lerConexoes(raiz) {
  const { migrado, contas: donas } = lerDonas(raiz);
  const ativas = lerIntegracoesAtivas(raiz); // with the catalog: it is the list the adapter actually serves
  const diretas = Object.entries(ativas).filter(([, i]) => i.login === 'oauth').map(([n]) => n);
  return { pessoas: lerPessoas(raiz), agentes: lerAgentes(raiz), donas, diretas, migrado, comEscrita: toolkitsComEscrita(ativas), fechaGithub: a => semGithub(raiz, a) };
}
