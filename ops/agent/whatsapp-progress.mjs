// The agent tells what it is doing on WhatsApp, in its own words. A long turn (a PPTX took 5 min on
// 11 Nov 2026) left the requester not knowing whether the agent was still alive, and OpenClaw's WhatsApp does not edit
// messages ("Message action edit not supported for channel whatsapp"). SOUL.md asks, in a long task, for a
// short line before each stage ("I'll pull November's hours."); the model writes it along with the tool
// call, and the plugin (ops/agent/plugin/index.js, llm_output hook) sends it right away. OpenClaw's final reply
// brings only the model's last message (measured on 11 Nov 2026), so the narration is not repeated at the end.
// No block streaming: the swap of the final reply for the approval question (ops/approval/reply-swap.mjs) stays the same.

// The SOUL.md rule alone was not enough: in an 11 Nov test DeepSeek made 3 calls without writing anything; with the
// request in the turn itself, it narrated each stage. It goes in the system context of every WhatsApp turn.
export const NOTA_NARRACAO = "Conversa pelo WhatsApp: quem pediu não vê as etapas. Se a tarefa tiver mais de uma consulta ou gerar arquivo, escreva junto de cada chamada de ferramenta uma linha curta do que vai fazer, em português simples (\"Vou puxar as horas de novembro.\", \"Tenho os dados, agora monto os slides.\"); ela chega na hora. Pergunta de uma consulta só: sem essa linha.";
// The same note asking for the line in the reader's language.
export const notaDaNarracao = (idioma) => (idioma !== "en" ? NOTA_NARRACAO : NOTA_NARRACAO
  .replace("em português simples", "em inglês simples")
  .replace("Vou puxar as horas de novembro.", "I'll pull the hours for November.").replace("Tenho os dados, agora monto os slides.", "I have the data, now I'll build the slides."));

export const INTERVALO_MS = 10_000;
export const MAXIMO = 5;
const MAX_TEXTO = 300;

// The text the model wrote together with a tool call. A message without a tool is the final reply: it is not narration.
export function narracaoDe(ultima) {
  const blocos = Array.isArray(ultima?.content) ? ultima.content : [];
  if (!blocos.some((b) => b && /^(toolCall|tool_use|functionCall)$/.test(b.type))) return null;
  const texto = blocos.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n")
    .split("\n").filter((l) => !/^\s*MEDIA:/.test(l)).join("\n").trim();
  if (!texto) return null;
  return texto.length > MAX_TEXTO ? `${texto.slice(0, MAX_TEXTO - 1).trimEnd()}…` : texto;
}

// One conversation per key. At least 10 s between two lines and at most 5 per turn: fast tool rounds
// do not become a burst of messages. A line equal to the previous one does not go out again.
export function criarNarrador({ enviar, agora = () => Date.now() } = {}) {
  const turnos = new Map();
  return {
    comecar(chave, destino) {
      if (!chave || !destino?.chat || turnos.has(chave)) return;
      turnos.set(chave, { destino, vezes: 0, ultima: 0, texto: null });
    },
    async narrar(chave, texto) {
      const t = turnos.get(chave);
      if (!t || !texto || t.vezes >= MAXIMO || texto === t.texto) return false;
      if (t.vezes > 0 && agora() - t.ultima < INTERVALO_MS) return false;
      t.vezes++; t.ultima = agora(); t.texto = texto;
      try { await enviar(t.destino, texto); return true; } catch { return false; }
    },
    fim(chave) { turnos.delete(chave); },
    ativo: (chave) => turnos.has(chave),
  };
}
