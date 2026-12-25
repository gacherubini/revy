// In the Telegram conversation only the agent sends messages: when an action asks for "yes", the plugin
// (ops/agente/plugin) keeps the ready question here and replaces the text of the agent's final reply with it.
// Without a swap, the agent's text goes out as it came; never a second message.
//
// OpenClaw builds more than one plugin registration in the same process and calls register() in each: the
// tool hook (that stores) and the delivery one (that takes) fall in different registrations (test 7, 24 Oct
// 2026). So the instance used by the plugin is one per process, in globalThis.

export const VALIDADE_TROCA_MS = 120_000;

// Last 8 digits: the same chat counts with or without prefix, as a bare id or inside a session key.
const final8 = (v) => String(v ?? "").replace(/\D/g, "").slice(-8);

export function criarTroca({ agora = Date.now } = {}) {
  const guardadas = new Map();
  return {
    // Two texts per conversation: the approval question and the summary of a proposed skill. They go out together, question first;
    // storing one never erases the other. Storing the same type again replaces only it. `id`: the request the question is about.
    guardar(sessao, chat, texto, { resumo = false, id = null } = {}) {
      const antes = guardadas.get(sessao);
      const vivo = antes && antes.ate >= agora() ? antes : {};
      guardadas.set(sessao, { ...vivo, ...(resumo ? { resumo: texto } : { pergunta: texto, id }), chat, ate: agora() + VALIDADE_TROCA_MS });
    },
    // Only the final reply carries the question: tool summary and partial block go on as they came. { texto, id } or null.
    retirar({ sessao, numeros = [], kind }) {
      if (kind !== "final") return null;
      for (const [k, g] of guardadas) if (g.ate < agora()) guardadas.delete(k);
      let achada = sessao && guardadas.has(sessao) ? sessao : null;
      if (!achada && !sessao) {
        const alvos = numeros.map(final8).filter(Boolean);
        for (const [k, g] of guardadas) if (final8(g.chat) && alvos.includes(final8(g.chat))) achada = k;
      }
      if (!achada) return null;
      const { pergunta, resumo, id } = guardadas.get(achada);
      guardadas.delete(achada);
      return { texto: [pergunta, resumo].filter(Boolean).join("\n\n"), id: id ?? null };
    },
    tirar(resposta) { return this.retirar(resposta)?.texto ?? null; },
  };
}

export const troca = (globalThis[Symbol.for("brain.aprovacao.troca")] ??= criarTroca());
