// The text shortcut of the tasks chat: is the owner's WHOLE message a short order with the task number ("aprova a #12")? Only that skips the
// on-screen confirmation (confirmacoes.mjs). "Aprova" without the number may be the answer to another subject. Here no order is searched inside a bigger text: with one word more, a second line
// or a "yes", the answer is null and the owner confirms on the card. What still checks the target and the moment is site/servidor/tarefas-do-chat.mjs.

export const normalizar = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const VERBOS = {
  aprovar: /^(aprova|aprove|aprovar|aprovo|aprovado|approve|approved)$/,
  cancelar: /^(cancela|cancele|cancelar|cancel)$/,
  retomar: /^(retoma|retome|retomar|resume)$/,
};
const LIGACAO = /^(o|a|da|do|the|of)$/, TAREFA = /^(tarefa|card|task)$/, PLANO = /^(plano|plan)$/, NUMERO = /^#?(\d{1,9})$/;

/** { acao, numero } or null. */
export function ordemCurta(texto) {
  const cru = String(texto ?? "").trim();
  if (!cru || cru.length > 80 || /[\r\n]/.test(cru)) return null;
  const m = /^(?:pode |please )?(\p{L}+) ([^.!?]+?)(?:,? (?:por favor|please))?[.!]?$/u.exec(normalizar(cru));
  if (!m) return null;
  const acao = Object.keys(VERBOS).find((a) => VERBOS[a].test(m[1]));
  const ditos = m[2].split(" ").filter((p) => !LIGACAO.test(p)), numero = NUMERO.exec(ditos.pop() ?? "")?.[1];
  if (!acao || !numero) return null;
  if (new Set(ditos).size !== ditos.length || !ditos.every((p) => TAREFA.test(p) || (acao === "aprovar" && PLANO.test(p)))) return null;
  return { acao, numero: Number(numero) };
}
