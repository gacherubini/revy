// The text the agent is still writing (`parcial` event, ops/agente/passos.mjs), as the screen shows it. Applies to every
// agent and model: Claude Code and gateway send the same event. The idea is the final reply takes its place without jumping:
// what the final removes from text does not appear live, and the headline follows the same rule as the final.
import { manchete } from './chat-forma.mjs';

// Blocks that become a card in the final reply (blocos.mjs): live they leave whole, and the one still being written vanishes from its
// start to the text end.
const BLOCO_PRONTO = /```(?:opcoes|rotina)[ \t]*\n[\s\S]*?\n?```/g;
const BLOCO_ABERTO = /```(?:opcoes|rotina)\b[\s\S]*$/;
// The last "Commit: ..." line of Claude Code is the commit summary and the final reply removes it (ops/claude-code/commit.mjs). Live
// the line still arriving that may become it ("C", "Com", "Commit") leaves too.
const COMMIT = /^(?:C(?:o(?:m(?:m(?:i(?:t(?::.*)?)?)?)?)?)?)$/;

export function textoAoVivo(texto) {
  let t = String(texto ?? '').replace(/\r\n/g, '\n').replace(BLOCO_PRONTO, '').replace(BLOCO_ABERTO, '');
  const linhas = t.replace(/\s+$/, '').split('\n');
  if (linhas.length > 1 && COMMIT.test(linhas.at(-1).trim())) linhas.pop();
  t = linhas.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
  return t;
}

// Short speech (up to 160 characters, one line) goes in a smaller bubble without headline, like the final reply (montarFala).
export const falaCurta = (texto) => texto.trim().length <= 160 && !texto.trim().includes('\n');

// { texto: what to draw, curta } for the live bubble.
export function paraDesenhar(parcial) {
  const t = textoAoVivo(parcial), curta = falaCurta(t);
  return { texto: curta ? t : manchete(t), curta };
}
