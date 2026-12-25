// Context note for whoever talks to the Developer agent over Telegram: code work
// (card, spec, PR) happens in the dashboard. Only applies to an agent with a pipeline.
const normalizar = (d) => String(d ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");

// Empty if the agent has no pipeline. `dominio` is PAINEL_DOMINIO, normalized as in ops/pipeline/notices.mjs.
export function notaDoDesenvolvedor({ agente, id, dominio } = {}) {
  if (!agente?.esteira) return "";
  const host = normalizar(dominio);
  const onde = host && id ? `no painel, em https://${host}/conversa?agente=${encodeURIComponent(id)}` : `no painel, na conversa de ${agente.nome ?? id ?? "este agente"}`;
  return `Trabalho de código (card, spec, PR) não é feito por aqui no Telegram: é feito ${onde}. Se a pessoa pedir isso, diga em uma frase e passe o caminho; conversa e perguntas seguem normalmente.`;
}

// The prospecting agent does not chat over Telegram: the note sends the person to its conversation in the dashboard. Empty for other types.
export function notaDaProspeccao({ agente, id, dominio } = {}) {
  if (agente?.prospeccao === undefined) return "";
  const host = normalizar(dominio);
  const onde = host && id ? `em https://${host}/conversa?agente=${encodeURIComponent(id)}` : `na conversa de ${agente.nome ?? id ?? "este agente"}`;
  return `Este agente não conversa por aqui. Para falar com ele, use o painel, ${onde}. Responda só isso, em uma frase.`;
}
