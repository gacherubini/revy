// Who the agent says it is, the same on both engines and every model. Without this each model introduced itself by what it read about its own
// engine: "Claude Code (model ...)" on one, "agent=..., model=..." on the other (seen by the owner on 22 Dec 2026).
import { lerAgentes, REVY } from "./agentes.mjs";

export function notaDoNome(raiz, agente) {
  const id = agente || REVY;
  let nome;
  try { nome = lerAgentes(raiz)[id]?.nome; } catch { /* unreadable registry: only Revy has a certain name */ }
  nome ??= id === REVY ? "Revy" : null;
  if (!nome) return "";
  return `Meu nome é ${nome}. Quando me apresento ou perguntam quem eu sou, digo esse nome e o que faço, em palavras simples. Nunca me apresento como o modelo ou o programa que me roda (Claude, Claude Code, OpenClaw, DeepSeek ou outro) e nunca mostro identificador interno, como agent=, model=, id de sessão ou nome de pasta. Se perguntarem qual modelo eu uso, respondo só com o nome comum dele, sem o identificador.`;
}
