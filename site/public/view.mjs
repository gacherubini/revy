// Selection rules used by the interface and verified without browser.
export function atividadePara(estado, selecao, pessoa = null) {
  const atividade = pessoa ? estado.atividade.filter(evento => evento.pessoa === pessoa) : estado.atividade;
  if (!selecao || selecao.tipo === 'pessoa') return atividade;
  if (selecao.tipo === 'cron') return atividade.filter(evento => evento.cronId === selecao.id);
  if (selecao.tipo === 'fonte') return atividade.filter(evento => evento.fonte === selecao.id);
  // There is no link between a run and a skill in the local registry.
  return [];
}

// With a chosen profile, the group shows only that person's occurrences.
export function errosPara(estado, pessoa = null) {
  const grupos = estado.errosRepetidos ?? [];
  if (!pessoa) return grupos;
  return grupos.filter(grupo => Object.hasOwn(grupo.porPessoa, pessoa)).map(grupo => ({
    ...grupo, total: grupo.porPessoa[pessoa], pessoas: [pessoa],
  }));
}

// With agents, a routine belongs to the agent it names; without agent, or with a deleted one, to Revy (same rule as map links).
export function rotinasDoAgente(estado, id) {
  const ids = new Set((estado.agentes ?? []).map(a => a.id)), revy = estado.agentes?.find(a => a.revy || a.id === 'revy')?.id;
  return estado.crons.filter(c => (ids.has(c.agente) ? c.agente : revy) === id);
}
