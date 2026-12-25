// The exchange of a Claude Code turn as it goes to the stored conversation: the question, the messages the owner sent midway and the
// reply. With `r.partes` (claude-code.mjs, partes-do-turno.mjs), in time order: the block before each message, the
// message, the reply to it and the rest; the last speech is `fala` (the whole reply, with cost and use). Without parts, as before:
// the question, the midway ones and the reply. A midway one the parts do not cite (the resume one, read through the note) goes right after the question.
const comoFala = (m) => ({ role: 'user', texto: m.texto, ...(Number.isFinite(m.quando) && { quando: m.quando }), ...(m.anexos?.length && { anexos: m.anexos.map((nome) => ({ nome })) }) });

// `r.respostaAoMeio` (claude-code.mjs responderOMeio): the reply of the short turn that answered the midway message it had
// left unanswered. Comes right after the final, marked (`respostaAoMeio`) so the screen does not put the turn block on it.
export function trocaDoTurno(pergunta, r, fala) {
  const extra = typeof r?.respostaAoMeio?.texto === 'string' && r.respostaAoMeio.texto.trim() ? [{ role: 'assistant', texto: r.respostaAoMeio.texto, respostaAoMeio: true, ...(fala?.modelo && { modelo: fala.modelo }) }] : [];
  return [...semExtra(pergunta, r, fala), ...extra];
}
function semExtra(pergunta, r, fala) {
  const meio = (Array.isArray(r?.noMeio) ? r.noMeio : []).filter((m) => typeof m?.texto === 'string');
  const partes = Array.isArray(r?.partes) ? r.partes.filter((p) => typeof p?.fala === 'string' || typeof p?.meio === 'string') : [];
  if (!partes.some((p) => typeof p.fala === 'string')) return [pergunta, ...meio.map(comoFala), fala];
  const porId = new Map(meio.map((m) => [m.id, m])), usadas = new Set(), ultima = partes.findLastIndex((p) => typeof p.fala === 'string');
  const corpo = [];
  partes.forEach((p, i) => {
    if (typeof p.meio === 'string') {
      const m = porId.get(p.meio);
      if (m && !usadas.has(m.id)) { usadas.add(m.id); corpo.push(comoFala(m)); }
    } else corpo.push(i === ultima ? fala : { role: 'assistant', texto: p.fala, ...(fala?.modelo && { modelo: fala.modelo }) });
  });
  return [pergunta, ...meio.filter((m) => !usadas.has(m.id)).map(comoFala), ...corpo];
}

/**
 * The time of each speech of the exchange, in the tasks chat: it is how the reopened page puts the task card and notes in place
 * (chat-tarefas.mjs, lugarDoMarco). The question takes the time it arrived (`desde`); a speech without time, that of the next; the last, `ate`.
 */
export function comHora(falas, desde, ate) {
  let depois = ate;
  const saida = falas.toReversed().map((m) => ({ ...m, quando: depois = Number.isFinite(m.quando) ? m.quando : depois })).toReversed();
  if (saida[0]?.role === 'user' && !Number.isFinite(falas[0].quando) && Number.isFinite(desde)) saida[0].quando = Math.min(desde, saida[0].quando);
  return saida;
}
