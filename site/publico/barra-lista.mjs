// Rules of the sidebar agent list, without DOM: the order (the same as Team), each agent's signal and the
// conversations of the open agent by day. Drawn by trilho.js (agents) and conversa.js (conversations).
import { tx } from './idioma.mjs';
import { horaCurta, meiaNoite, organizar } from './equipe-lista.mjs';

// `esperando`: { id: requests waiting for yes }; `trabalhando`: Set of ids with a running turn. Waiting wins over working.
export function agentesDaBarra({ agentes, aberto = null, esperando = {}, trabalhando = new Set() }) {
  const { revy, soltos, grupos } = organizar(agentes);
  return [revy, ...soltos, ...grupos.flatMap((g) => g.agentes)].filter(Boolean).map((agente) => {
    const n = esperando[agente.id] || 0;
    return { agente, aberto: agente.id === aberto, sinal: n ? { tipo: 'espera', n } : trabalhando.has(agente.id) ? { tipo: 'trabalhando' } : null };
  });
}

const DIAS = [tx('Hoje'), tx('Ontem'), tx('Antes')];

// In list order (the server's, newest on top). Time: "09:47" in Today and Yesterday, then the Team one ("thu", "07/12").
// Unreadable date: no time, in Before.
export function conversasPorDia(conversas, agora = new Date()) {
  const grupos = new Map(DIAS.map((dia) => [dia, []]));
  for (const conversa of conversas ?? []) {
    const d = new Date(conversa.quando);
    const dias = conversa.quando && !Number.isNaN(d.getTime()) ? Math.round((meiaNoite(agora) - meiaNoite(d)) / 86400000) : null;
    const dia = dias === null || dias > 1 ? tx('Antes') : dias === 1 ? tx('Ontem') : tx('Hoje');
    grupos.get(dia).push({ conversa, hora: dias === null ? '' : horaCurta(d, dias === 1 ? d : agora) });
  }
  return DIAS.map((dia) => ({ dia, itens: grupos.get(dia) })).filter((g) => g.itens.length);
}

// The same card types the Team badge counts (FRASE_CARD in equipe.js).
const CARD_ESPERANDO = new Set(['aprovar', 'pergunta', 'travou', 'conferir', 'comentario']);
// How many requests wait for yes, per agent: live approvals (without agent is Revy) and the pipeline cards
// waiting for the person, on the agent with a pipeline. It is the Team badge count.
export function esperandoPorAgente({ agentes, pendentes, cards, agora = Date.now() }) {
  const n = {};
  for (const p of pendentes ?? []) if (p && p.expira > agora) n[p.agente || 'revy'] = (n[p.agente || 'revy'] || 0) + 1;
  const dev = (agentes ?? []).find((a) => a.esteira !== undefined), doCard = (cards ?? []).filter((c) => CARD_ESPERANDO.has(c?.tipo) && !c.dismissed).length;
  if (dev && doCard) n[dev.id] = (n[dev.id] || 0) + doCard;
  return n;
}

// Agents with a running turn on the server (GET /api/agente/andamento); without agent is Revy.
export const trabalhandoPorAgente = (andamento) => new Set((andamento ?? []).filter(Boolean).map((t) => t.agente || 'revy'));
