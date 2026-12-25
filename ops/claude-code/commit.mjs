// Commit message of Claude Code conversations. Claude ends the reply with "Commit: <summary in English>"; the server
// takes that line out of what goes to the Chat and uses the summary as the message. No AI mark: Claude, assistant, Co-Authored-By,
// "Generated with", dashboard (spec of 30 Nov 2026). The word agente/agent alone is a legitimate subject ("Add the sales agent");
// it only falls when it signs the commit: "agent:" or "[agent]" at the start, "made by agent", "AI agent", or the title is just "Agent update".
const GENERICA = "Update files";
const PROIBIDO = /claude(?!\.md)|\bpainel\b|\bpanel\b|assistant|co-authored|\bgenerated\s+(?:with|by)\b|\bgerad[oa]\s+(?:com|por|pel[oa])\b/i;
const AGENTE = String.raw`(?:ai\s+|ia\s+)?agent[e]?(?:\s+(?:de\s+)?ia)?`;
const ASSINATURA_DE_AGENTE = new RegExp([
  String.raw`^\W*\[?${AGENTE}(?:\s*[:\]]|\s+-\s)`, // "agent: ...", "[agente] ...", "Agent - ..."
  String.raw`\b(?:made|written|done|created|committed|generated|feit[oa]s?|escrit[oa]s?|criad[oa]s?|gerad[oa]s?)\s+(?:by|via|pel[oa]|por)\s+(?:an?\s+|the\s+|o\s+|a\s+|um\s+|uma\s+)?${AGENTE}\b`, // "made by agent", "feito pelo agente"
  String.raw`\b(?:ai|ia)\s+agent[e]?\b|\bagent[e]?\s+(?:de\s+)?ia\b`, // "AI agent", "agente de IA"
  String.raw`^\W*${AGENTE}\W*(?:updates?|changes?|edits?|commit|work|files?|arquivos?|alteraç(?:ão|ões)|mudanças?)?\W*$`, // "Agent update"
].join("|"), "i");

export function separarResumo(texto) {
  const linhas = String(texto ?? "").replace(/\r\n/g, "\n").replace(/\s+$/, "").split("\n");
  const m = /^Commit:\s*(.*?)\s*$/.exec(linhas.at(-1) ?? "");
  if (!m) return { resposta: linhas.join("\n"), resumo: "" };
  return { resposta: linhas.slice(0, -1).join("\n").replace(/\s+$/, ""), resumo: m[1] };
}

// Claude may give the "Commit:" in a mid-turn message and close with another notice. The summary is that of the last Commit: line
// found from back to front; the reply is the last message, without its Commit: line.
export function resumoDoTurno(textos) {
  const falas = (Array.isArray(textos) ? textos : []).filter((t) => typeof t === "string" && t.trim());
  if (!falas.length) return { resposta: "", resumo: "" };
  const resposta = separarResumo(falas.at(-1)).resposta;
  for (let i = falas.length - 1; i >= 0; i--) {
    const { resumo } = separarResumo(falas[i]);
    if (resumo) return { resposta, resumo };
  }
  return { resposta, resumo: "" };
}

const SOLTAS = /\s+(?:the|a|an|of|in|to|for|from|on|with)$/i;

// A summary with a forbidden word is not used (removing the word leaves a meaningless sentence): goes to the fallback (card title)
// and, without it, to the generic one. A clean summary is cut at a whole word at 72 characters, with no dangling word at the end.
function limpar(texto) {
  const todo = String(texto ?? "");
  let r = todo.split(/\r?\n/)[0].trim();
  if (/co-authored/i.test(todo) || PROIBIDO.test(r) || ASSINATURA_DE_AGENTE.test(r)) return "";
  if (r.length > 72) {
    r = r.slice(0, 73);
    const corte = r.lastIndexOf(" ");
    r = corte > 0 ? r.slice(0, corte) : "";
    while (SOLTAS.test(r)) r = r.replace(SOLTAS, "");
  }
  return r.replace(/\s+/g, " ").trim();
}

export function mensagemDeCommit(resumo, reserva = "") {
  const r = limpar(resumo);
  if (r) return r;
  return limpar(reserva) || GENERICA;
}
