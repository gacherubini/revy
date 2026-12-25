// The Prospecting agent's speech in the owner chat, before writing: the proposal (niche, text) is only approved on the Approve button of
// its card. A clickable option that "approves" through the chat (```opcoes block or "1. Aprovo ..." list) only sends text to the model, decides
// nothing and misleads the owner: it leaves the speech, and a line points to the card. The dashboard filters again when drawing (old speeches).

import { textoDaOpcao } from "../../site/publico/blocos.mjs";

export const APROVA_NO_CHAT = /^\s*(aprov|pode aprovar|posso aprovar)/i;
export const NOTA_DO_CARTAO = "_Para aprovar, use o botão Aprovar no cartão da proposta, aqui no chat._";
const BLOCO = /```opcoes[ \t]*\n([\s\S]*?)\n?```/g;
const ITEM = /^(\s*)(\d)([.)]\s+)(.+)$/;
// The option as the dashboard reads it: also inside an object, with line breaks.
const ehAprovacao = (o) => APROVA_NO_CHAT.test(textoDaOpcao(o).replace(/\*+/g, ""));

/** `{ texto, tirou }`: the speech without the approve options; `tirou` says whether one left (and then the card note goes at the end). */
export function semAprovacaoNaFala(entrada) {
  let tirou = false;
  let texto = String(entrada ?? "").replace(BLOCO, (inteiro, corpo) => {
    let j; try { j = JSON.parse(corpo); } catch { return inteiro; }
    if (!Array.isArray(j?.opcoes) || !j.opcoes.some(ehAprovacao)) return inteiro;
    tirou = true;
    const opcoes = j.opcoes.filter((o) => !ehAprovacao(o));
    // With fewer than two there is nothing to choose: the question stays in the text, the options do not.
    return opcoes.length >= 2 ? `\`\`\`opcoes\n${JSON.stringify({ ...j, opcoes })}\n\`\`\`` : (typeof j.pergunta === "string" ? j.pergunta : "");
  });
  // A numbered list that is a question (a "?" in one of the two non-empty lines right above, as the dashboard reads): the approve line leaves and
  // the following ones of the same list renumber 1 by 1. A step list, without question, stays as it came.
  const linhas = texto.split("\n"), saida = [];
  let n = 0, pergunta = false;
  for (const linha of linhas) {
    const m = linha.match(ITEM);
    if (!m) { n = 0; saida.push(linha); continue; }
    if (n === 0) pergunta = saida.filter((l) => l.trim()).slice(-2).some((l) => l.includes("?"));
    if (pergunta && ehAprovacao(m[4])) { tirou = true; continue; }
    n += 1;
    saida.push(pergunta ? `${m[1]}${n}${m[3]}${m[4]}` : linha);
  }
  texto = saida.join("\n");
  if (!tirou) return { texto: String(entrada ?? ""), tirou };
  return { texto: `${texto.replace(/\n{3,}/g, "\n\n").trimEnd()}\n\n${NOTA_DO_CARTAO}`, tirou };
}
