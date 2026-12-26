// The Settings screen (/ajustes): what only it needs and no route already gave, the agents with each one's "Notify me". The
// rest of the tabs read the routes that already existed (profile, state, agents, skills), with the usual refusals.
// Device notification and "Notify me" belong to the owner (dono() in the routes): for another person the list goes empty.
import { lerAgentes, PERSONAGENS, REVY } from '../../ops/agent/agents.mjs';
import { definirQuemUsa, lerQuemUsa } from '../../ops/skills/who-uses.mjs';
import { erro } from '../../ops/common/util.mjs';
import { lerSilencio } from '../../ops/operations/silence.mjs';
import { definirTetoDoAgente, lerTetos, tetoDoAgente, usoDoDia, validarTetos } from '../../ops/operations/spending.mjs';
import { lerPessoas } from '../../ops/people/person.mjs';

// No list of names: every agent in the registry, Revy first.
export function agentesDoRegistro(raiz) {
  return Object.entries(lerAgentes(raiz))
    .map(([id, a]) => ({ id, nome: a.nome ?? id, personagem: PERSONAGENS.includes(a.personagem) ? a.personagem : REVY, ...(a.cor && { cor: a.cor }) }))
    .sort((a, b) => (a.id === REVY ? -1 : b.id === REVY ? 1 : 0));
}

// The daily limit of each agent that has one, with today's spend.
export async function limitesDosAgentes({ raiz, agentes, estado, agora = Date.now() }) {
  let tetos;
  try { tetos = lerTetos(raiz); } catch { tetos = validarTetos({}); }
  const com = agentes.map((a) => [a.id, tetoDoAgente(tetos, a.id, agora)]).filter(([, t]) => t);
  if (!com.length) return {};
  const uso = await usoDoDia({ raiz, estado, pessoas: Object.keys(lerPessoas(raiz)), agora }).catch(() => null);
  return Object.fromEntries(com.map(([id, t]) => [id, { ...t, hoje: uso?.agentes?.[id] ?? 0 }]));
}

// `usd` null: no limit. `liberar`: adds the amount only for today.
export function gravarLimite(raiz, { agente, usd, liberar = false } = {}) {
  if (!Object.hasOwn(lerAgentes(raiz), agente)) throw erro(400, 'Esse agente não existe mais.');
  if (usd !== null && !(Number(usd) > 0 && Number(usd) <= 1000)) throw erro(400, 'Valor inválido: use um número entre 0,01 e 1000.');
  definirTetoDoAgente(raiz, agente, { usd: usd === null ? null : Number(usd), liberar: liberar === true });
}

export async function dadosDosAjustes({ raiz, dono, preferenciasDeAviso, estado }) {
  if (!dono) return { dono: false, agentes: [], niveis: {}, quemUsa: {} };
  const agentes = agentesDoRegistro(raiz);
  const niveis = Object.fromEntries(await Promise.all(agentes.map(async (a) => [a.id, await preferenciasDeAviso.ler(dono, a.id)])));
  return { dono: true, agentes, niveis, quemUsa: lerQuemUsa(raiz), silencio: lerSilencio(raiz, dono), limites: await limitesDosAgentes({ raiz, agentes, estado }) };
}

// A skill's "Who uses". `agentes` null: all (and those created); list: only them. An id outside the registry is refused.
export function gravarQuemUsa(raiz, { skill, agentes } = {}) {
  if (agentes !== null) {
    const registro = lerAgentes(raiz);
    if (!Array.isArray(agentes) || agentes.some((id) => !Object.hasOwn(registro, id))) throw erro(400, 'Esse agente não existe mais.');
  }
  return definirQuemUsa(raiz, skill, agentes);
}
